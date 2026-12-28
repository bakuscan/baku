import "server-only";

import { asSystem } from "@/lib/db/context";
import type { Queryable } from "@/lib/db/client";
import type { ProviderHealth } from "@/lib/http/client";
import type { ScoreResult } from "@/lib/scoring/engine";
import { SCORING_VERSION } from "@/lib/scoring/methodology";

import type { InvestigationResult } from "./types";

const ACCOUNT_TYPES = new Set(["x", "github_owner", "github_repo", "telegram", "discord"]);

/** Writes an investigation's results atomically. Evidence keys are mapped to row ids. */
export async function persistResults(
  investigationId: string,
  result: InvestigationResult,
  score: ScoreResult,
  health: Map<string, ProviderHealth>,
) {
  await asSystem(async (q) => {
    const evidenceIds = new Map<string, string>();
    for (const m of Object.values(result.modules)) {
      for (const e of m?.evidence ?? []) {
        const { rows } = await q.query<{ id: string }>(
          `INSERT INTO evidence (investigation_id, module, kind, title, source_name, source_url, excerpt, data, captured_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [investigationId, m!.module, e.kind, e.title.slice(0, 300), e.sourceName.slice(0, 200), e.sourceUrl ?? null, e.excerpt?.slice(0, 1000) ?? null, e.data === undefined ? null : JSON.stringify(e.data), e.capturedAt],
        );
        evidenceIds.set(e.key, rows[0].id);
      }
    }
    const mapIds = (keys: string[]) => keys.map((k) => evidenceIds.get(k)).filter((x): x is string => Boolean(x));

    for (const m of Object.values(result.modules)) {
      for (const f of m?.findings ?? []) {
        await q.query(
          `INSERT INTO findings (investigation_id, module, category, title, severity, status, confidence, explanation, recommendation, evidence_ids, scam_indicator)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [investigationId, m!.module, f.category, f.title.slice(0, 300), f.severity, f.status, f.confidence.toFixed(2), f.explanation.slice(0, 2000), f.recommendation ?? null, mapIds(f.evidenceKeys), Boolean(f.scamIndicator)],
        );
      }
    }

    // Score breakdown references persisted evidence ids.
    const breakdown = {
      ...score,
      categories: score.categories.map((c) => ({ ...c, components: c.components.map((x) => ({ ...x, evidenceIds: mapIds(x.evidenceIds) })) })),
    };
    await q.query(
      `INSERT INTO scores (investigation_id, version, overall, label, coverage, confidence, verdict, breakdown)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (investigation_id) DO UPDATE SET overall=EXCLUDED.overall, label=EXCLUDED.label, coverage=EXCLUDED.coverage,
         confidence=EXCLUDED.confidence, verdict=EXCLUDED.verdict, breakdown=EXCLUDED.breakdown, version=EXCLUDED.version, created_at=now()`,
      [investigationId, SCORING_VERSION, score.overall, score.label, score.coverage, score.confidence, score.verdict, JSON.stringify(breakdown)],
    );

    for (const n of result.graph.nodes) {
      if (!n.url) continue;
      if (ACCOUNT_TYPES.has(n.type)) {
        await q.query(
          `INSERT INTO discovered_accounts (investigation_id, platform, handle, url, relationship, confidence) VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (investigation_id, platform, handle) DO NOTHING`,
          [investigationId, n.type, n.label, n.url, n.isTarget ? "target" : relationOf(result, n.id), n.confidence.toFixed(2)],
        );
      } else {
        await q.query(
          `INSERT INTO discovered_links (investigation_id, url, kind, source, confidence) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
          [investigationId, n.url, n.type, n.isTarget ? "target" : relationOf(result, n.id), n.confidence.toFixed(2)],
        );
      }
    }

    await persistEntities(q, investigationId, result);

    const { rows: inv } = await q.query<{ user_id: string }>(
      `UPDATE investigations SET status='completed', progress=100, current_stage=NULL, completed_at=now(),
         overall_score=$2, score_label=$3, verdict=$4, coverage=$5, confidence=$6, result=$7
       WHERE id=$1 RETURNING user_id`,
      [investigationId, score.overall, score.label, score.verdict, score.coverage, score.confidence, JSON.stringify(result)],
    );
    await q.query(
      `INSERT INTO reports (investigation_id, user_id, summary) VALUES ($1,$2,$3)
       ON CONFLICT (investigation_id) DO UPDATE SET summary=EXCLUDED.summary, version=reports.version+1, generated_at=now()`,
      [investigationId, inv[0].user_id, result.summary ?? null],
    );

    for (const [provider, h] of health) {
      const status = h.ok > 0 && h.errors + h.unauthorized === 0 ? (h.rateLimited ? "rate_limited" : "connected") : h.unauthorized ? "error" : h.rateLimited && !h.ok ? "rate_limited" : h.ok ? "connected" : "unavailable";
      await q.query(
        `INSERT INTO api_integrations (id, status, last_checked_at, latency_ms, last_error, details) VALUES ($1,$2,now(),$3,$4,$5)
         ON CONFLICT (id) DO UPDATE SET status=EXCLUDED.status, last_checked_at=now(), latency_ms=EXCLUDED.latency_ms, last_error=EXCLUDED.last_error, details=EXCLUDED.details`,
        [provider, status, Math.round(h.totalMs / Math.max(1, h.ok + h.errors + h.rateLimited + h.unauthorized)), h.lastError ?? null, JSON.stringify(h)],
      );
    }
  });
}

function relationOf(result: InvestigationResult, nodeId: string): string {
  const e = result.graph.edges.find((x) => x.to === nodeId);
  return e ? `${e.relation} (${e.source})` : "discovered";
}

type TokenData = {
  chainId: string;
  address: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  totalSupply: string | null;
  market: { priceUsd: number | null; marketCapUsd: number | null; fdvUsd: number | null; liquidityUsd: number; volume24hUsd: number; buys24h: number; sells24h: number; oldestPairCreatedAt: string | null } | null;
  holders: { source: string; holderCount: number | null; top10Pct: number | null; top20Pct: number | null; top50Pct: number | null; rows: unknown[] } | null;
};

async function persistEntities(q: Queryable, investigationId: string, result: InvestigationResult) {
  const token = result.modules.token?.data as TokenData | null | undefined;
  if (token) {
    const { rows } = await q.query<{ id: string }>(
      `INSERT INTO tokens (network_id, address, name, symbol, decimals, total_supply, created_on_chain) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (network_id, address) DO UPDATE SET name=COALESCE(EXCLUDED.name, tokens.name), symbol=COALESCE(EXCLUDED.symbol, tokens.symbol),
         decimals=COALESCE(EXCLUDED.decimals, tokens.decimals), total_supply=COALESCE(EXCLUDED.total_supply, tokens.total_supply), updated_at=now()
       RETURNING id`,
      [token.chainId, token.address, token.name, token.symbol, token.decimals, token.totalSupply && /^\d+$/.test(token.totalSupply) ? token.totalSupply : null, token.market?.oldestPairCreatedAt ?? null],
    );
    const tokenId = rows[0].id;
    if (token.market) {
      const m = token.market;
      await q.query(
        `INSERT INTO token_metrics (token_id, investigation_id, price_usd, market_cap_usd, fdv_usd, liquidity_usd, volume_24h_usd, buys_24h, sells_24h, holder_count, source)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'dexscreener')`,
        [tokenId, investigationId, m.priceUsd, m.marketCapUsd, m.fdvUsd, m.liquidityUsd, m.volume24hUsd, m.buys24h, m.sells24h, token.holders?.holderCount ?? null],
      );
    }
    if (token.holders) {
      const h = token.holders;
      await q.query(
        `INSERT INTO holder_snapshots (token_id, investigation_id, holder_count, top10_pct, top20_pct, top50_pct, holders, source) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [tokenId, investigationId, h.holderCount, h.top10Pct, h.top20Pct, h.top50Pct, JSON.stringify(h.rows.slice(0, 50)), h.source],
      );
    }
  }
  const wallets = result.modules.developer_wallets?.data as { chainId: string; creator: string; fundedBy?: string | null; deployments?: number | null; previousTokens?: unknown[] } | null | undefined;
  if (wallets?.creator) {
    await q.query(
      `INSERT INTO wallet_profiles (network_id, address, role, funded_by, deployed_contracts, notes) VALUES ($1,$2,'deployer',$3,$4,$5)
       ON CONFLICT (network_id, address) DO UPDATE SET funded_by=COALESCE(EXCLUDED.funded_by, wallet_profiles.funded_by), deployed_contracts=EXCLUDED.deployed_contracts, updated_at=now()`,
      [wallets.chainId, wallets.creator, wallets.fundedBy ?? null, JSON.stringify(wallets.previousTokens ?? []), wallets.deployments !== null && wallets.deployments !== undefined ? `${wallets.deployments} contracts deployed` : null],
    );
  }
  const gh = result.modules.github?.data as { repo?: { fullName: string; url: string; stars: number; forks: number; watchers: number; openIssues: number; license: string | null; archived: boolean; createdAt: string; pushedAt: string }; activity?: unknown } | null | undefined;
  if (gh?.repo) {
    const [owner, name] = gh.repo.fullName.split("/");
    await q.query(
      `INSERT INTO repositories (owner, name, url, stars, forks, watchers, open_issues, license, archived, created_at_remote, pushed_at_remote, metrics)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (platform, owner, name) DO UPDATE SET stars=EXCLUDED.stars, forks=EXCLUDED.forks, watchers=EXCLUDED.watchers, open_issues=EXCLUDED.open_issues,
         license=EXCLUDED.license, archived=EXCLUDED.archived, pushed_at_remote=EXCLUDED.pushed_at_remote, metrics=EXCLUDED.metrics, updated_at=now()`,
      [owner, name, gh.repo.url, gh.repo.stars, gh.repo.forks, gh.repo.watchers, gh.repo.openIssues, gh.repo.license, gh.repo.archived, gh.repo.createdAt, gh.repo.pushedAt, JSON.stringify(gh.activity ?? {})],
    );
  }
  const x = result.modules.social_x?.data as { handle: string; createdAt: string | null; verified: boolean | null; metrics: { followers_count: number; following_count: number; tweet_count: number } | null; stats?: unknown } | null | undefined;
  if (x?.metrics) {
    await q.query(
      `INSERT INTO social_metrics (investigation_id, platform, handle, followers, following, posts_count, account_created_at, verified, metrics) VALUES ($1,'x',$2,$3,$4,$5,$6,$7,$8)`,
      [investigationId, x.handle, x.metrics.followers_count, x.metrics.following_count, x.metrics.tweet_count, x.createdAt, x.verified, JSON.stringify(x.stats ?? {})],
    );
  }
}
