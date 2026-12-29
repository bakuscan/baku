/**
 * Watchlist monitoring. Each check takes a snapshot from the same providers
 * used by investigations and compares it with the previous snapshot.
 * Detection is only as timely as the scheduler interval and the providers'
 * own update delays; nothing here is real-time.
 */
import { getChain } from "@/lib/chains/registry";
import { asSystem } from "@/lib/db/context";
import { createHttpClient, type HttpClient } from "@/lib/http/client";
import type { TokenRef } from "@/lib/investigation/types";
import { errorMessage } from "@/lib/modules/base";
import { github } from "@/lib/providers/github";
import { dexTokenPairs, pairsForToken, summarizePairs } from "@/lib/providers/market";
import { goplusEvm } from "@/lib/providers/security";
import { xApi } from "@/lib/providers/social";
import type { FindingSeverity } from "@/lib/scoring/engine";
import { safeFetch } from "@/lib/security/safe-fetch";

export interface WatchTarget {
  token?: TokenRef | null;
  github?: { owner: string; repo: string } | null;
  x?: string | null;
  website?: string | null;
}

export interface MonitorPrefs {
  liquidity: boolean;
  holders: boolean;
  developerWallets: boolean;
  githubReleases: boolean;
  githubInactivity: boolean;
  xActivity: boolean;
  security: boolean;
}

export const DEFAULT_PREFS: MonitorPrefs = {
  liquidity: true,
  holders: true,
  developerWallets: true,
  githubReleases: true,
  githubInactivity: true,
  xActivity: true,
  security: true,
};

export interface Snapshot {
  takenAt: string;
  liquidityUsd?: number | null;
  priceUsd?: number | null;
  top10Pct?: number | null;
  holderCount?: number | null;
  creatorPercent?: number | null;
  ownerAddress?: string | null;
  securityFlags?: Record<string, boolean | null>;
  githubPushedAt?: string | null;
  githubLatestRelease?: string | null;
  xFollowers?: number | null;
  xLastPostAt?: string | null;
  errors: string[];
}

export interface AlertDraft {
  type: string;
  severity: FindingSeverity;
  title: string;
  body: string;
  pref: keyof MonitorPrefs;
  data?: unknown;
}

export async function takeSnapshot(http: HttpClient, t: WatchTarget): Promise<Snapshot> {
  const s: Snapshot = { takenAt: new Date().toISOString(), errors: [] };
  const tasks: Promise<void>[] = [];
  if (t.token) {
    const token = t.token;
    tasks.push(
      (async () => {
        const m = summarizePairs(pairsForToken(await dexTokenPairs(http, token.address), token.address));
        s.liquidityUsd = m?.liquidityUsd ?? 0;
        s.priceUsd = m?.priceUsd ?? null;
      })().catch((e) => void s.errors.push(`market: ${errorMessage(e)}`)),
    );
    if (token.family === "evm") {
      tasks.push(
        (async () => {
          const sec = await goplusEvm(http, token.chainId, token.address);
          if (!sec) return;
          const counted = sec.holders.filter((h) => !h.isLocked && !/pair|pool|lp|dead|burn/i.test(h.tag ?? "") && !h.address.toLowerCase().startsWith("0x000000000000000000000000000000000000"));
          s.top10Pct = counted.slice(0, 10).reduce((a, h) => a + h.percent, 0);
          s.holderCount = sec.holderCount;
          s.creatorPercent = sec.creatorPercent;
          s.ownerAddress = sec.ownerAddress;
          s.securityFlags = { honeypot: sec.honeypot, cannotSellAll: sec.cannotSellAll, mintable: sec.mintable, ownerChangeBalance: sec.ownerChangeBalance, blacklist: sec.blacklist, transferPausable: sec.transferPausable, slippageModifiable: sec.slippageModifiable, hiddenOwner: sec.hiddenOwner };
        })().catch((e) => void s.errors.push(`security: ${errorMessage(e)}`)),
      );
    }
  }
  if (t.github) {
    const g = t.github;
    tasks.push(
      (async () => {
        const [repo, releases] = await Promise.all([github.repo(http, g.owner, g.repo), github.releases(http, g.owner, g.repo)]);
        s.githubPushedAt = repo?.pushed_at ?? null;
        s.githubLatestRelease = releases?.find((r) => !r.draft)?.tag_name ?? null;
      })().catch((e) => void s.errors.push(`github: ${errorMessage(e)}`)),
    );
  }
  if (t.x && process.env.X_BEARER_TOKEN) {
    const handle = t.x;
    tasks.push(
      (async () => {
        const u = await xApi.user(http, handle);
        s.xFollowers = u?.public_metrics?.followers_count ?? null;
        if (u) s.xLastPostAt = (await xApi.timeline(http, u.id, 5))[0]?.created_at ?? null;
      })().catch((e) => void s.errors.push(`x: ${errorMessage(e)}`)),
    );
  }
  await Promise.all(tasks);
  return s;
}

