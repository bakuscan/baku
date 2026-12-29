/**
 * User accounts and sessions (framework-independent; unit tested).
 * Accounts are keyed by wallet address. Session tokens are random 256-bit values; only their SHA-256 is stored.
 */
import { createHash, randomBytes } from "node:crypto";

import { asSystem } from "@/lib/db/context";
import type { Queryable } from "@/lib/db/client";

import { toEvmChecksum } from "@/lib/chains/address";

export type UserRole = "user" | "admin";

export interface SessionUser {
  id: string;
  /** EIP-55 checksummed wallet address (legacy accounts without one show their email). */
  wallet: string;
  role: UserRole;
  displayName: string | null;
  plan: "free" | "pro" | "enterprise";
}

export const SESSION_TTL_DAYS = 30;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function adminWallets(): Set<string> {
  return new Set(
    (process.env.ADMIN_WALLETS ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly code: "invalid_wallet" | "disabled",
  ) {
    super(message);
  }
}

export async function audit(
  q: Queryable,
  entry: { userId?: string | null; action: string; entityType?: string; entityId?: string; ip?: string | null; data?: unknown },
) {
  await q.query(
    `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, ip, data) VALUES ($1,$2,$3,$4,$5,$6)`,
    [entry.userId ?? null, entry.action, entry.entityType ?? null, entry.entityId ?? null, entry.ip ?? null, entry.data === undefined ? null : JSON.stringify(entry.data)],
  );
}

/** Finds the account for a wallet, creating it on first sign-in. Returns the user id. */
export async function findOrCreateWalletUser(input: { address: string; displayName?: string; ip?: string | null }): Promise<string> {
  const wallet = input.address.toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(wallet)) throw new AuthError("Invalid wallet address.", "invalid_wallet");
  const role: UserRole = adminWallets().has(wallet) ? "admin" : "user";
  return asSystem(async (q) => {
    const existing = (
      await q.query<{ id: string; role: UserRole; disabled_at: string | null }>("SELECT id, role, disabled_at FROM users WHERE wallet_address = $1", [wallet])
    ).rows[0];
    if (existing) {
      if (existing.disabled_at) throw new AuthError("This account has been disabled.", "disabled");
      // ADMIN_WALLETS is the source of truth: a wallet taken off the list loses admin at its next sign-in.
      if (existing.role !== role) {
        await q.query("UPDATE users SET role = $2 WHERE id = $1", [existing.id, role]);
        await audit(q, { userId: existing.id, action: "user.role_sync", entityType: "user", entityId: existing.id, ip: input.ip, data: { from: existing.role, to: role } });
      }
      return existing.id;
    }
    const { rows } = await q.query<{ id: string }>("INSERT INTO users (wallet_address, role) VALUES ($1,$2) RETURNING id", [wallet, role]);
    const id = rows[0].id;
    await q.query("INSERT INTO profiles (user_id, display_name) VALUES ($1,$2)", [id, input.displayName?.trim() || null]);
    await q.query("INSERT INTO subscriptions (user_id, plan) VALUES ($1,'free')", [id]);
    await audit(q, { userId: id, action: "user.register", entityType: "user", entityId: id, ip: input.ip, data: { wallet } });
    return id;
  });
}

export async function createSession(userId: string, meta: { ip?: string | null; userAgent?: string | null }) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86_400_000);
  await asSystem(async (q) => {
    await q.query(
      "INSERT INTO sessions (user_id, token_hash, expires_at, ip, user_agent) VALUES ($1,$2,$3,$4,$5)",
      [userId, hashToken(token), expiresAt, meta.ip ?? null, meta.userAgent?.slice(0, 300) ?? null],
    );
    await q.query("DELETE FROM sessions WHERE expires_at < now()");
    await audit(q, { userId, action: "user.login", ip: meta.ip });
  });
  return { token, expiresAt };
}

export async function getUserBySessionToken(token: string): Promise<SessionUser | null> {
  if (!token || token.length > 100) return null;
  const row = await asSystem(async (q) => {
    const { rows } = await q.query<{
      id: string;
      wallet_address: string | null;
      email: string | null;
      role: UserRole;
      display_name: string | null;
      plan: SessionUser["plan"] | null;
      last_seen_at: Date;
    }>(
      `SELECT u.id, u.wallet_address, u.email, u.role, p.display_name, s2.plan, s.last_seen_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN profiles p ON p.user_id = u.id
         LEFT JOIN subscriptions s2 ON s2.user_id = u.id AND s2.status = 'active' AND (s2.current_period_end IS NULL OR s2.current_period_end > now())
        WHERE s.token_hash = $1 AND s.expires_at > now() AND u.disabled_at IS NULL`,
      [hashToken(token)],
    );
    const r = rows[0];
    if (r && Date.now() - new Date(r.last_seen_at).getTime() > 3_600_000) {
      await q.query("UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1", [hashToken(token)]);
    }
    return r;
  });
  if (!row) return null;
  const wallet = row.wallet_address ? toEvmChecksum(row.wallet_address) : (row.email ?? "unknown");
  return { id: row.id, wallet, role: row.role, displayName: row.display_name, plan: row.plan ?? "free" };
}

export async function deleteSession(token: string) {
  await asSystem((q) => q.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]));
}
