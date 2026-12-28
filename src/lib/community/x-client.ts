/** The bot account's side of the X API: read its mentions, post its replies. */
import type { HttpClient } from "@/lib/http/client";
import type { XUser } from "@/lib/providers/social";

import type { BotSession } from "./x-auth";

const API = "https://api.x.com/2";

interface Entities {
  urls?: { expanded_url?: string; unwound_url?: string }[];
}

export interface MentionPost {
  id: string;
  text: string;
  author_id: string;
  created_at: string;
  conversation_id?: string;
  entities?: Entities;
  /** Full text of posts longer than 280 characters. */
  note_tweet?: { text: string; entities?: Entities };
  referenced_tweets?: { type: "replied_to" | "quoted" | "retweeted"; id: string }[];
}

export interface MentionBatch {
  posts: MentionPost[];
  /** Posts the mentions reply to or quote. */
  related: Map<string, MentionPost>;
  users: Map<string, XUser>;
}

export interface BotApi {
  /** Numeric id of the bot account. */
  readonly botId: string;
  mentions(opts: { sinceId?: string | null; startTime?: string }): Promise<MentionBatch>;
  /** `key` lets X recognise a repeat of the same reply. */
  reply(toPostId: string, text: string, key: string): Promise<string>;
  /** Which of these posts were deleted or are no longer public. At most 100 ids. */
  gone(postIds: string[]): Promise<string[]>;
}

interface MentionResponse {
  data?: MentionPost[];
  includes?: { tweets?: MentionPost[]; users?: XUser[] };
  meta?: { next_token?: string };
}

/** X lists posts it will not return here, each with the reason. */
interface LookupResponse {
  errors?: { type?: string; value?: string; resource_id?: string }[];
}

const MAX_PAGES = 5;

export function createBotApi(http: HttpClient, session: BotSession): BotApi {
  const botId = session.accountId;
  const headers = { authorization: `Bearer ${session.accessToken}` };
  return {
    botId,
    async mentions({ sinceId, startTime }) {
      const out: MentionBatch = { posts: [], related: new Map(), users: new Map() };
      let next: string | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const q = new URLSearchParams({
          max_results: "100",
          "tweet.fields": "author_id,conversation_id,created_at,entities,note_tweet,referenced_tweets",
          expansions: "author_id,entities.mentions.username,referenced_tweets.id,referenced_tweets.id.author_id",
          "user.fields": "name,username,url,entities",
        });
        if (sinceId) q.set("since_id", sinceId);
        else if (startTime) q.set("start_time", startTime);
        if (next) q.set("pagination_token", next);
        const url = `${API}/users/${botId}/mentions?${q}`;
        const r = await http.getJson<MentionResponse>(url, { provider: "x_bot", headers, retries: 1 });
        out.posts.push(...(r.data ?? []));
        for (const t of r.includes?.tweets ?? []) out.related.set(t.id, t);
        for (const u of r.includes?.users ?? []) out.users.set(u.id, u);
        next = r.meta?.next_token;
        if (!next) break;
      }
      return out;
    },
    async reply(toPostId, text, key) {
      const r = await http.postJson<{ data?: { id?: string } }>(
        `${API}/tweets`,
        { text, reply: { in_reply_to_tweet_id: toPostId } },
        { provider: "x_bot", headers: { ...headers, "idempotency-key": key }, retries: 0 },
      );
      if (!r.data?.id) throw new Error("X accepted the reply but returned no post id.");
      return r.data.id;
    },
    async gone(postIds) {
      const r = await http.getJson<LookupResponse>(`${API}/tweets?${new URLSearchParams({ ids: postIds.join(",") })}`, { provider: "x_bot", headers, retries: 1 });
      // Only posts X names as gone: one that is merely missing from an answer stays.
      return (r.errors ?? []).filter((e) => /\/(resource-not-found|not-authorized-for-resource)$/.test(e.type ?? "")).flatMap((e) => e.resource_id ?? e.value ?? []);
    },
  };
}
