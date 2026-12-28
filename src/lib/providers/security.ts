/**
 * Token security providers. All results are automated heuristics unless two
 * independent sources agree; none of this is a formal audit.
 * Docs: https://docs.gopluslabs.io  ·  https://docs.honeypot.is  ·  https://docs.etherscan.io
 */
import { getChain } from "@/lib/chains/registry";
import type { HttpClient } from "@/lib/http/client";

const GOPLUS = "https://api.gopluslabs.io/api/v1";

export interface HolderEntry {
  address: string;
  percent: number;
  tag?: string | null;
  isContract?: boolean | null;
  isLocked?: boolean | null;
}

/** Normalised GoPlus EVM token security. `null` fields = not reported. */
export interface EvmSecurity {
  openSource: boolean | null;
  proxy: boolean | null;
  mintable: boolean | null;
  ownerAddress: string | null;
  canTakeBackOwnership: boolean | null;
  ownerChangeBalance: boolean | null;
  hiddenOwner: boolean | null;
  selfDestruct: boolean | null;
  externalCall: boolean | null;
  buyTax: number | null;
  sellTax: number | null;
  cannotBuy: boolean | null;
  cannotSellAll: boolean | null;
  slippageModifiable: boolean | null;
  honeypot: boolean | null;
  transferPausable: boolean | null;
  blacklist: boolean | null;
  whitelist: boolean | null;
  antiWhale: boolean | null;
  antiWhaleModifiable: boolean | null;
  tradingCooldown: boolean | null;
  personalSlippageModifiable: boolean | null;
  holderCount: number | null;
  totalSupply: string | null;
  holders: HolderEntry[];
  lpHolders: HolderEntry[];
  lpHolderCount: number | null;
  creatorAddress: string | null;
  creatorPercent: number | null;
  ownerPercent: number | null;
  tokenName: string | null;
  tokenSymbol: string | null;
  trustList: boolean | null;
  airdropScam: boolean | null;
  fakeToken: boolean | null;
  note: string | null;
}

