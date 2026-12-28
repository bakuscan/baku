/**
 * The X bot: people mention it under a project's post (or with a link), it
 * scans the project and answers them with the result.
 *
 * Each step is a status change in community_calls, so a restart picks up where
 * it stopped and several workers can share the table. A reply is claimed
 * before it is sent and never sent twice: if the outcome is unknown, the call
 * is marked failed instead of retried.
 */
import { randomBytes } from "node:crypto";

import { findOrCreateWalletUser, type SessionUser } from "@/lib/auth/users";
import { asSystem, isUuid } from "@/lib/db/context";
import { HttpError, createHttpClient } from "@/lib/http/client";
import { ServiceError, createInvestigation } from "@/lib/investigation/service";
import { errorMessage } from "@/lib/modules/base";
import { safeFetch } from "@/lib/security/safe-fetch";
import { classifyTarget } from "@/lib/targets/classify";

import { composeFailure, composeReply } from "./reply";
import { targetOf } from "./target";
import { botCredentials, botHandle, botSession } from "./x-auth";
import { createBotApi, type BotApi } from "./x-client";

/** Owns the bot's scans. A placeholder address nobody can sign for. */
const BOT_WALLET = "0x0000000000000000000000000000000000000b07";
const STATE_KEY = "x_bot_state";
/** The bot shares the workers with the site, so it never holds more than this many scans at once. */
const MAX_ACTIVE = 2;
const PER_AUTHOR_PER_DAY = 5;
/** A finished scan this fresh answers the next call for the same target. */
const REUSE_HOURS = 24;
const MAX_ATTEMPTS = 5;
/** Posts on the Community panel. */
const FEED_SIZE = 30;
const TIDY_KEY = "x_bot_tidied";
/** X gives 24 hours to drop deleted posts, so two failed checks in a row still leave time. */
const TIDY_HOURS = 8;

const dailyLimit = () => {
  const n = Number(process.env.X_BOT_DAILY_LIMIT);
  return Number.isInteger(n) && n > 0 ? n : 100;
};

/** Calls the panel shows. */
const ON_PANEL = "hidden_at IS NULL AND status IN ('queued','scanning','replying','replied')";

async function botUser(): Promise<SessionUser> {
  const id = await findOrCreateWalletUser({ address: BOT_WALLET, displayName: "X bot" });
  await asSystem((q) => q.query("UPDATE subscriptions SET plan='enterprise' WHERE user_id=$1 AND plan <> 'enterprise'", [id]));
  return { id, wallet: BOT_WALLET, role: "user", displayName: "X bot", plan: "enterprise" };
}

interface BotState {
  sinceId: string | null;
  startedAt: string;
}

async function loadState(): Promise<BotState> {
  return asSystem(async (q) => {
    // The first run starts from now: old mentions are not answered.
    await q.query("INSERT INTO system_settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING", [
      STATE_KEY,
      JSON.stringify({ sinceId: null, startedAt: new Date().toISOString() }),
    ]);
    const { rows } = await q.query<{ value: BotState }>("SELECT value FROM system_settings WHERE key=$1", [STATE_KEY]);
    return rows[0].value;
  });
}

