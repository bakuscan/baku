/**
 * Token, market, liquidity and holder analysis.
 * Holder concentration excludes addresses reliably identified as liquidity
 * pools, burn addresses or locked/protocol contracts; each exclusion is
 * labelled so users can see what was removed and why.
 */
import { SolanaAdapter } from "@/lib/chains/adapters";
import { getChain } from "@/lib/chains/registry";
import { gtDailyOhlcv, gtTokenInfo, summarizePairs, type OhlcvPoint } from "@/lib/providers/market";

import { ResultBuilder, bands, daysSince, errorMessage, fmtUsd, skipped, type ModuleContext } from "./base";
import { BURN_ADDRESSES, SOLANA_POOL_AUTHORITIES, evmSecurity, tokenMetadata, tokenPairs } from "./onchain-data";

export interface HolderRow {
  address: string;
  percent: number;
  label: "liquidity pool" | "burn" | "locked" | "contract" | "exchange" | "wallet" | "unknown";
  note?: string;
  excluded: boolean;
}

export interface HolderAnalysis {
  source: string;
  holderCount: number | null;
  rows: HolderRow[];
  top10Pct: number | null;
  top20Pct: number | null;
  top50Pct: number | null;
  excludedPct: number;
  coverage: "top10" | "top20" | "top50";
}

export function summarizeHolders(rows: HolderRow[], source: string, holderCount: number | null): HolderAnalysis {
  const sorted = [...rows].sort((a, b) => b.percent - a.percent);
  const coverage = sorted.length >= 50 ? "top50" : sorted.length >= 20 ? "top20" : "top10";
  const sum = (n: number) => sorted.filter((r) => !r.excluded).slice(0, n).reduce((s, r) => s + r.percent, 0);
  return {
    source,
    holderCount,
    rows: sorted,
    top10Pct: sorted.length ? sum(10) : null,
    top20Pct: sorted.length >= 20 ? sum(20) : null,
    top50Pct: sorted.length >= 50 ? sum(50) : null,
    excludedPct: sorted.filter((r) => r.excluded).reduce((s, r) => s + r.percent, 0),
    coverage,
  };
}

