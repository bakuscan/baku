/** Works out what a post that mentions the bot is asking about. Pure; the text is untrusted. */
import { classifyTarget, type TargetKind } from "@/lib/targets/classify";
import type { XUser } from "@/lib/providers/social";

import type { MentionBatch, MentionPost } from "./x-client";

const LEADING_MENTIONS = /^(?:\s*@[A-Za-z0-9_]{1,15}\b)+/;
/** Chat links and shorteners say nothing about a project on their own. */
const SKIP_HOSTS = /^(?:www\.)?(?:t\.co|t\.me|telegram\.me|discord\.gg|discord\.com|pic\.twitter\.com)$/i;

const fullText = (p: MentionPost) => p.note_tweet?.text ?? p.text;

function urlsOf(p: MentionPost): string[] {
  return [...(p.note_tweet?.entities?.urls ?? []), ...(p.entities?.urls ?? [])].flatMap((u) => u.unwound_url ?? u.expanded_url ?? []);
}

function accept(input: string, kinds: TargetKind[]): string | null {
  const r = classifyTarget(input);
  return r.ok && kinds.includes(r.target.kind) ? input : null;
}

/** A contract, link or $SYMBOL written in the post, strongest first. */
function written(p: MentionPost): string | null {
  const words = fullText(p).split(/[\s,;()<>"'“”]+/).map((w) => w.replace(/^[^\w$@]+|[^\w]+$/g, ""));
  for (const w of words) {
    const address = w.length >= 32 && accept(w, ["contract_address"]);
    if (address) return address;
  }
  // "site[.]com" is how careful people write a link they do not want clicked.
  const defanged = words.filter((w) => w.includes("[.]")).map((w) => w.replace(/^hxxp/i, "http").replaceAll("[.]", "."));
  for (const raw of [...urlsOf(p), ...defanged]) {
    let u: URL;
    try {
      u = new URL(/^https?:/i.test(raw) ? raw : `https://${raw}`);
    } catch {
      continue;
    }
    if (SKIP_HOSTS.test(u.hostname)) continue;
    // X links are left out: accounts go through projectProfile below.
    const hit = accept(u.href, ["website", "github_repo", "github_owner"]);
    if (hit) return hit;
  }
  const symbol = /(?:^|\s)(\$[A-Za-z][A-Za-z0-9]{0,14})\b/.exec(fullText(p))?.[1];
  return symbol ? accept(symbol, ["token_symbol"]) : null;
}

/**
 * An account counts as a project only if its profile links somewhere. The bot
 * publishes a verdict, so it must not be a way to have a private person scored.
 */
const projectProfile = (u: XUser | undefined) => (u?.url ? `https://x.com/${u.username}` : null);

export function targetOf(post: MentionPost, batch: MentionBatch, bot: { id: string; handle: string; inThread: boolean }): string | null {
  const own = written(post);
  if (own) return own;
  // Replies start with the handles X adds by itself, so only later ones were typed as the question.
  const typed = fullText(post).replace(LEADING_MENTIONS, "");
  const isReply = post.referenced_tweets?.some((r) => r.type === "replied_to") ?? false;
  const asked = [...(isReply ? typed : fullText(post)).matchAll(/@([A-Za-z0-9_]{1,15})\b/g)].map((m) => m[1].toLowerCase());
  const byHandle = new Map([...batch.users.values()].map((u) => [u.username.toLowerCase(), u]));
  for (const h of asked) {
    const profile = h !== bot.handle.toLowerCase() && projectProfile(byHandle.get(h));
    if (profile) return profile;
  }
  // Once the bot is in a thread X adds it to every reply; that is chatter, not a call.
  if (bot.inThread && !asked.includes(bot.handle.toLowerCase())) return null;
  for (const ref of post.referenced_tweets ?? []) {
    const parent = ref.type === "retweeted" ? undefined : batch.related.get(ref.id);
    if (!parent || parent.author_id === bot.id) continue;
    const hit = written(parent) ?? (parent.author_id === post.author_id ? null : projectProfile(batch.users.get(parent.author_id)));
    if (hit) return hit;
  }
  return null;
}
