/**
 * Developer wallet & launch analysis (EVM via Etherscan V2; other chains use
 * authorities discovered by the security module).
 *
 * Only publicly observable on-chain relationships are reported. Funding
 * sources and related deployments are described as observations; we never
 * assert that two wallets belong to the same person, and we never attempt to
 * identify private individuals.
 */
import { getChain } from "@/lib/chains/registry";
import { dexTokenPairs, type DexPair } from "@/lib/providers/market";
import { ExplorerUnavailableError, etherscanCreation, etherscanTxList } from "@/lib/providers/security";
import type { HttpClient } from "@/lib/http/client";

import { ResultBuilder, bands, errorMessage, fmtUsd, skipped, type ModuleContext } from "./base";
import { BURN_ADDRESSES, evmSecurity, tokenPairs } from "./onchain-data";

interface TokenTx {
  blockNumber: string;
  timeStamp: string;
  hash: string;
  from: string;
  to: string;
  value: string;
  tokenDecimal: string;
}

async function tokenTransfers(http: HttpClient, chainId: string, params: Record<string, string>): Promise<TokenTx[]> {
  const key = process.env.ETHERSCAN_API_KEY;
  const chain = getChain(chainId)!;
  if (!key) throw new ExplorerUnavailableError("ETHERSCAN_API_KEY is not configured.");
  if (!chain.providerIds.etherscanV2) throw new ExplorerUnavailableError(`${chain.name} is not supported by Etherscan V2.`);
  const qs = new URLSearchParams({ chainid: String(chain.providerIds.etherscanV2), module: "account", action: "tokentx", page: "1", offset: "300", sort: "asc", ...params, apikey: key });
  const r = await http.getJson<{ status: string; message: string; result: TokenTx[] | string }>(`https://api.etherscan.io/v2/api?${qs}`, { provider: "etherscan" });
  if (typeof r.result === "string") {
    if (/no transactions found/i.test(r.result) || /no transactions found/i.test(r.message)) return [];
    throw new ExplorerUnavailableError(r.result.slice(0, 200));
  }
  return r.result;
}

