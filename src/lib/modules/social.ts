/**
 * X investigation and community (Telegram / Discord) presence.
 * Accounts are never labelled as bots; engagement patterns are reported as
 * indicators with their sampling method and API limits disclosed.
 */
import { registrableDomain } from "@/lib/recon/extract";
import { HttpError } from "@/lib/http/client";
import { MissingCredentialsError, discordInvite, telegramInfo, xApi, xUserLinks, type XPost, type XUser } from "@/lib/providers/social";

import { ResultBuilder, bands, clampScore, daysSince, errorMessage, median, skipped, type ModuleContext } from "./base";

export async function xModule(ctx: ModuleContext) {
  const node = ctx.graph.byType("x")[0];
  if (!node) return skipped("social_x", "No X account was linked to the project.");
  const handle = node.label.replace(/^@/, "");
  const b = new ResultBuilder("social_x");
  b.addLimitation("Data comes from the official X API; available fields and volume depend on the configured access tier. Up to 100 recent original posts are sampled.");

  let user: XUser | null;
  try {
    await ctx.log(`Reading X profile @${handle}`);
    user = await xApi.user(ctx.http, handle);
  } catch (e) {
    if (e instanceof MissingCredentialsError) return skipped("social_x", "X API credentials (X_BEARER_TOKEN) are not configured, so X analysis was not performed.");
    if (e instanceof HttpError && (e.status === 401 || e.status === 403)) return skipped("social_x", `X API rejected the request (HTTP ${e.status}); check the token and access tier.`);
    return skipped("social_x", `X API request failed: ${errorMessage(e)}`);
  }
  if (!user) {
    const ev = b.addEvidence({ key: "missing", kind: "social", title: `@${handle} not found`, sourceName: "X API", sourceUrl: `https://x.com/${handle}` });
    b.addFinding({ category: "social", title: `Linked X account @${handle} does not exist or is suspended`, severity: "medium", status: "verified", confidence: 0.85, explanation: "The project links to an X account that the X API could not find.", evidenceKeys: [ev] });
    return b.build("completed", `@${handle} not found.`, null);
  }

  const m = user.public_metrics;
  const evProfile = b.addEvidence({ key: "profile", kind: "social", title: `@${user.username} profile`, sourceName: "X API", sourceUrl: `https://x.com/${user.username}`, excerpt: user.description?.slice(0, 280), data: { created_at: user.created_at, public_metrics: m, verified: user.verified, verified_type: user.verified_type } });

  // Identity: does the X profile link back to the official website?
  const links = xUserLinks(user);
  ctx.shared.xProfileLinks = links;
  const site = ctx.graph.byType("website")[0];
  if (site?.url && links.some((l) => registrableDomain(l) === registrableDomain(site.url!))) {
    ctx.graph.link({ from: node.id, to: site.id, relation: "profile links to website", source: "X profile", confidence: 0.9 });
    b.addFinding({ category: "social", title: "X profile and website link to each other", severity: "positive", status: "verified", confidence: 0.9, explanation: `@${user.username} links to ${new URL(site.url).hostname}, which links back. This bidirectional link is strong evidence they are controlled by the same team.`, evidenceKeys: [evProfile] });
  }

  const ageDays = daysSince(user.created_at);
  if (ageDays !== null) {
    b.addComponent({ id: "x.account_age", category: "social", label: "Account age", score: bands(ageDays, [[30, 20], [90, 40], [365, 65], [730, 85]], 95), confidence: 0.9, evidenceKeys: [evProfile], explanation: `${Math.round(ageDays)} days old` });
    if (ageDays < 30) b.addFinding({ category: "social", title: ageDays < 1 ? "X account is less than a day old" : `X account is only ${Math.round(ageDays)} day${Math.round(ageDays) === 1 ? "" : "s"} old`, severity: "medium", status: "verified", confidence: 0.9, explanation: "Very new accounts give little history to evaluate.", evidenceKeys: [evProfile] });
  }

  let posts: XPost[] = [];
  try {
    posts = await xApi.timeline(ctx.http, user.id);
  } catch (e) {
    b.addLimitation(`Timeline unavailable: ${errorMessage(e)}`);
  }
  const evPosts = b.addEvidence({ key: "timeline", kind: "social", title: `${posts.length} recent posts sampled`, sourceName: "X API", sourceUrl: `https://x.com/${user.username}`, data: posts.slice(0, 20).map((p) => ({ id: p.id, created_at: p.created_at, metrics: p.public_metrics, text: p.text.slice(0, 200) })) });

  let stats: Record<string, number | null> = {};
  if (posts.length) {
    const dates = posts.map((p) => new Date(p.created_at ?? 0).getTime()).filter(Boolean).sort((a, c) => c - a);
    const last30 = dates.filter((d) => Date.now() - d < 30 * 86_400_000).length;
    const lastPostDays = (Date.now() - dates[0]) / 86_400_000;
    const followers = m?.followers_count ?? 0;
    const engagements = posts.map((p) => (p.public_metrics ? p.public_metrics.like_count + p.public_metrics.retweet_count + p.public_metrics.reply_count + p.public_metrics.quote_count : 0));
    const medEng = median(engagements) ?? 0;
    const rate = followers > 0 ? (medEng / followers) * 100 : null;
    // Coefficient of variation of engagement: extreme spikes vs a flat baseline.
    const mean = engagements.reduce((s, x) => s + x, 0) / engagements.length;
    const cv = mean > 0 ? Math.sqrt(engagements.reduce((s, x) => s + (x - mean) ** 2, 0) / engagements.length) / mean : null;
    const gaps = dates.slice(1).map((d, i) => (dates[i] - d) / 86_400_000);
    stats = { postsSampled: posts.length, postsLast30d: last30, lastPostDays, medianEngagement: medEng, engagementRatePct: rate, engagementCv: cv, medianGapDays: median(gaps) };

    b.addComponent({ id: "x.activity", category: "social", label: "Posting activity", score: lastPostDays > 90 ? 10 : bands(-last30, [[-20, 100], [-8, 85], [-3, 65], [-1, 45]], 30), confidence: 0.8, evidenceKeys: [evPosts], explanation: `${last30} posts in the last 30 days; last post ${Math.round(lastPostDays)} days ago` });
    if (rate !== null) {
      b.addComponent({ id: "x.engagement", category: "social", label: "Engagement quality", score: rate < 0.01 ? 20 : rate < 0.05 ? 45 : rate < 0.3 ? 75 : rate < 5 ? 90 : 60, confidence: 0.6, evidenceKeys: [evPosts], explanation: `median engagement ${medEng.toFixed(0)} per post = ${rate.toFixed(3)}% of followers` });
      if (followers > 10_000 && rate < 0.01) {
        b.addFinding({ category: "social", title: "Very low engagement relative to follower count", severity: "medium", status: "heuristic", confidence: 0.55, explanation: `${followers.toLocaleString("en-US")} followers but a median of ${medEng.toFixed(0)} engagements per post. This can indicate an inactive or inorganically grown audience; it is not proof of either.`, evidenceKeys: [evPosts, evProfile] });
      }
    }
    if (lastPostDays > 90) b.addFinding({ category: "social", title: `No X posts for ${Math.round(lastPostDays)} days`, severity: "medium", status: "verified", confidence: 0.85, explanation: "The account appears inactive.", evidenceKeys: [evPosts] });
  }

  // Reply analysis for a specific post, when the access tier allows search.
  let replySample: { total: number; newAccounts: number; duplicateTexts: number } | null = null;
  if (ctx.target.kind === "x_post") {
    try {
      const p = await xApi.post(ctx.http, ctx.target.x!.postId!);
      if (p?.post.conversation_id) {
        const replies = await xApi.replies(ctx.http, p.post.conversation_id);
        if (!replies) b.addLimitation("Reply analysis requires an X API tier with recent search; it was not available.");
        else {
          const users = new Map(replies.users.map((u) => [u.id, u]));
          const newAccounts = replies.posts.filter((r) => (daysSince(users.get(r.author_id ?? "")?.created_at) ?? 9999) < 30).length;
          const texts = replies.posts.map((r) => r.text.replace(/@\w+/g, "").trim().toLowerCase());
          const duplicateTexts = texts.length - new Set(texts).size;
          replySample = { total: replies.posts.length, newAccounts, duplicateTexts };
          const evReplies = b.addEvidence({ key: "replies", kind: "social", title: `${replies.posts.length} replies sampled`, sourceName: "X API recent search", sourceUrl: `https://x.com/${user.username}/status/${p.post.id}`, data: replySample });
          if (replies.posts.length >= 10) {
            const share = (newAccounts + duplicateTexts) / replies.posts.length;
            b.addComponent({ id: "x.reply_quality", category: "social", label: "Reply authenticity indicators", score: clampScore(100 - share * 120), confidence: 0.45, evidenceKeys: [evReplies], explanation: `${newAccounts} replies from accounts <30 days old, ${duplicateTexts} duplicate reply texts` });
            if (share > 0.4) b.addFinding({ category: "social", title: "Replies show repetitive or new-account patterns", severity: "medium", status: "heuristic", confidence: 0.45, explanation: `${Math.round(share * 100)}% of sampled replies are duplicates or from very new accounts. Possible coordinated promotion; not a determination that accounts are bots.`, evidenceKeys: [evReplies] });
          }
        }
      }
    } catch (e) {
      b.addLimitation(`Post analysis failed: ${errorMessage(e)}`);
    }
  }

  return b.build("completed", `@${user.username}: ${m?.followers_count?.toLocaleString("en-US") ?? "?"} followers, ${stats.postsLast30d ?? 0} posts in 30 days.`, {
    handle: user.username,
    name: user.name,
    description: user.description ?? null,
    createdAt: user.created_at ?? null,
    verified: user.verified ?? null,
    verifiedType: user.verified_type ?? null,
    metrics: m ?? null,
    links,
    stats,
    replySample,
    recentPosts: posts.slice(0, 10).map((p) => ({ id: p.id, createdAt: p.created_at, text: p.text.slice(0, 280), metrics: p.public_metrics })),
  });
}

