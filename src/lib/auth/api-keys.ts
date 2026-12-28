/**
 * API keys for agents (MCP). Keys are random 256-bit values with a readable
 * prefix (`cpk_`); only their SHA-256 is stored, and the key itself is shown
 * once at creation. Framework-independent; unit tested.
 */
import { randomBytes } from "node:crypto";

import { toEvmChecksum } from "@/lib/chains/address";
import { asSystem } from "@/lib/db/context";

import { audit, hashToken, type SessionUser, type UserRole } from "./users";

export const API_KEY_PREFIX = "cpk_";
export const MAX_KEYS_PER_USER = 10;

export interface ApiKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  created_at: string;
  last_used_at: string | null;
}

export class ApiKeyError extends Error {}

export function looksLikeApiKey(value: string): boolean {
  return /^cpk_[A-Za-z0-9_-]{40,60}$/.test(value);
}

/** Creates a key and returns it in full; it cannot be read back later. */
export async function createApiKey(
  userId: string,
  nameRaw: string,
  ip?: string | null,
): Promise<{ id: string; key: string }> {
  const name = nameRaw.trim().slice(0, 60) || "Agent";
  const key = `${API_KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
  return asSystem(async (q) => {
    const { rows: count } = await q.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM api_keys WHERE user_id=$1 AND revoked_at IS NULL",
      [userId],
    );
    if ((count[0]?.n ?? 0) >= MAX_KEYS_PER_USER)
      throw new ApiKeyError(
        `You can have at most ${MAX_KEYS_PER_USER} active keys. Revoke one first.`,
      );
    const { rows } = await q.query<{ id: string }>(
      "INSERT INTO api_keys (user_id, name, key_hash, key_prefix) VALUES ($1,$2,$3,$4) RETURNING id",
      [userId, name, hashToken(key), key.slice(0, 10)],
    );
    await audit(q, {
      userId,
      action: "api_key.create",
      entityType: "api_key",
      entityId: rows[0].id,
      ip,
    });
    return { id: rows[0].id, key };
  });
}

export async function listApiKeys(userId: string): Promise<ApiKeyRow[]> {
  return asSystem(
    async (q) =>
      (
        await q.query<ApiKeyRow>(
          "SELECT id, name, key_prefix, created_at, last_used_at FROM api_keys WHERE user_id=$1 AND revoked_at IS NULL ORDER BY created_at DESC",
          [userId],
        )
      ).rows,
  );
}

export async function revokeApiKey(
  userId: string,
  id: string,
  ip?: string | null,
): Promise<boolean> {
  return asSystem(async (q) => {
    const { rows } = await q.query<{ id: string }>(
      "UPDATE api_keys SET revoked_at=now() WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL RETURNING id",
      [id, userId],
    );
    if (rows.length)
      await audit(q, {
        userId,
        action: "api_key.revoke",
        entityType: "api_key",
        entityId: id,
        ip,
      });
    return rows.length > 0;
  });
}

/** The key's owner, or null for an unknown, revoked or disabled one. Touches last_used_at at most once a minute. */
export async function getUserByApiKey(
  key: string,
): Promise<SessionUser | null> {
  if (!looksLikeApiKey(key)) return null;
  const row = await asSystem(async (q) => {
    const { rows } = await q.query<{
      id: string;
      wallet_address: string | null;
      email: string | null;
      role: UserRole;
      display_name: string | null;
      plan: SessionUser["plan"] | null;
      last_used_at: Date | null;
    }>(
      `SELECT u.id, u.wallet_address, u.email, u.role, p.display_name, s2.plan, k.last_used_at
         FROM api_keys k
         JOIN users u ON u.id = k.user_id
         LEFT JOIN profiles p ON p.user_id = u.id
         LEFT JOIN subscriptions s2 ON s2.user_id = u.id AND s2.status = 'active' AND (s2.current_period_end IS NULL OR s2.current_period_end > now())
        WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND u.disabled_at IS NULL`,
      [hashToken(key)],
    );
    const r = rows[0];
    if (
      r &&
      (!r.last_used_at ||
        Date.now() - new Date(r.last_used_at).getTime() > 60_000)
    ) {
      await q.query(
        "UPDATE api_keys SET last_used_at = now() WHERE key_hash = $1",
        [hashToken(key)],
      );
    }
    return r;
  });
  if (!row) return null;
  const wallet = row.wallet_address
    ? toEvmChecksum(row.wallet_address)
    : (row.email ?? "unknown");
  return {
    id: row.id,
    wallet,
    role: row.role,
    displayName: row.display_name,
    plan: row.plan ?? "free",
  };
}