/** Reads new mentions and files the ones that name something to scan. Returns how many were queued. */
export async function collectMentions(api: BotApi): Promise<number> {
  const state = await loadState();
  const batch = await api.mentions({ sinceId: state.sinceId, startTime: state.startedAt });
  const handle = botHandle();
  let queued = 0;
  // Oldest first, so limits fall on the latest posts.
  const posts = batch.posts.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
  for (const post of posts) {
    const author = batch.users.get(post.author_id);
    if (!author || post.author_id === api.botId || post.referenced_tweets?.some((r) => r.type === "retweeted")) continue;
    queued += await asSystem(async (q) => {
      const { rows: seen } = await q.query<{ thread: number; author: number; today: number }>(
        `SELECT count(*) FILTER (WHERE conversation_id = $1 AND status <> 'skipped')::int AS thread,
                count(*) FILTER (WHERE author_id = $2 AND status <> 'skipped' AND created_at > now() - interval '1 day')::int AS author,
                count(*) FILTER (WHERE status <> 'skipped' AND created_at > now() - interval '1 day')::int AS today
           FROM community_calls`,
        [post.conversation_id ?? null, post.author_id],
      );
      const input = targetOf(post, batch, { id: api.botId, handle, inThread: seen[0].thread > 0 });
      const target = input ? classifyTarget(input) : null;
      const skip = !target?.ok
        ? "Nothing to scan"
        : seen[0].author >= PER_AUTHOR_PER_DAY
          ? "Author reached the daily limit"
          : seen[0].today >= dailyLimit()
            ? "Bot reached its daily limit"
            : null;
      const { rows } = await q.query(
        `INSERT INTO community_calls (post_id, conversation_id, author_id, author_handle, author_name, post_text, posted_at, target_input, target, status, error)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (post_id) DO NOTHING RETURNING id`,
        [
          post.id,
          post.conversation_id ?? null,
          post.author_id,
          author.username,
          author.name.slice(0, 100),
          (post.note_tweet?.text ?? post.text).slice(0, 1000),
          post.created_at,
          input,
          target?.ok ? target.target.normalized : null,
          skip ? "skipped" : "queued",
          skip,
        ],
      );
      return rows.length && !skip ? 1 : 0;
    });
  }
  const newest = posts.at(-1)?.id;
  if (newest) {
    await asSystem((q) =>
      q.query("UPDATE system_settings SET value = $2, updated_at = now() WHERE key=$1", [STATE_KEY, JSON.stringify({ ...state, sinceId: newest })]),
    );
  }
  return queued;
}

const setCall = (id: string, status: string, error: string | null = null) =>
  asSystem((q) => q.query("UPDATE community_calls SET status=$2, error=$3, updated_at=now() WHERE id=$1", [id, status, error?.slice(0, 500) ?? null]));

/** Starts scans for waiting calls, or attaches a fresh scan of the same target. */
export async function startScans(): Promise<void> {
  const user = await botUser();
  for (;;) {
    const call = await asSystem(async (q) => {
      const { rows: active } = await q.query<{ n: number }>("SELECT count(*)::int AS n FROM investigations WHERE user_id=$1 AND status IN ('queued','running')", [user.id]);
      const { rows } = await q.query<{ id: string; target_input: string; reuse: string | null }>(
        `UPDATE community_calls c SET status='scanning', updated_at=now()
          WHERE c.id = (SELECT id FROM community_calls WHERE status='queued' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
          RETURNING c.id, c.target_input,
            (SELECT i.id FROM investigations i
              WHERE i.user_id = $1 AND i.target_normalized = c.target
                AND (i.status IN ('queued','running') OR (i.status = 'completed' AND i.completed_at > now() - ($2 || ' hours')::interval))
              ORDER BY i.created_at DESC LIMIT 1) AS reuse`,
        [user.id, String(REUSE_HOURS)],
      );
      const next = rows[0];
      if (!next) return null;
      if (next.reuse) {
        await q.query("UPDATE community_calls SET investigation_id=$2 WHERE id=$1", [next.id, next.reuse]);
        return { ...next, wait: false };
      }
      const wait = active[0].n >= MAX_ACTIVE;
      if (wait) await q.query("UPDATE community_calls SET status='queued' WHERE id=$1", [next.id]);
      return { ...next, wait };
    });
    if (!call || call.wait) return;
    if (call.reuse) continue;
    try {
      const investigation = await createInvestigation(user, call.target_input);
      await asSystem((q) => q.query("UPDATE community_calls SET investigation_id=$2 WHERE id=$1", [call.id, investigation]));
    } catch (e) {
      if (e instanceof ServiceError && e.code === "limit") {
        await setCall(call.id, "queued");
        return;
      }
      await setCall(call.id, "failed", errorMessage(e));
    }
  }
}

/** Public address of a report, or null while the site has no public URL to link to. */
function reportUrl(id: string, token: string): string | null {
  const base = process.env.APP_URL?.trim().replace(/\/+$/, "") ?? "";
  return /^https:\/\/[^/]*\./.test(base) ? `${base}/report/${id}?token=${token}` : null;
}