export async function communityModule(ctx: ModuleContext) {
  const tg = ctx.graph.byType("telegram").slice(0, 2);
  const dc = ctx.graph.byType("discord").slice(0, 2);
  if (!tg.length && !dc.length) return skipped("community", "No Telegram or Discord links were found on official channels.");
  const b = new ResultBuilder("community");
  b.addLimitation("Telegram and Discord are measured from public preview pages and invite metadata only; message content is not read.");
  const data: { telegram: unknown[]; discord: unknown[] } = { telegram: [], discord: [] };

  for (const n of tg) {
    const name = n.label.replace("t.me/", "");
    try {
      await ctx.log(`Checking Telegram ${name}`);
      const info = await telegramInfo(ctx.http, name);
      if (!info) {
        b.addLimitation(`t.me/${name} has no public preview (private, deleted or a bot).`);
        continue;
      }
      data.telegram.push(info);
      const ev = b.addEvidence({ key: `tg-${name}`, kind: "social", title: `Telegram ${info.title}`, sourceName: "Telegram public page", sourceUrl: `https://t.me/${name}`, data: info });
      if (info.members !== null) {
        b.addComponent({ id: `community.telegram.${name}`, category: "community", label: `Telegram ${info.kind}`, score: bands(info.members, [[100, 20], [1000, 45], [10_000, 70]], 85), confidence: 0.65, evidenceKeys: [ev], explanation: `${info.members.toLocaleString("en-US")} ${info.kind === "channel" ? "subscribers" : "members"}${info.online !== null ? `, ${info.online.toLocaleString("en-US")} online` : ""}` });
        if (info.online !== null && info.members > 5000 && info.online / info.members < 0.005) {
          b.addFinding({ category: "community", title: "Very few Telegram members online relative to size", severity: "low", status: "heuristic", confidence: 0.4, explanation: `${info.online} of ${info.members} members online. Low ratios can indicate inactive or purchased members.`, evidenceKeys: [ev] });
        }
      }
    } catch (e) {
      b.addLimitation(`Telegram check failed: ${errorMessage(e)}`);
    }
  }
  for (const n of dc) {
    const code = n.label.replace("discord.gg/", "");
    try {
      await ctx.log(`Checking Discord invite ${code}`);
      const info = await discordInvite(ctx.http, code);
      const ev = b.addEvidence({ key: `dc-${code}`, kind: "social", title: info ? `Discord ${info.guildName}` : `Discord invite ${code}`, sourceName: "Discord invite API", sourceUrl: `https://discord.gg/${code}`, data: info });
      if (!info) {
        b.addFinding({ category: "community", title: "Linked Discord invite is invalid or expired", severity: "low", status: "verified", confidence: 0.85, explanation: `discord.gg/${code} no longer resolves to a server.`, evidenceKeys: [ev] });
        b.addComponent({ id: `community.discord.${code}`, category: "community", label: "Discord invite", score: 20, confidence: 0.8, evidenceKeys: [ev] });
        continue;
      }
      data.discord.push(info);
      if (info.members !== null) {
        const onlineRatio = info.online !== null && info.members ? info.online / info.members : null;
        b.addComponent({ id: `community.discord.${code}`, category: "community", label: "Discord server", score: clampScore(bands(info.members, [[100, 20], [1000, 45], [10_000, 70]], 85) + (onlineRatio !== null && onlineRatio > 0.1 ? 10 : 0)), confidence: 0.65, evidenceKeys: [ev], explanation: `${info.members.toLocaleString("en-US")} members, ${info.online?.toLocaleString("en-US") ?? "?"} online` });
      }
    } catch (e) {
      b.addLimitation(`Discord check failed: ${errorMessage(e)}`);
    }
  }
  return b.build("completed", `${data.telegram.length} Telegram, ${data.discord.length} Discord communities measured.`, data);
}

