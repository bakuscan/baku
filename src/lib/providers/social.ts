/**
 * Social adapters.
 * - X API v2 (official; requires X_BEARER_TOKEN, data depends on access tier).
 * - Telegram public channel/group preview pages (t.me) — public, no login.
 * - Discord invite metadata (public invite endpoint with counts).
 */
import * as cheerio from "cheerio";

import { HttpError, type HttpClient } from "@/lib/http/client";

const X_API = "https://api.x.com/2";
/** X API is pay-per-use (each post read is billed), so samples are kept small. */
export const X_TIMELINE_POSTS = 20;
export const X_REPLY_POSTS = 30;

export class MissingCredentialsError extends Error {}

function xHeaders() {
  const token = process.env.X_BEARER_TOKEN;
  if (!token) throw new MissingCredentialsError("X_BEARER_TOKEN is not configured.");
  return { authorization: `Bearer ${token}` };
}

export interface XUser {
  id: string;
  name: string;
  username: string;
  created_at?: string;
  description?: string;
  verified?: boolean;
  verified_type?: string;
  protected?: boolean;
  url?: string;
  entities?: { url?: { urls?: { expanded_url?: string }[] }; description?: { urls?: { expanded_url?: string }[] } };
  public_metrics?: { followers_count: number; following_count: number; tweet_count: number; listed_count: number; like_count?: number };
}

export interface XPost {
  id: string;
  text: string;
  created_at?: string;
  author_id?: string;
  conversation_id?: string;
  public_metrics?: { retweet_count: number; reply_count: number; like_count: number; quote_count: number; impression_count?: number };
}

const USER_FIELDS = "created_at,description,public_metrics,verified,verified_type,url,entities,protected";

export const xApi = {
  user: async (http: HttpClient, username: string) => {
    const r = await http.getJson<{ data?: XUser }>(
      `${X_API}/users/by/username/${encodeURIComponent(username)}?user.fields=${USER_FIELDS}`,
      { provider: "x", headers: xHeaders(), retries: 1 },
    );
    return r.data ?? null;
  },
  /** Recent posts. X bills every post read, so keep the sample small (the API allows 5 to 100). */
  timeline: async (http: HttpClient, userId: string, max = X_TIMELINE_POSTS) => {
    const r = await http.getJson<{ data?: XPost[] }>(
      `${X_API}/users/${userId}/tweets?max_results=${Math.min(100, Math.max(5, max))}&exclude=retweets&tweet.fields=created_at,public_metrics,conversation_id`,
      { provider: "x", headers: xHeaders(), retries: 1 },
    );
    return r.data ?? [];
  },
  post: async (http: HttpClient, id: string) => {
    const r = await http.getJson<{ data?: XPost; includes?: { users?: XUser[] } }>(
      `${X_API}/tweets/${id}?tweet.fields=created_at,public_metrics,author_id,conversation_id&expansions=author_id&user.fields=${USER_FIELDS}`,
      { provider: "x", headers: xHeaders(), retries: 1 },
    );
    return r.data ? { post: r.data, author: r.includes?.users?.[0] ?? null } : null;
  },
  /** Recent replies in a conversation. Requires a tier with recent search; returns null if not permitted. */
  replies: async (http: HttpClient, conversationId: string) => {
    try {
      const r = await http.getJson<{ data?: XPost[]; includes?: { users?: XUser[] } }>(
        `${X_API}/tweets/search/recent?query=${encodeURIComponent(`conversation_id:${conversationId}`)}&max_results=${X_REPLY_POSTS}&tweet.fields=created_at,public_metrics,author_id&expansions=author_id&user.fields=created_at,public_metrics`,
        { provider: "x", headers: xHeaders(), retries: 0 },
      );
      return { posts: r.data ?? [], users: r.includes?.users ?? [] };
    } catch (e) {
      if (e instanceof HttpError && (e.status === 403 || e.status === 401 || e.status === 400)) return null;
      throw e;
    }
  },
};

export function xUserLinks(u: XUser): string[] {
  return [
    ...(u.entities?.url?.urls ?? []).map((x) => x.expanded_url),
    ...(u.entities?.description?.urls ?? []).map((x) => x.expanded_url),
  ].filter((x): x is string => Boolean(x));
}

// ---------------------------------------------------------------- Telegram

export interface TelegramInfo {
  name: string;
  title: string | null;
  kind: "channel" | "group" | "user" | "unknown";
  members: number | null;
  online: number | null;
  description: string | null;
}

export function parseTelegramPage(html: string, name: string): TelegramInfo | null {
  const $ = cheerio.load(html);
  const title = $(".tgme_page_title").text().trim() || null;
  if (!title) return null;
  const extra = $(".tgme_page_extra").text().replace(/ /g, " ").trim();
  const parseCount = (re: RegExp) => {
    const m = re.exec(extra);
    return m ? Number(m[1].replace(/[\s,.]/g, "")) : null;
  };
  const members = parseCount(/([\d\s,.]+)\s+(members|subscribers)/i);
  const online = parseCount(/([\d\s,.]+)\s+online/i);
  const kind = /subscribers/i.test(extra) ? "channel" : /members/i.test(extra) ? "group" : /^@/.test(extra) ? "user" : "unknown";
  return { name, title, kind, members, online, description: $(".tgme_page_description").text().trim() || null };
}

export async function telegramInfo(http: HttpClient, name: string): Promise<TelegramInfo | null> {
  const r = await http.getText(`https://t.me/${encodeURIComponent(name)}`, {
    provider: "telegram",
    acceptStatus: (s) => s === 200,
    retries: 1,
    maxBytes: 512 * 1024,
  });
  return parseTelegramPage(r.text, name);
}

// ---------------------------------------------------------------- Discord

export interface DiscordInfo {
  code: string;
  guildName: string | null;
  members: number | null;
  online: number | null;
  verificationLevel: number | null;
}

export async function discordInvite(http: HttpClient, code: string): Promise<DiscordInfo | null> {
  try {
    const r = await http.getJson<{
      guild?: { name?: string; verification_level?: number };
      approximate_member_count?: number;
      approximate_presence_count?: number;
    }>(`https://discord.com/api/v10/invites/${encodeURIComponent(code)}?with_counts=true`, { provider: "discord", retries: 1 });
    return {
      code,
      guildName: r.guild?.name ?? null,
      members: r.approximate_member_count ?? null,
      online: r.approximate_presence_count ?? null,
      verificationLevel: r.guild?.verification_level ?? null,
    };
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return null; // expired or invalid invite
    throw e;
  }
}