const flag = (v: unknown): boolean | null => (v === "1" || v === 1 ? true : v === "0" || v === 0 ? false : null);
const num = (v: unknown): number | null => {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

function holderList(v: unknown): HolderEntry[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((h: Record<string, unknown>) => ({
      address: String(h.address ?? h.account ?? ""),
      // GoPlus reports percent as a fraction (0.12 = 12%).
      percent: (num(h.percent) ?? 0) * 100,
      tag: str(h.tag),
      isContract: flag(h.is_contract),
      isLocked: flag(h.is_locked),
    }))
    .filter((h) => h.address);
}

export async function goplusEvm(http: HttpClient, chainId: string, address: string): Promise<EvmSecurity | null> {
  const chain = getChain(chainId);
  if (!chain?.providerIds.goplus || chain.family !== "evm") return null;
  const r = await http.getJson<{ code: number; message?: string; result?: Record<string, Record<string, unknown>> }>(
    `${GOPLUS}/token_security/${chain.providerIds.goplus}?contract_addresses=${address.toLowerCase()}`,
    { provider: "goplus" },
  );
  const d = r.result?.[address.toLowerCase()];
  if (!d || Object.keys(d).length === 0) return null;
  return {
    openSource: flag(d.is_open_source),
    proxy: flag(d.is_proxy),
    mintable: flag(d.is_mintable),
    ownerAddress: str(d.owner_address),
    canTakeBackOwnership: flag(d.can_take_back_ownership),
    ownerChangeBalance: flag(d.owner_change_balance),
    hiddenOwner: flag(d.hidden_owner),
    selfDestruct: flag(d.selfdestruct),
    externalCall: flag(d.external_call),
    buyTax: num(d.buy_tax) === null ? null : num(d.buy_tax)! * 100,
    sellTax: num(d.sell_tax) === null ? null : num(d.sell_tax)! * 100,
    cannotBuy: flag(d.cannot_buy),
    cannotSellAll: flag(d.cannot_sell_all),
    slippageModifiable: flag(d.slippage_modifiable),
    honeypot: flag(d.is_honeypot),
    transferPausable: flag(d.transfer_pausable),
    blacklist: flag(d.is_blacklisted),
    whitelist: flag(d.is_whitelisted),
    antiWhale: flag(d.is_anti_whale),
    antiWhaleModifiable: flag(d.anti_whale_modifiable),
    tradingCooldown: flag(d.trading_cooldown),
    personalSlippageModifiable: flag(d.personal_slippage_modifiable),
    holderCount: num(d.holder_count),
    totalSupply: str(d.total_supply),
    holders: holderList(d.holders),
    lpHolders: holderList(d.lp_holders),
    lpHolderCount: num(d.lp_holder_count),
    creatorAddress: str(d.creator_address),
    creatorPercent: num(d.creator_percent) === null ? null : num(d.creator_percent)! * 100,
    ownerPercent: num(d.owner_percent) === null ? null : num(d.owner_percent)! * 100,
    tokenName: str(d.token_name),
    tokenSymbol: str(d.token_symbol),
    trustList: flag(d.trust_list),
    airdropScam: flag(d.is_airdrop_scam),
    fakeToken: d.fake_token && typeof d.fake_token === "object" ? flag((d.fake_token as Record<string, unknown>).value) : null,
    note: str(d.note),
  };
}

/** GoPlus Solana token security, kept as normalised flags plus raw payload. */
export interface NonEvmSecurity {
  flags: Record<string, boolean | null>;
  holders: HolderEntry[];
  raw: Record<string, unknown>;
}

function statusFlag(v: unknown): boolean | null {
  if (v && typeof v === "object" && "status" in v) return flag((v as { status: unknown }).status);
  return flag(v);
}

export async function goplusNonEvm(http: HttpClient, family: "solana", address: string): Promise<NonEvmSecurity | null> {
  const r = await http.getJson<{ code: number; result?: Record<string, Record<string, unknown>> }>(
    `${GOPLUS}/${family}/token_security?contract_addresses=${encodeURIComponent(address)}`,
    { provider: "goplus" },
  );
  const d = r.result?.[address] ?? r.result?.[address.toLowerCase()] ?? Object.values(r.result ?? {})[0];
  if (!d) return null;
  const keys = ["mintable", "freezable", "closable", "balance_mutable_authority", "transfer_fee_upgradable", "transfer_hook", "metadata_mutable", "non_transferable", "default_account_state_upgradable"];
  const flags: Record<string, boolean | null> = {};
  for (const k of keys) flags[k] = statusFlag(d[k]);
  return { flags, holders: holderList(d.holders), raw: d };
}

// ---------------------------------------------------------------- Honeypot.is

export const HONEYPOT_CHAINS = new Set(["ethereum", "bsc", "base"]);

export interface HoneypotResult {
  simulationSuccess: boolean;
  isHoneypot: boolean | null;
  honeypotReason: string | null;
  buyTax: number | null;
  sellTax: number | null;
  transferTax: number | null;
  riskLevel: number | null;
  risk: string | null;
  flags: string[];
  holderAnalysis: { holders: number; successful: number; failed: number; siphoned: number } | null;
}

export async function honeypotCheck(http: HttpClient, chainId: string, address: string): Promise<HoneypotResult | null> {
  const chain = getChain(chainId);
  if (!chain?.evmChainId || !HONEYPOT_CHAINS.has(chainId)) return null;
  type R = {
    simulationSuccess?: boolean;
    honeypotResult?: { isHoneypot?: boolean; honeypotReason?: string };
    simulationResult?: { buyTax?: number; sellTax?: number; transferTax?: number };
    summary?: { risk?: string; riskLevel?: number; flags?: ({ flag?: string } | string)[] };
    holderAnalysis?: { holders?: string | number; successful?: string | number; failed?: string | number; siphoned?: string | number };
  };
  const r = await http.getJson<R>(
    `https://api.honeypot.is/v2/IsHoneypot?address=${address}&chainID=${chain.evmChainId}`,
    { provider: "honeypot", retries: 1 },
  );
  return {
    simulationSuccess: Boolean(r.simulationSuccess),
    isHoneypot: typeof r.honeypotResult?.isHoneypot === "boolean" ? r.honeypotResult.isHoneypot : null,
    honeypotReason: r.honeypotResult?.honeypotReason ?? null,
    buyTax: r.simulationResult?.buyTax ?? null,
    sellTax: r.simulationResult?.sellTax ?? null,
    transferTax: r.simulationResult?.transferTax ?? null,
    riskLevel: r.summary?.riskLevel ?? null,
    risk: r.summary?.risk ?? null,
    flags: (r.summary?.flags ?? []).map((f) => (typeof f === "string" ? f : (f.flag ?? ""))).filter(Boolean),
    holderAnalysis: r.holderAnalysis
      ? {
          holders: Number(r.holderAnalysis.holders ?? 0),
          successful: Number(r.holderAnalysis.successful ?? 0),
          failed: Number(r.holderAnalysis.failed ?? 0),
          siphoned: Number(r.holderAnalysis.siphoned ?? 0),
        }
      : null,
  };
}

// ---------------------------------------------------------------- Etherscan V2

const ETHERSCAN = "https://api.etherscan.io/v2/api";

export class ExplorerUnavailableError extends Error {}

async function etherscan<T>(http: HttpClient, chainId: string, params: Record<string, string>): Promise<T> {
  const key = process.env.ETHERSCAN_API_KEY;
  const chain = getChain(chainId);
  if (!key) throw new ExplorerUnavailableError("ETHERSCAN_API_KEY is not configured.");
  if (!chain?.providerIds.etherscanV2) throw new ExplorerUnavailableError(`${chainId} is not supported by Etherscan V2.`);
  const qs = new URLSearchParams({ chainid: String(chain.providerIds.etherscanV2), ...params, apikey: key });
  const r = await http.getJson<{ status: string; message: string; result: T | string }>(`${ETHERSCAN}?${qs}`, {
    provider: "etherscan",
  });
  if (r.status !== "1" && typeof r.result === "string") {
    // e.g. "Free API access is not supported for this chain", or "No transactions found".
    if (/no (transactions|records) found/i.test(r.result) || /no (transactions|records) found/i.test(r.message)) return [] as T;
    throw new ExplorerUnavailableError(r.result.slice(0, 200));
  }
  return r.result as T;
}

export interface ContractSource {
  verified: boolean;
  contractName: string | null;
  compiler: string | null;
  proxy: boolean;
  implementation: string | null;
  license: string | null;
  sourceLength: number;
  /** Privileged function names found in the verified ABI. */
  privilegedFunctions: string[];
}

const PRIVILEGED_RE =
  /^(mint|burn(From)?|pause|unpause|blacklist|addToBlacklist|setBlacklist|setFee|setFees|setTax|setTaxes|updateFees|setMaxTx|setMaxTxAmount|setMaxWallet|setMaxWalletSize|excludeFromFee|setTrading|enableTrading|openTrading|setRouter|upgradeTo|upgradeToAndCall|transferOwnership|renounceOwnership|setSwapAndLiquifyEnabled|rescue|withdraw|setBot|setBots)$/i;

export async function etherscanSource(http: HttpClient, chainId: string, address: string): Promise<ContractSource> {
  const [r] = await etherscan<Record<string, string>[]>(http, chainId, {
    module: "contract",
    action: "getsourcecode",
    address,
  });
  const verified = Boolean(r?.SourceCode);
  let privileged: string[] = [];
  if (verified && r.ABI?.startsWith("[")) {
    try {
      const abi = JSON.parse(r.ABI) as { type: string; name?: string }[];
      privileged = abi.filter((f) => f.type === "function" && f.name && PRIVILEGED_RE.test(f.name)).map((f) => f.name!);
    } catch {
      privileged = [];
    }
  }
  return {
    verified,
    contractName: r?.ContractName || null,
    compiler: r?.CompilerVersion || null,
    proxy: r?.Proxy === "1",
    implementation: r?.Implementation || null,
    license: r?.LicenseType || null,
    sourceLength: r?.SourceCode?.length ?? 0,
    privilegedFunctions: [...new Set(privileged)],
  };
}

export async function etherscanCreation(
  http: HttpClient,
  chainId: string,
  address: string,
): Promise<{ creator: string; txHash: string; timestamp: string | null } | null> {
  const rows = await etherscan<{ contractCreator: string; txHash: string; timestamp?: string }[]>(http, chainId, {
    module: "contract",
    action: "getcontractcreation",
    contractaddresses: address,
  });
  const r = rows[0];
  if (!r) return null;
  return {
    creator: r.contractCreator,
    txHash: r.txHash,
    timestamp: r.timestamp ? new Date(Number(r.timestamp) * 1000).toISOString() : null,
  };
}

export interface ExplorerTx {
  hash: string;
  from: string;
  to: string;
  value: string;
  contractAddress: string;
  timeStamp: string;
  isError: string;
  functionName?: string;
}

export async function etherscanTxList(http: HttpClient, chainId: string, address: string, limit = 200): Promise<ExplorerTx[]> {
  return etherscan<ExplorerTx[]>(http, chainId, {
    module: "account",
    action: "txlist",
    address,
    startblock: "0",
    endblock: "99999999",
    page: "1",
    offset: String(limit),
    sort: "asc",
  });
}
