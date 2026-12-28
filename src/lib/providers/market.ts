/**
 * Market data adapters: DEX Screener and GeckoTerminal (both keyless).
 * Docs: https://docs.dexscreener.com/api/reference
 *       https://apiguide.geckoterminal.com
 */
import { CHAINS } from "@/lib/chains/registry";
import type { HttpClient } from "@/lib/http/client";

// ---------------------------------------------------------------- DEX Screener

export interface DexPair {
  chainId: string;
  dexId: string;
  url?: string;
  pairAddress: string;
  labels?: string[];
  baseToken: { address: string; name: string; symbol: string };
  quoteToken: { address: string; name: string; symbol: string };
  priceUsd?: string;
  txns?: Record<string, { buys: number; sells: number }>;
  volume?: Record<string, number>;
  priceChange?: Record<string, number>;
  liquidity?: { usd?: number; base?: number; quote?: number };
  fdv?: number;
  marketCap?: number;
  pairCreatedAt?: number;
  info?: {
    imageUrl?: string;
    websites?: { label?: string; url: string }[];
    socials?: { type: string; url: string }[];
  };
}

const DEX = "https://api.dexscreener.com";

/** Map a DEX Screener chainId to our registry id. */
export function chainFromDexScreener(dexChainId: string): string | null {
  return CHAINS.find((c) => c.providerIds.dexscreener === dexChainId)?.id ?? null;
}

export async function dexTokenPairs(http: HttpClient, address: string): Promise<DexPair[]> {
  const r = await http.getJson<{ pairs: DexPair[] | null }>(`${DEX}/latest/dex/tokens/${encodeURIComponent(address)}`, {
    provider: "dexscreener",
  });
  return (r.pairs ?? []).filter((p) => chainFromDexScreener(p.chainId));
}

export async function dexSearch(http: HttpClient, query: string): Promise<DexPair[]> {
  const r = await http.getJson<{ pairs: DexPair[] | null }>(`${DEX}/latest/dex/search?q=${encodeURIComponent(query)}`, {
    provider: "dexscreener",
  });
  return (r.pairs ?? []).filter((p) => chainFromDexScreener(p.chainId));
}

/** Pairs where the given address is the base token (the token being traded). */
export function pairsForToken(pairs: DexPair[], address: string): DexPair[] {
  const a = address.toLowerCase();
  return pairs
    .filter((p) => p.baseToken.address.toLowerCase() === a)
    .sort((x, y) => (y.liquidity?.usd ?? 0) - (x.liquidity?.usd ?? 0));
}

export interface MarketSummary {
  chainId: string;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  liquidityUsd: number;
  volume24hUsd: number;
  buys24h: number;
  sells24h: number;
  pairCount: number;
  dexes: string[];
  oldestPairCreatedAt: string | null;
  topPairAddress: string | null;
  topPairUrl: string | null;
  poolShare: { pair: string; dex: string; liquidityUsd: number; sharePct: number }[];
  priceChange24hPct: number | null;
}

export function summarizePairs(pairs: DexPair[]): MarketSummary | null {
  if (!pairs.length) return null;
  const top = pairs[0];
  const liquidityUsd = pairs.reduce((s, p) => s + (p.liquidity?.usd ?? 0), 0);
  const created = pairs.map((p) => p.pairCreatedAt).filter((n): n is number => typeof n === "number");
  return {
    chainId: chainFromDexScreener(top.chainId) ?? top.chainId,
    priceUsd: top.priceUsd ? Number(top.priceUsd) : null,
    marketCapUsd: top.marketCap ?? null,
    fdvUsd: top.fdv ?? null,
    liquidityUsd,
    volume24hUsd: pairs.reduce((s, p) => s + (p.volume?.h24 ?? 0), 0),
    buys24h: pairs.reduce((s, p) => s + (p.txns?.h24?.buys ?? 0), 0),
    sells24h: pairs.reduce((s, p) => s + (p.txns?.h24?.sells ?? 0), 0),
    pairCount: pairs.length,
    dexes: [...new Set(pairs.map((p) => p.dexId))],
    oldestPairCreatedAt: created.length ? new Date(Math.min(...created)).toISOString() : null,
    topPairAddress: top.pairAddress,
    topPairUrl: top.url ?? null,
    poolShare: pairs.slice(0, 8).map((p) => ({
      pair: `${p.baseToken.symbol}/${p.quoteToken.symbol}`,
      dex: p.dexId,
      liquidityUsd: p.liquidity?.usd ?? 0,
      sharePct: liquidityUsd > 0 ? ((p.liquidity?.usd ?? 0) / liquidityUsd) * 100 : 0,
    })),
    priceChange24hPct: top.priceChange?.h24 ?? null,
  };
}

// ---------------------------------------------------------------- GeckoTerminal

const GT = "https://api.geckoterminal.com/api/v2";
const GT_HEADERS = { accept: "application/json;version=20230302" };

export interface GtTokenInfo {
  websites: string[];
  twitterHandle: string | null;
  telegramHandle: string | null;
  discordUrl: string | null;
  description: string | null;
  gtScore: number | null;
  holders: { count: number | null; top10Pct: number | null } | null;
}

export async function gtTokenInfo(http: HttpClient, network: string, address: string): Promise<GtTokenInfo | null> {
  type R = {
    data?: {
      attributes?: {
        websites?: string[];
        twitter_handle?: string | null;
        telegram_handle?: string | null;
        discord_url?: string | null;
        description?: string | null;
        gt_score?: number | null;
        holders?: { count?: number | null; distribution_percentage?: { top_10?: string | number | null } } | null;
      };
    };
  };
  const r = await http.getJson<R>(`${GT}/networks/${network}/tokens/${encodeURIComponent(address)}/info`, {
    provider: "geckoterminal",
    headers: GT_HEADERS,
    retries: 1,
  });
  const a = r.data?.attributes;
  if (!a) return null;
  const top10 = a.holders?.distribution_percentage?.top_10;
  return {
    websites: a.websites ?? [],
    twitterHandle: a.twitter_handle ?? null,
    telegramHandle: a.telegram_handle ?? null,
    discordUrl: a.discord_url ?? null,
    description: a.description ?? null,
    gtScore: a.gt_score ?? null,
    holders: a.holders
      ? { count: a.holders.count ?? null, top10Pct: top10 === null || top10 === undefined ? null : Number(top10) }
      : null,
  };
}

export interface OhlcvPoint {
  t: string;
  close: number;
  volumeUsd: number;
}

export async function gtDailyOhlcv(http: HttpClient, network: string, pool: string, days = 30): Promise<OhlcvPoint[]> {
  const r = await http.getJson<{ data?: { attributes?: { ohlcv_list?: number[][] } } }>(
    `${GT}/networks/${network}/pools/${encodeURIComponent(pool)}/ohlcv/day?limit=${days}&currency=usd`,
    { provider: "geckoterminal", headers: GT_HEADERS, retries: 1 },
  );
  return (r.data?.attributes?.ohlcv_list ?? [])
    .map(([ts, , , , close, volume]) => ({ t: new Date(ts * 1000).toISOString().slice(0, 10), close, volumeUsd: volume }))
    .sort((a, b) => a.t.localeCompare(b.t));
}