/** Answers every call whose scan has ended. */
export async function sendReplies(api: BotApi): Promise<void> {
  await asSystem((q) =>
    q.query(
      `UPDATE community_calls SET status='failed', updated_at=now(), error='Interrupted; not retried so nobody is answered twice'
        WHERE updated_at < now() - interval '10 minutes'
          AND (status='replying' OR (status='scanning' AND investigation_id IS NULL))`,
    ),
  );
  for (;;) {
    const call = await asSystem(async (q) => {
      const { rows } = await q.query<{ id: string; post_id: string; target: string; attempts: number; investigation_id: string }>(
        `UPDATE community_calls SET status='replying', attempts=attempts+1, updated_at=now()
          WHERE id = (SELECT c.id FROM community_calls c JOIN investigations i ON i.id = c.investigation_id
                       WHERE c.status='scanning' AND i.status IN ('completed','failed','cancelled')
                       ORDER BY c.created_at FOR UPDATE OF c SKIP LOCKED LIMIT 1)
          RETURNING id, post_id, target, attempts, investigation_id`,
      );
      const c = rows[0];
      if (!c) return null;
      const inv = (
        await q.query<{ status: string; overall_score: string | null; verdict: string | null; coverage: string | null }>("SELECT status, overall_score, verdict, coverage FROM investigations WHERE id=$1", [c.investigation_id])
      ).rows[0];
      const { rows: findings } = await q.query<{ title: string; severity: string }>(
        `SELECT title, severity FROM findings WHERE investigation_id=$1 AND status='verified' AND severity IN ('critical','high','medium','positive')
          ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, confidence DESC LIMIT 20`,
        [c.investigation_id],
      );
      // The person who asked has no account here, so the report is opened by link.
      const { rows: shared } = await q.query<{ share_token: string }>(
        "UPDATE reports SET share_token = COALESCE(share_token, $2) WHERE investigation_id=$1 RETURNING share_token",
        [c.investigation_id, randomBytes(24).toString("base64url")],
      );
      const { rows: asked } = await q.query<{ n: number }>("SELECT count(*)::int AS n FROM community_calls WHERE target=$1 AND status IN ('replying','replied','failed')", [c.target]);
      return { ...c, inv, findings, asked: asked[0].n, token: shared[0]?.share_token ?? null };
    });
    if (!call) return;
    const text =
      call.inv.status === "completed"
        ? composeReply({
            target: call.target,
            score: call.inv.overall_score === null ? null : Number(call.inv.overall_score),
            verdict: call.inv.verdict,
            findings: call.findings,
            coverage: call.inv.coverage === null ? null : Number(call.inv.coverage),
            seed: call.post_id,
            asked: call.asked,
            reportUrl: call.token ? reportUrl(call.investigation_id, call.token) : null,
          })
        : composeFailure(call.target, call.asked);
    try {
      const replyId = await api.reply(call.post_id, text, call.id);
      await asSystem((q) => q.query("UPDATE community_calls SET status='replied', reply_post_id=$2, error=NULL, updated_at=now() WHERE id=$1", [call.id, replyId]));
    } catch (e) {
      // 429 is the one answer that proves nothing was posted and a later try can work.
      if (e instanceof HttpError && e.status === 429 && call.attempts < MAX_ATTEMPTS) {
        await setCall(call.id, "scanning", errorMessage(e));
        return;
      }
      await setCall(call.id, "failed", e instanceof HttpError && e.body ? `${e.message}: ${e.body}` : errorMessage(e));
    }
  }
}

/**
 * Drops what people wrote once it is deleted on X, and once it has left the
 * panel. The row stays without its author or text, so a post is never answered
 * twice and the bot still knows which threads it is in.
 */
export async function forgetPosts(api: BotApi): Promise<void> {
  const ids = await asSystem(async (q) => {
    const { rows: due } = await q.query(
      `INSERT INTO system_settings (key, value) VALUES ($1,'true') ON CONFLICT (key) DO UPDATE SET updated_at=now()
        WHERE system_settings.updated_at < now() - ($2 || ' hours')::interval RETURNING key`,
      [TIDY_KEY, String(TIDY_HOURS)],
    );
    if (!due.length) return [];
    const { rows } = await q.query<{ post_id: string }>(`SELECT post_id FROM community_calls WHERE ${ON_PANEL} ORDER BY posted_at DESC LIMIT ${FEED_SIZE}`);
    // The author id is kept for a day, because the daily limit counts it.
    await q.query(
      `UPDATE community_calls SET author_id='', author_handle='deleted', author_name='', post_text='', hidden_at=COALESCE(hidden_at, now())
        WHERE author_id <> '' AND status IN ('replied','skipped','failed') AND created_at < now() - interval '1 day' AND NOT (post_id = ANY($1::text[]))`,
      [rows.map((r) => r.post_id)],
    );
    return rows.map((r) => r.post_id);
  });
  if (!ids.length) return;
  const gone = await api.gone(ids);
  if (!gone.length) return;
  await asSystem((q) =>
    q.query("UPDATE community_calls SET author_handle='deleted', author_name='', post_text='', hidden_at=COALESCE(hidden_at, now()) WHERE post_id = ANY($1::text[])", [gone]),
  );
}