export async function walletsModule(ctx: ModuleContext) {
  const t = ctx.shared.token;
  if (!t) return skipped("developer_wallets", "No token contract was linked to the project.");
  const b = new ResultBuilder("developer_wallets");
  const chain = getChain(t.chainId)!;
  b.addLimitation("Wallet relationships are observations of public on-chain activity. They do not establish that wallets belong to the same person.");

  if (t.family !== "evm") {
    const authority = ctx.shared.creatorAddress;
    if (!authority) return skipped("developer_wallets", `Deployer history is not available for ${chain.name}; no active authority wallet was found.`);
    const ev = b.addEvidence({ key: "authority", kind: "onchain", title: "Active token authority", sourceName: chain.name, sourceUrl: chain.explorer.address(authority), data: { authority } });
    b.addFinding({ category: "developer_transparency", title: "A developer-controlled authority remains active", severity: "info", status: "verified", confidence: 0.9, explanation: `${authority} holds a privileged authority over the token. Wallet history analysis is not yet available on ${chain.name}.`, evidenceKeys: [ev] });
    return b.build("partial", "Authority identified; history not analysed on this chain.", { creator: authority, chainId: t.chainId });
  }

  await ctx.log("Investigating deployer wallet");
  const sec = await evmSecurity(ctx, t).catch(() => null);
  let creator = sec?.creatorAddress?.toLowerCase() ?? null;
  let creation: Awaited<ReturnType<typeof etherscanCreation>> = null;
  let explorerOk = true;
  try {
    creation = await etherscanCreation(ctx.http, t.chainId, t.address);
    creator = creation?.creator.toLowerCase() ?? creator;
  } catch (e) {
    explorerOk = false;
    b.addLimitation(e instanceof ExplorerUnavailableError ? `Deployer history skipped: ${e.message}` : `Explorer lookup failed: ${errorMessage(e)}`);
  }
  if (!creator) return b.build("partial", "Deployer wallet could not be identified.", null);
  ctx.shared.creatorAddress = creator;

  const evCreator = b.addEvidence({ key: "creator", kind: "onchain", title: `Deployer ${creator}`, sourceName: creation ? "Etherscan V2" : "GoPlus", sourceUrl: chain.explorer.address(creator), data: { creator, creationTx: creation?.txHash, createdAt: creation?.timestamp, creatorPercent: sec?.creatorPercent } });
  if (creation?.timestamp) ctx.shared.tokenCreatedAt ??= creation.timestamp;

  // ---- deployer's current holdings
  if (sec?.creatorPercent !== null && sec?.creatorPercent !== undefined) {
    const p = sec.creatorPercent;
    b.addComponent({ id: "developer.creator_holdings", category: "developer_transparency", label: "Deployer holdings", score: bands(p, [[1, 95], [5, 85], [15, 60], [30, 35]], 10), confidence: 0.75, evidenceKeys: [evCreator], explanation: `deployer wallet holds ${p.toFixed(2)}% of supply` });
    if (p > 15) b.addFinding({ category: "developer_transparency", title: `Deployer wallet holds ${p.toFixed(1)}% of supply`, severity: p > 30 ? "high" : "medium", status: "verified", confidence: 0.8, explanation: "A large undisclosed developer allocation can be sold into the market at any time.", evidenceKeys: [evCreator] });
  }

  let history: { deployments: { address: string; at: string }[]; fundedBy: string | null; txCount: number; firstSeen: string | null } | null = null;
  let previousTokens: { address: string; symbol: string; liquidityUsd: number; createdAt: string | null; url?: string }[] = [];
  let launch: { firstTradeBlock: number | null; earlyBuyers: number; earlyBuyerPct: number | null; sameBlockBuyers: number } | null = null;
  let creatorSells: { toPoolsPct: number; txs: number } | null = null;

  if (explorerOk) {
    try {
      const txs = await etherscanTxList(ctx.http, t.chainId, creator, 300);
      const deployments = txs.filter((x) => (!x.to || x.to === "") && x.contractAddress).map((x) => ({ address: x.contractAddress.toLowerCase(), at: new Date(Number(x.timeStamp) * 1000).toISOString() }));
      const funding = txs.find((x) => x.to?.toLowerCase() === creator && BigInt(x.value || "0") > BigInt(0));
      history = { deployments, fundedBy: funding?.from ?? null, txCount: txs.length, firstSeen: txs[0] ? new Date(Number(txs[0].timeStamp) * 1000).toISOString() : null };
      const evHist = b.addEvidence({ key: "history", kind: "onchain", title: `Deployer history (${txs.length} transactions sampled)`, sourceName: "Etherscan V2", sourceUrl: chain.explorer.address(creator), data: { deployments: deployments.slice(0, 30), fundedBy: history.fundedBy, firstSeen: history.firstSeen } });

      // Which other deployed contracts are traded tokens? (DEX Screener accepts up to 30 addresses.)
      const others = deployments.map((d) => d.address).filter((a) => a !== t.address.toLowerCase()).slice(0, 30);
      if (others.length) {
        await ctx.log(`Checking ${others.length} other contracts from the same deployer`);
        const pairs: DexPair[] = await dexTokenPairs(ctx.http, others.join(",")).catch(() => []);
        const byToken = new Map<string, DexPair[]>();
        for (const p of pairs) {
          const k = p.baseToken.address.toLowerCase();
          if (others.includes(k)) byToken.set(k, [...(byToken.get(k) ?? []), p]);
        }
        previousTokens = [...byToken.entries()].map(([address, ps]) => ({
          address,
          symbol: ps[0].baseToken.symbol,
          liquidityUsd: ps.reduce((s, p) => s + (p.liquidity?.usd ?? 0), 0),
          createdAt: ps[0].pairCreatedAt ? new Date(ps[0].pairCreatedAt).toISOString() : null,
          url: ps[0].url,
        }));
        const dead = previousTokens.filter((p) => p.liquidityUsd < 1000);
        const evPrev = b.addEvidence({ key: "previous-tokens", kind: "onchain", title: `${previousTokens.length} other traded tokens from this deployer`, sourceName: "Etherscan V2 + DEX Screener", sourceUrl: chain.explorer.address(creator), data: previousTokens });
        b.addComponent({ id: "developer.deployer_history", category: "developer_transparency", label: "Deployer track record", score: previousTokens.length === 0 ? 75 : dead.length >= 3 ? 10 : dead.length / previousTokens.length > 0.5 ? 30 : 70, confidence: 0.6, evidenceKeys: [evPrev, evHist], explanation: `${deployments.length} contracts deployed; ${previousTokens.length} other traded tokens, ${dead.length} now with <$1K liquidity` });
        if (dead.length >= 3) {
          b.addFinding({ category: "developer_transparency", title: `Deployer launched ${previousTokens.length} other tokens; ${dead.length} now have almost no liquidity`, severity: "high", status: "verified", confidence: 0.7, explanation: `Tokens: ${dead.slice(0, 5).map((d) => `$${d.symbol}`).join(", ")}. A pattern of abandoned launches from the same deployer is a common rug-pull signature, though deployers can also be launchpads or factories.`, recommendation: "Check whether the deployer is a known launchpad before drawing conclusions.", evidenceKeys: [evPrev] });
        }
      }
      if (history.fundedBy) {
        b.addFinding({ category: "developer_transparency", title: "Deployer funding source identified", severity: "info", status: "verified", confidence: 0.8, explanation: `First incoming native-token transfer came from ${history.fundedBy}. This is an observation, not evidence of common ownership.`, evidenceKeys: [evHist] });
      }
    } catch (e) {
      b.addLimitation(`Deployer transaction history unavailable: ${errorMessage(e)}`);
    }

    // ---- launch analysis: first buyers out of DEX pools
    try {
      await ctx.log("Analysing launch and early buyers");
      const pairs = await tokenPairs(ctx, t);
      const pools = new Set(pairs.map((p) => p.pairAddress.toLowerCase()));
      const transfers = await tokenTransfers(ctx.http, t.chainId, { contractaddress: t.address });
      const buys = transfers.filter((x) => pools.has(x.from.toLowerCase()) && !pools.has(x.to.toLowerCase()));
      if (buys.length) {
        const firstBlock = Number(buys[0].blockNumber);
        const early = buys.filter((x) => Number(x.blockNumber) <= firstBlock + 2);
        const decimals = Number(buys[0].tokenDecimal || 18);
        const supply = sec?.totalSupply ? Number(sec.totalSupply) : null;
        const earlyAmount = early.reduce((s, x) => s + Number(x.value) / 10 ** decimals, 0);
        const sameBlock = new Set(buys.filter((x) => Number(x.blockNumber) === firstBlock).map((x) => x.to.toLowerCase())).size;
        launch = { firstTradeBlock: firstBlock, earlyBuyers: new Set(early.map((x) => x.to.toLowerCase())).size, earlyBuyerPct: supply ? (earlyAmount / supply) * 100 : null, sameBlockBuyers: sameBlock };
        const evLaunch = b.addEvidence({ key: "launch", kind: "onchain", title: "First DEX buys after launch", sourceName: "Etherscan V2", sourceUrl: chain.explorer.token(t.address), data: { ...launch, firstBuys: early.slice(0, 20).map((x) => ({ to: x.to, block: x.blockNumber, hash: x.hash })) } });
        if (launch.earlyBuyerPct !== null && launch.earlyBuyerPct > 20) {
          b.addFinding({ category: "liquidity_holders", title: `Buyers in the first 3 blocks took ${launch.earlyBuyerPct.toFixed(1)}% of supply`, severity: launch.earlyBuyerPct > 40 ? "high" : "medium", status: "heuristic", confidence: 0.55, explanation: `${launch.earlyBuyers} wallets bought within blocks ${firstBlock}–${firstBlock + 2}${sameBlock > 3 ? `, ${sameBlock} of them in the very first block` : ""}. Concentrated first-block buying is consistent with sniping or bundled launches; it does not prove they are insiders.`, evidenceKeys: [evLaunch] });
        }
      } else if (transfers.length) {
        b.addLimitation("No early DEX buys were found in the first 300 token transfers.");
      }

      // ---- deployer sells into pools
      const mine = await tokenTransfers(ctx.http, t.chainId, { contractaddress: t.address, address: creator });
      const toPools = mine.filter((x) => x.from.toLowerCase() === creator && pools.has(x.to.toLowerCase()));
      if (mine.length && sec?.totalSupply) {
        const dec = Number(mine[0].tokenDecimal || 18);
        const pct = (toPools.reduce((s, x) => s + Number(x.value) / 10 ** dec, 0) / Number(sec.totalSupply)) * 100;
        creatorSells = { toPoolsPct: pct, txs: toPools.length };
        if (pct > 5) {
          const ev = b.addEvidence({ key: "creator-sells", kind: "onchain", title: "Deployer transfers into DEX pools", sourceName: "Etherscan V2", sourceUrl: chain.explorer.address(creator), data: { pct, txs: toPools.slice(0, 20).map((x) => x.hash) } });
          b.addFinding({ category: "developer_transparency", title: `Deployer sold or added ${pct.toFixed(1)}% of supply into pools`, severity: pct > 20 ? "high" : "medium", status: "verified", confidence: 0.6, explanation: `${toPools.length} transfers from the deployer to DEX pool addresses. Transfers to a pool are usually sells, but initial liquidity provision looks the same.`, evidenceKeys: [ev] });
        }
      }
    } catch (e) {
      b.addLimitation(e instanceof ExplorerUnavailableError ? `Launch analysis skipped: ${e.message}` : `Launch analysis failed: ${errorMessage(e)}`);
    }
  }

  const ownerRenounced = ctx.shared.ownerAddress ? BURN_ADDRESSES.has(ctx.shared.ownerAddress) : null;
  return b.build(explorerOk ? "completed" : "partial", history ? `Deployer ${creator.slice(0, 10)}…: ${history.deployments.length} contracts deployed, ${previousTokens.length} other traded tokens.` : `Deployer ${creator.slice(0, 10)}… identified; transaction history unavailable.`, {
    chainId: t.chainId,
    creator,
    creatorUrl: chain.explorer.address(creator),
    creationTx: creation?.txHash ?? null,
    createdAt: creation?.timestamp ?? null,
    creatorPercent: sec?.creatorPercent ?? null,
    owner: ctx.shared.ownerAddress ?? null,
    ownerRenounced,
    fundedBy: history?.fundedBy ?? null,
    firstSeen: history?.firstSeen ?? null,
    deployments: history?.deployments.length ?? null,
    previousTokens: previousTokens.map((p) => ({ ...p, liquidity: fmtUsd(p.liquidityUsd) })),
    launch,
    creatorSells,
  });
}