export async function tokenModule(ctx: ModuleContext) {
  const t = ctx.shared.token;
  if (!t) return skipped("token", "No token contract was linked to the project.");
  const b = new ResultBuilder("token");
  const chain = getChain(t.chainId)!;
  await ctx.log(`Fetching token information on ${chain.name}`);

  // ------------------------------------------------ metadata
  const meta = await tokenMetadata(ctx, t).catch((e) => {
    b.addLimitation(`On-chain metadata unavailable: ${errorMessage(e)}`);
    return null;
  });
  const evMeta = meta ? b.addEvidence({ key: "metadata", kind: "onchain", title: "On-chain token metadata", sourceName: meta.source, sourceUrl: chain.explorer.token(t.address), data: meta }) : null;

  // ------------------------------------------------ market & liquidity
  const pairs = await tokenPairs(ctx, t).catch((e) => {
    b.addLimitation(`DEX market data unavailable: ${errorMessage(e)}`);
    return [];
  });
  const market = summarizePairs(pairs.filter((p) => p.chainId === chain.providerIds.dexscreener));
  ctx.shared.dexIds = [...new Set(pairs.map((p) => p.dexId))];
  if (market?.oldestPairCreatedAt) ctx.shared.tokenCreatedAt = market.oldestPairCreatedAt;
  const name = meta?.name ?? t.name ?? pairs[0]?.baseToken.name ?? null;
  const symbol = meta?.symbol ?? t.symbol ?? pairs[0]?.baseToken.symbol ?? null;
  ctx.shared.token = { ...t, name, symbol };

  let history: OhlcvPoint[] = [];
  if (market?.topPairAddress && chain.providerIds.geckoterminal) {
    history = await gtDailyOhlcv(ctx.http, chain.providerIds.geckoterminal, market.topPairAddress, 30).catch(() => {
      b.addLimitation("Price history unavailable from GeckoTerminal.");
      return [];
    });
  }

  if (!market) {
    const ev = b.addEvidence({ key: "no-market", kind: "api", title: "No DEX trading pairs found", sourceName: "DEX Screener", sourceUrl: `https://dexscreener.com/search?q=${t.address}` });
    b.addFinding({ category: "liquidity_holders", title: "No DEX liquidity found", severity: "medium", status: "verified", confidence: 0.7, explanation: "The token has no trading pairs on DEX aggregators. It may be untradeable, delisted, or trade only on centralized exchanges.", evidenceKeys: [ev] });
  } else {
    const evMarket = b.addEvidence({ key: "market", kind: "api", title: `${market.pairCount} trading pairs on ${market.dexes.join(", ")}`, sourceName: "DEX Screener", sourceUrl: market.topPairUrl ?? undefined, data: market });
    b.addComponent({ id: "liquidity.depth", category: "liquidity_holders", label: "Liquidity depth", score: bands(market.liquidityUsd, [[10_000, 10], [50_000, 35], [250_000, 60], [1_000_000, 80]], 95), weight: 1.5, confidence: 0.85, evidenceKeys: [evMarket], explanation: `${fmtUsd(market.liquidityUsd)} total liquidity across ${market.pairCount} pairs` });
    const cap = market.marketCapUsd ?? market.fdvUsd;
    if (cap && cap > 0) {
      const ratio = (market.liquidityUsd / cap) * 100;
      const evRatio = b.addEvidence({ key: "liq-ratio", kind: "derived", title: "Liquidity to market cap", sourceName: "Baku (derived from DEX Screener)", data: { liquidityUsd: market.liquidityUsd, capUsd: cap, ratioPct: ratio } });
      b.addComponent({ id: "liquidity.cap_ratio", category: "liquidity_holders", label: "Liquidity vs market cap", score: ratio >= 10 ? 90 : ratio >= 5 ? 70 : ratio >= 2 ? 50 : ratio >= 0.5 ? 30 : 15, confidence: 0.7, evidenceKeys: [evRatio], explanation: `liquidity is ${ratio.toFixed(2)}% of ${market.marketCapUsd ? "market cap" : "FDV"} (${fmtUsd(cap)})` });
      if (ratio < 1 && cap > 1_000_000) b.addFinding({ category: "liquidity_holders", title: "Thin liquidity relative to valuation", severity: "medium", status: "verified", confidence: 0.75, explanation: `${fmtUsd(cap)} valuation backed by ${fmtUsd(market.liquidityUsd)} of liquidity (${ratio.toFixed(2)}%). Large sells would move the price sharply.`, evidenceKeys: [evRatio] });
    }
    if (market.poolShare[0]?.sharePct > 95 && market.pairCount > 1) b.addLimitation("Nearly all liquidity sits in one pool.");
    const age = daysSince(market.oldestPairCreatedAt);
    if (age !== null && age < 7) b.addFinding({ category: "liquidity_holders", title: `Token began trading ${age < 1 ? "less than a day" : `${Math.round(age)} days`} ago`, severity: "medium", status: "verified", confidence: 0.85, explanation: "Very new tokens have little track record; most rug pulls happen in the first days.", evidenceKeys: [evMarket] });
    if (market.buys24h + market.sells24h > 50 && market.sells24h > market.buys24h * 3) b.addFinding({ category: "liquidity_holders", title: "Sells heavily outnumber buys (24h)", severity: "low", status: "verified", confidence: 0.6, explanation: `${market.sells24h} sells vs ${market.buys24h} buys in 24 hours.`, evidenceKeys: [evMarket] });
  }

  // ------------------------------------------------ holders
  await ctx.log("Analysing holder distribution");
  const pairAddresses = new Set(pairs.map((p) => p.pairAddress.toLowerCase()));
  let holders: HolderAnalysis | null = null;
  let lpLockedPct: number | null = null;
  try {
    if (t.family === "evm") {
      const sec = await evmSecurity(ctx, t);
      if (sec) {
        const rows: HolderRow[] = sec.holders.map((h) => {
          const a = h.address.toLowerCase();
          const tag = h.tag?.toLowerCase() ?? "";
          const label: HolderRow["label"] = BURN_ADDRESSES.has(a)
            ? "burn"
            : pairAddresses.has(a) || /uniswap|pancake|sushi|pair|pool|lp/.test(tag)
              ? "liquidity pool"
              : h.isLocked
                ? "locked"
                : /binance|coinbase|okx|kraken|bybit|kucoin|gate|mexc|exchange|hot wallet/.test(tag)
                  ? "exchange"
                  : h.isContract
                    ? "contract"
                    : "wallet";
          return { address: h.address, percent: h.percent, label, note: h.tag ?? undefined, excluded: ["burn", "liquidity pool", "locked", "exchange"].includes(label) };
        });
        holders = summarizeHolders(rows, "GoPlus", sec.holderCount);
        const lp = sec.lpHolders;
        if (lp.length) lpLockedPct = lp.filter((h) => h.isLocked || BURN_ADDRESSES.has(h.address.toLowerCase())).reduce((s, h) => s + h.percent, 0);
        ctx.shared.creatorPercent = sec.creatorPercent;
        ctx.shared.creatorAddress = sec.creatorAddress;
        ctx.shared.ownerAddress = sec.ownerAddress;
      }
    } else if (t.family === "solana") {
      const sol = new SolanaAdapter(chain, ctx.http);
      const [largest, supplyMeta] = await Promise.all([sol.largestHolders(t.address), tokenMetadata(ctx, t)]);
      const supply = supplyMeta?.totalSupply && supplyMeta.decimals !== null ? Number(supplyMeta.totalSupply) / 10 ** supplyMeta.decimals : null;
      if (supply && supply > 0) {
        const rows: HolderRow[] = largest.map((h) => {
          const owner = h.owner ?? h.account;
          const pool = SOLANA_POOL_AUTHORITIES[owner] ?? (pairAddresses.has(owner.toLowerCase()) || pairAddresses.has(h.account.toLowerCase()) ? "DEX pool" : null);
          const label: HolderRow["label"] = BURN_ADDRESSES.has(owner) ? "burn" : pool ? "liquidity pool" : h.owner ? "wallet" : "unknown";
          return { address: owner, percent: (h.amount / supply) * 100, label, note: pool ?? undefined, excluded: label === "burn" || label === "liquidity pool" };
        });
        holders = summarizeHolders(rows, "Solana RPC (getTokenLargestAccounts)", ctx.shared.holderCount ?? null);
        b.addLimitation("Solana holder data covers the 20 largest token accounts. Pool custody is only excluded for recognised AMM authorities and DEX pair accounts; other program-owned accounts may be counted as wallets.");
      }
    }
  } catch (e) {
    b.addLimitation(`Holder analysis failed: ${errorMessage(e)}`);
  }
  // Fallback: aggregated holder stats from GeckoTerminal.
  if (!holders && chain.providerIds.geckoterminal) {
    const gt = await gtTokenInfo(ctx.http, chain.providerIds.geckoterminal, t.address).catch(() => null);
    if (gt?.holders?.top10Pct !== null && gt?.holders) {
      holders = { source: "GeckoTerminal (aggregate)", holderCount: gt.holders.count, rows: [], top10Pct: gt.holders.top10Pct, top20Pct: null, top50Pct: null, excludedPct: 0, coverage: "top10" };
      b.addLimitation("Holder concentration comes from GeckoTerminal's aggregate figure; pools and burn addresses could not be excluded individually.");
    }
  }
  if (holders?.holderCount) ctx.shared.holderCount = holders.holderCount;
  ctx.shared.lpLockedPct = lpLockedPct;

  if (holders) {
    const evHolders = b.addEvidence({ key: "holders", kind: "onchain", title: `Top holders (${holders.source})`, sourceName: holders.source, sourceUrl: chain.explorer.token(t.address), data: { holderCount: holders.holderCount, top10Pct: holders.top10Pct, rows: holders.rows.slice(0, 20) } });
    if (holders.top10Pct !== null) {
      const p = holders.top10Pct;
      b.addComponent({ id: "holders.top10", category: "liquidity_holders", label: "Top-10 holder concentration", score: bands(p, [[20, 95], [35, 75], [50, 50], [70, 25]], 10), weight: 1.5, confidence: holders.rows.length ? 0.75 : 0.5, evidenceKeys: [evHolders], explanation: `top 10 ordinary holders own ${p.toFixed(1)}% (excluding ${holders.excludedPct.toFixed(1)}% in pools/burn/locked/exchanges)` });
      if (p > 50) b.addFinding({ category: "liquidity_holders", title: `Top 10 holders control ${p.toFixed(0)}% of supply`, severity: p > 70 ? "high" : "medium", status: holders.rows.length ? "verified" : "heuristic", confidence: 0.75, explanation: "High concentration lets a few wallets move the price or exit liquidity. Some large holders may be unlabelled vesting, treasury or exchange wallets.", evidenceKeys: [evHolders] });
      const whale = holders.rows.find((r) => !r.excluded && r.percent > 10);
      if (whale) {
        const isContract = whale.label === "contract";
        b.addFinding({
          category: "liquidity_holders",
          title: isContract ? `A contract holds ${whale.percent.toFixed(1)}% of supply` : `Single wallet holds ${whale.percent.toFixed(1)}% of supply`,
          severity: isContract ? "medium" : whale.percent > 20 ? "high" : "medium",
          status: isContract ? "heuristic" : "verified",
          confidence: isContract ? 0.5 : 0.75,
          explanation: isContract
            ? `${whale.address}${whale.note ? ` (${whale.note})` : ""} is a smart contract. It may be a treasury, vesting, staking or governance contract, which is common for established projects; its control should be checked manually.`
            : `${whale.address}${whale.note ? ` (${whale.note})` : ""}. Some large wallets are undisclosed team, treasury or exchange wallets.`,
          evidenceKeys: [evHolders],
        });
      }
    }
    if (holders.holderCount !== null) {
      b.addComponent({ id: "holders.count", category: "liquidity_holders", label: "Holder count", score: bands(holders.holderCount, [[100, 15], [500, 35], [2000, 55], [10_000, 75]], 90), weight: 0.75, confidence: 0.7, evidenceKeys: [b.addEvidence({ key: "holder-count", kind: "onchain", title: `${holders.holderCount.toLocaleString("en-US")} holders`, sourceName: holders.source, data: { holderCount: holders.holderCount } })], explanation: `${holders.holderCount.toLocaleString("en-US")} holders` });
    }
  } else {
    b.addLimitation(`Holder distribution is not available for ${chain.name} with the configured providers.`);
  }

  if (lpLockedPct !== null) {
    const evLp = b.addEvidence({ key: "lp-lock", kind: "onchain", title: "LP token lock/burn status", sourceName: "GoPlus", data: { lockedOrBurnedPct: lpLockedPct } });
    b.addComponent({ id: "liquidity.lock", category: "liquidity_holders", label: "Liquidity locked or burned", score: lpLockedPct >= 90 ? 90 : lpLockedPct >= 50 ? 65 : lpLockedPct >= 10 ? 35 : 15, confidence: 0.65, evidenceKeys: [evLp], explanation: `${lpLockedPct.toFixed(1)}% of LP tokens locked or burned (locks can expire; this is not a safety guarantee)` });
    if (lpLockedPct < 10 && market && market.liquidityUsd > 1000) b.addFinding({ category: "liquidity_holders", title: "Liquidity is not locked", severity: "medium", status: "verified", confidence: 0.65, explanation: "LP tokens are held in ordinary wallets, so liquidity can be withdrawn at any time.", evidenceKeys: [evLp] });
  } else if (t.family === "evm") {
    b.addLimitation("LP lock status could not be determined.");
  }

  return b.build("completed", `${symbol ? `$${symbol}` : "Token"} on ${chain.name}: ${market ? `${fmtUsd(market.liquidityUsd)} liquidity, ${fmtUsd(market.volume24hUsd)} 24h volume` : "no DEX market"}${holders?.top10Pct != null ? `, top-10 ${holders.top10Pct.toFixed(1)}%` : ""}.`, {
    chainId: t.chainId,
    chainName: chain.name,
    address: t.address,
    explorerUrl: chain.explorer.token(t.address),
    name,
    symbol,
    decimals: meta?.decimals ?? null,
    totalSupply: meta?.totalSupply ?? null,
    market,
    history,
    holders,
    lpLockedPct,
    otherChains: ctx.shared.tokenAltChains ?? [],
    metadataSource: meta?.source ?? null,
    hasMetadataEvidence: Boolean(evMeta),
  });
}