const pctChange = (a: number, b: number) => (a === 0 ? (b === 0 ? 0 : 100) : ((b - a) / a) * 100);
const days = (iso?: string | null) => (iso ? (Date.now() - new Date(iso).getTime()) / 86_400_000 : null);

/** Pure comparison of two snapshots (unit tested). */
export function diffSnapshots(prev: Snapshot | null, next: Snapshot, label: string): AlertDraft[] {
  const alerts: AlertDraft[] = [];
  if (!prev) return alerts;
  if (prev.liquidityUsd != null && next.liquidityUsd != null && prev.liquidityUsd > 1000) {
    const c = pctChange(prev.liquidityUsd, next.liquidityUsd);
    if (c <= -30) {
      alerts.push({ type: "liquidity_drop", pref: "liquidity", severity: c <= -70 ? "critical" : "high", title: `${label}: liquidity fell ${Math.abs(c).toFixed(0)}%`, body: `Liquidity moved from $${Math.round(prev.liquidityUsd).toLocaleString("en-US")} to $${Math.round(next.liquidityUsd).toLocaleString("en-US")} since the last check.`, data: { prev: prev.liquidityUsd, next: next.liquidityUsd } });
    } else if (c >= 100) {
      alerts.push({ type: "liquidity_increase", pref: "liquidity", severity: "info", title: `${label}: liquidity rose ${c.toFixed(0)}%`, body: "Liquidity more than doubled since the last check.", data: { prev: prev.liquidityUsd, next: next.liquidityUsd } });
    }
  }
  if (prev.top10Pct != null && next.top10Pct != null && Math.abs(next.top10Pct - prev.top10Pct) >= 10) {
    const up = next.top10Pct > prev.top10Pct;
    alerts.push({ type: "holder_concentration", pref: "holders", severity: up ? "medium" : "low", title: `${label}: top-10 holder share ${up ? "rose" : "fell"} to ${next.top10Pct.toFixed(1)}%`, body: `Previously ${prev.top10Pct.toFixed(1)}%. Large holders ${up ? "accumulated" : "distributed"} tokens.`, data: { prev: prev.top10Pct, next: next.top10Pct } });
  }
  if (prev.creatorPercent != null && next.creatorPercent != null && Math.abs(next.creatorPercent - prev.creatorPercent) >= 2) {
    const sold = next.creatorPercent < prev.creatorPercent;
    alerts.push({ type: "developer_wallet", pref: "developerWallets", severity: sold ? "high" : "medium", title: `${label}: deployer wallet ${sold ? "reduced" : "increased"} holdings`, body: `Deployer share moved from ${prev.creatorPercent.toFixed(2)}% to ${next.creatorPercent.toFixed(2)}% of supply.`, data: { prev: prev.creatorPercent, next: next.creatorPercent } });
  }
  if (prev.ownerAddress && next.ownerAddress && prev.ownerAddress.toLowerCase() !== next.ownerAddress.toLowerCase()) {
    alerts.push({ type: "ownership_change", pref: "security", severity: "high", title: `${label}: contract owner changed`, body: `Owner changed from ${prev.ownerAddress} to ${next.ownerAddress}.` });
  }
  for (const [flag, value] of Object.entries(next.securityFlags ?? {})) {
    if (value === true && prev.securityFlags?.[flag] === false) {
      alerts.push({ type: "security_flag", pref: "security", severity: flag === "honeypot" || flag === "cannotSellAll" ? "critical" : "high", title: `${label}: new security flag "${flag}"`, body: "A security provider now reports this capability or behaviour, which it did not report at the previous check." });
    }
  }
  if (next.githubLatestRelease && prev.githubLatestRelease !== next.githubLatestRelease) {
    alerts.push({ type: "github_release", pref: "githubReleases", severity: "info", title: `${label}: new release ${next.githubLatestRelease}`, body: `A new GitHub release was published${prev.githubLatestRelease ? ` (previous: ${prev.githubLatestRelease})` : ""}.` });
  }
  const prevIdle = days(prev.githubPushedAt);
  const nextIdle = days(next.githubPushedAt);
  if (prevIdle !== null && nextIdle !== null && prevIdle < 90 && nextIdle >= 90) {
    alerts.push({ type: "github_inactive", pref: "githubInactivity", severity: "medium", title: `${label}: no code pushed for 90 days`, body: "The tracked repository has become inactive." });
  }
  if (prev.xFollowers != null && next.xFollowers != null && prev.xFollowers > 500) {
    const c = pctChange(prev.xFollowers, next.xFollowers);
    if (Math.abs(c) >= 20) alerts.push({ type: "x_followers", pref: "xActivity", severity: c < 0 ? "medium" : "info", title: `${label}: X followers ${c < 0 ? "dropped" : "jumped"} ${Math.abs(c).toFixed(0)}%`, body: `From ${prev.xFollowers.toLocaleString("en-US")} to ${next.xFollowers.toLocaleString("en-US")}. Sudden jumps can indicate purchased followers; drops can indicate purges or suspensions.` });
  }
  const prevPost = days(prev.xLastPostAt);
  const nextPost = days(next.xLastPostAt);
  if (prevPost !== null && nextPost !== null && prevPost < 30 && nextPost >= 30) {
    alerts.push({ type: "x_inactive", pref: "xActivity", severity: "medium", title: `${label}: X account silent for 30 days`, body: "No new posts from the project's X account in 30 days." });
  }
  return alerts;
}

