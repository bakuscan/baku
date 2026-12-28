/**
 * Signs the bot in to X with OAuth 2.0 (authorization code + PKCE).
 * `npm run bot:connect` gets the first refresh token; from then on the server
 * trades it for access tokens and keeps the newest pair, encrypted, in x_bot_auth.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

import { asSystem } from "@/lib/db/context";
import { safeFetch, type SafeFetchResult } from "@/lib/security/safe-fetch";
import { X_HANDLE } from "@/lib/x-handle";

export interface BotCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export const BOT_SCOPES = "tweet.read tweet.write users.read offline.access";
const TOKEN_URL = "https://api.x.com/2/oauth2/token";

type Env = Record<string, string | undefined>;

/** The bot's keys, or null when any is missing or the bot is switched off. */
export function botCredentials(env: Env = process.env): BotCredentials | null {
  if (env.X_BOT_ENABLED?.trim().toLowerCase() === "off") return null;
  const [clientId, clientSecret, refreshToken] = ["X_BOT_CLIENT_ID", "X_BOT_CLIENT_SECRET", "X_BOT_REFRESH_TOKEN"].map((k) => env[k]?.trim() ?? "");
  return clientId && clientSecret && refreshToken ? { clientId, clientSecret, refreshToken } : null;
}

export function botHandle(env: Env = process.env): string {
  const h = env.X_BOT_HANDLE?.trim().replace(/^@/, "") ?? "";
  return /^[A-Za-z0-9_]{1,15}$/.test(h) ? h : X_HANDLE || "bakubots";
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export type TokenFetch = (url: string, opts: { method: "GET" | "POST"; headers: Record<string, string>; body?: string; timeoutMs: number }) => Promise<Pick<SafeFetchResult, "status" | "body">>;

export class BotLoginError extends Error {}

/** One call to X's token endpoint, for the first code or for a refresh. */
export async function requestTokens(client: Pick<BotCredentials, "clientId" | "clientSecret">, form: Record<string, string>, fetcher: TokenFetch = safeFetch): Promise<TokenPair> {
  const r = await fetcher(TOKEN_URL, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString("base64")}`,
    },
    body: new URLSearchParams(form).toString(),
    timeoutMs: 10_000,
  });
  const text = new TextDecoder().decode(r.body);
  let data: { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string } = {};
  try {
    data = JSON.parse(text);
  } catch {
    // reported below by status
  }
  if (r.status !== 200 || !data.access_token || !data.refresh_token) {
    throw new BotLoginError(`X refused the bot's login (HTTP ${r.status}${data.error ? `, ${data.error}: ${data.error_description ?? ""}` : ""}). If this repeats, run "npm run bot:connect" again.`);
  }
  return { accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: data.expires_in ?? 7200 };
}

/** Which account an access token belongs to. */
export async function whoAmI(accessToken: string, fetcher: TokenFetch = safeFetch): Promise<{ id: string; username: string }> {
  const r = await fetcher("https://api.x.com/2/users/me", { method: "GET", headers: { authorization: `Bearer ${accessToken}` }, timeoutMs: 10_000 });
  if (r.status !== 200) throw new BotLoginError(`X did not say which account the bot is (HTTP ${r.status}).`);
  return (JSON.parse(new TextDecoder().decode(r.body)) as { data: { id: string; username: string } }).data;
}

const sha = (s: string) => createHash("sha256").update(s).digest();

function seal(plain: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", sha(`x-bot:${secret}`), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}

function open(sealed: string, secret: string): string {
  const b = Buffer.from(sealed, "base64");
  const d = createDecipheriv("aes-256-gcm", sha(`x-bot:${secret}`), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}

export interface BotSession {
  accessToken: string;
  accountId: string;
}

/** A valid access token, refreshed when it is about to expire. */
export async function botSession(c: BotCredentials, fetcher: TokenFetch = safeFetch): Promise<BotSession> {
  const seed = sha(`${c.clientSecret}:${c.refreshToken}`).toString("hex");
  // The row lock keeps two workers from spending the same single-use refresh token.
  const s = await asSystem(async (q) => {
    await q.query(
      `INSERT INTO x_bot_auth (seed_hash, refresh_token) VALUES ($1,$2)
       ON CONFLICT (id) DO UPDATE SET seed_hash=EXCLUDED.seed_hash, refresh_token=EXCLUDED.refresh_token, access_token=NULL, expires_at=NULL, account_id=NULL, username=NULL
        WHERE x_bot_auth.seed_hash <> EXCLUDED.seed_hash`,
      [seed, seal(c.refreshToken, c.clientSecret)],
    );
    const { rows } = await q.query<{ refresh_token: string; access_token: string | null; fresh: boolean | null; account_id: string | null }>(
      "SELECT refresh_token, access_token, expires_at > now() + interval '3 minutes' AS fresh, account_id FROM x_bot_auth FOR UPDATE",
    );
    const row = rows[0];
    if (row.access_token && row.fresh) return { accessToken: open(row.access_token, c.clientSecret), accountId: row.account_id };
    const t = await requestTokens(c, { grant_type: "refresh_token", refresh_token: open(row.refresh_token, c.clientSecret) }, fetcher);
    await q.query("UPDATE x_bot_auth SET refresh_token=$1, access_token=$2, expires_at = now() + ($3 || ' seconds')::interval, updated_at=now()", [
      seal(t.refreshToken, c.clientSecret),
      seal(t.accessToken, c.clientSecret),
      String(t.expiresIn),
    ]);
    return { accessToken: t.accessToken, accountId: row.account_id };
  });
  if (s.accountId) return { accessToken: s.accessToken, accountId: s.accountId };
  const me = await whoAmI(s.accessToken, fetcher);
  // Replies go out under this account's name, so it has to be the intended one.
  if (me.username.toLowerCase() !== botHandle().toLowerCase()) throw new BotLoginError(`The bot is signed in as @${me.username}, not @${botHandle()}. Run "npm run bot:connect" as the bot account, or fix X_BOT_HANDLE.`);
  await asSystem((q) => q.query("UPDATE x_bot_auth SET account_id=$1, username=$2", [me.id, me.username]));
  return { accessToken: s.accessToken, accountId: me.id };
}