/** One round: read mentions, start scans, send answers. A failed read must not hold up the answers. */
export async function runBotOnce(api: BotApi): Promise<void> {
  let readError: unknown;
  await collectMentions(api).catch((e) => (readError = e));
  await startScans();
  await sendReplies(api);
  await forgetPosts(api);
  if (readError) throw readError;
}

/** Runs the bot until stopped. Returns null when it has no keys or is switched off. */
export function startBot(log: (msg: string) => void): { stop: () => Promise<void> } | null {
  const credentials = botCredentials();
  if (!credentials) return null;
  const seconds = Math.max(15, Number(process.env.X_BOT_POLL_SECONDS) || 60);
  let round: Promise<void> | null = null;
  const tick = () => {
    round ??= botSession(credentials)
      .then((session) => runBotOnce(createBotApi(createHttpClient({ fetcher: safeFetch, budget: 100 }), session)))
      .catch((e) => log(`x bot: ${errorMessage(e)}${e instanceof HttpError && e.body ? ` ${e.body.slice(0, 200)}` : ""}`))
      .finally(() => (round = null));
  };
  const timer = setInterval(tick, seconds * 1000);
  tick();
  log(`x bot started as @${botHandle()} (every ${seconds}s)`);
  return {
    async stop() {
      clearInterval(timer);
      await round;
    },
  };
}

// ---------------------------------------------------------------- feed

export interface CommunityCall {
  id: string;
  postId: string;
  handle: string;
  name: string;
  text: string;
  postedAt: string;
  target: string;
  state: "scanning" | "replied" | "failed";
  progress: number;
  score: number | null;
  verdict: string | null;
  reportHref: string | null;
  replyUrl: string | null;
}

/** Calls shown on the dashboard, newest first. Public: these are public posts and reports shared by link. */
export async function listCommunityCalls(limit = FEED_SIZE): Promise<CommunityCall[]> {
  return asSystem(async (q) => {
    const { rows } = await q.query<{
      id: string; post_id: string; author_handle: string; author_name: string; post_text: string; posted_at: string | Date; target: string;
      status: string; reply_post_id: string | null; investigation_id: string | null; inv_status: string | null; progress: number | null;
      overall_score: string | null; verdict: string | null; share_token: string | null;
    }>(
      `SELECT c.id, c.post_id, c.author_handle, c.author_name, c.post_text, c.posted_at, c.target, c.status, c.reply_post_id,
              c.investigation_id, i.status AS inv_status, i.progress, i.overall_score, i.verdict, r.share_token
         FROM community_calls c
         LEFT JOIN investigations i ON i.id = c.investigation_id
         LEFT JOIN reports r ON r.investigation_id = i.id
        WHERE c.hidden_at IS NULL AND c.status IN ('queued','scanning','replying','replied')
        ORDER BY c.posted_at DESC LIMIT $1`,
      [Math.min(limit, 100)],
    );
    return rows.map((r) => {
      const done = r.inv_status === "completed";
      return {
        id: r.id,
        postId: r.post_id,
        handle: r.author_handle,
        name: r.author_name,
        text: r.post_text,
        postedAt: new Date(r.posted_at).toISOString(),
        target: r.target.replace(/^https?:\/\//, ""),
        state: done ? "replied" : r.status === "replied" ? "failed" : "scanning",
        progress: r.progress ?? 0,
        score: r.overall_score === null ? null : Number(r.overall_score),
        verdict: r.verdict,
        reportHref: done && r.share_token ? `/report/${r.investigation_id}?token=${r.share_token}` : null,
        replyUrl: r.reply_post_id ? `https://x.com/${botHandle()}/status/${r.reply_post_id}` : null,
      };
    });
  });
}

/** Takes a call off the dashboard (admins). The post and the reply on X are not touched. */
export async function hideCommunityCall(id: string): Promise<void> {
  if (!isUuid(id)) return;
  await asSystem((q) => q.query("UPDATE community_calls SET hidden_at=now() WHERE id=$1", [id]));
}