export async function runMonitor(watchlistId: string, httpOverride?: HttpClient) {
  const w = await asSystem(async (q) => {
    const { rows } = await q.query<{ id: string; user_id: string; name: string; target: WatchTarget; monitors: Partial<MonitorPrefs>; last_snapshot: Snapshot | null }>(
      "SELECT id, user_id, name, target, monitors, last_snapshot FROM watchlists WHERE id=$1",
      [watchlistId],
    );
    return rows[0];
  });
  if (!w) return;
  const http = httpOverride ?? createHttpClient({ fetcher: safeFetch, budget: 40 });
  const next = await takeSnapshot(http, w.target);
  const prefs = { ...DEFAULT_PREFS, ...w.monitors };
  const alerts = diffSnapshots(w.last_snapshot, next, w.name).filter((a) => prefs[a.pref]);
  await asSystem(async (q) => {
    for (const a of alerts) {
      await q.query("INSERT INTO alerts (user_id, watchlist_id, type, severity, title, body, data) VALUES ($1,$2,$3,$4,$5,$6,$7)", [
        w.user_id, w.id, a.type, a.severity, a.title, a.body, a.data === undefined ? null : JSON.stringify(a.data),
      ]);
    }
    await q.query("UPDATE watchlists SET last_snapshot=$2, last_checked_at=now() WHERE id=$1", [w.id, JSON.stringify(next)]);
  });
  return { alerts: alerts.length, errors: next.errors };
}

export function watchTargetFromResult(result: { modules: Record<string, { data?: unknown } | undefined>; graph: { nodes: { type: string; label: string; url?: string; confidence: number }[] } }, token: TokenRef | null): WatchTarget {
  const repo = (result.modules.github?.data as { repo?: { fullName: string } } | null)?.repo?.fullName;
  const x = result.graph.nodes.find((n) => n.type === "x" && n.confidence >= 0.6)?.label.replace(/^@/, "") ?? null;
  const website = result.graph.nodes.find((n) => n.type === "website")?.url ?? null;
  return {
    token: token && getChain(token.chainId) ? token : null,
    github: repo ? { owner: repo.split("/")[0], repo: repo.split("/")[1] } : null,
    x,
    website,
  };
}
