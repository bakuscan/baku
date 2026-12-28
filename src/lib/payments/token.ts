/**
 * $BAKU payments: configuration, exact amount math and ERC-20 transfer
 * verification. Everything here is pure or takes an HttpClient, so it is
 * testable without a chain.
 */
import { getChain } from "@/lib/chains/registry";
import { rpcUrl } from "@/lib/chains/adapters";
import { toEvmChecksum } from "@/lib/chains/address";
import type { HttpClient } from "@/lib/http/client";

export { TOKEN_SYMBOL, encodeBurn, encodeTransfer, formatTokenAmount } from "./format";
/** The conventional burn address; tokens sent here are out of circulation for good. */
export const BURN_ADDRESS = "0x000000000000000000000000000000000000dEaD";
/** burn(amount) destroys tokens: the transfer log goes to the zero address. */
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
export const QUOTE_TTL_MS = 15 * 60_000;
/** How long after a quote ran out its first transaction still counts. */
export const LATE_GRACE_MS = 30 * 60_000;
/** Once the burn is on-chain the price stays fixed this long for the second half, so nobody burns for nothing. */
export const RESUME_TTL_MS = 24 * 60 * 60_000;
export const PERIOD_DAYS = 30;
/** keccak256("Transfer(address,address,uint256)") */
const TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export interface TokenPaymentConfig {
  /** Registry id of an EVM chain, e.g. "base". */
  chainId: string;
  evmChainId: number;
  chainName: string;
  token: string;
  treasury: string;
  /** Share of every payment the buyer burns, in basis points. */
  burnBps: number;
}

const isAddress = (v: string | undefined): v is string =>
  Boolean(v && /^0x[0-9a-fA-F]{40}$/.test(v));

/** Reads the payment setup from env; null until the token is launched and configured. */
export function tokenPaymentConfig(
  env: Record<string, string | undefined> = process.env,
): TokenPaymentConfig | null {
  const chain = getChain(env.BAKU_CHAIN?.trim() ?? "");
  const token = env.BAKU_TOKEN_ADDRESS?.trim();
  const treasury = env.BAKU_TREASURY_ADDRESS?.trim();
  if (
    !chain ||
    chain.family !== "evm" ||
    !chain.evmChainId ||
    !isAddress(token) ||
    !isAddress(treasury)
  )
    return null;
  const bps = Number(env.BAKU_BURN_BPS ?? 5000);
  return {
    chainId: chain.id,
    evmChainId: chain.evmChainId,
    chainName: chain.name,
    token: toEvmChecksum(token),
    treasury: toEvmChecksum(treasury),
    burnBps: Number.isInteger(bps) && bps >= 0 && bps < 10_000 ? bps : 5000,
  };
}

// ---------------------------------------------------------------- amounts

/** Exact decimal string -> [numerator, denominator]. Rejects anything that is not a plain positive decimal. */
export function parseDecimal(value: string): [bigint, bigint] | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!m) return null;
  const frac = m[2] ?? "";
  const num = BigInt(m[1] + frac);
  return num > BigInt(0) ? [num, BigInt(10) ** BigInt(frac.length)] : null;
}

/** Raw token units worth `usd` at `priceUsd` per whole token, rounded up so the treasury is never short. */
export function tokenAmountForUsd(
  usd: number,
  priceUsd: string,
  decimals: number,
): bigint | null {
  const price = parseDecimal(priceUsd);
  const dollars = parseDecimal(usd.toFixed(2));
  if (!price || !dollars) return null;
  const [pn, pd] = price;
  const [un, ud] = dollars;
  const numerator = un * pd * BigInt(10) ** BigInt(decimals);
  const denominator = ud * pn;
  return (numerator + denominator - BigInt(1)) / denominator;
}

export const burnShare = (raw: bigint, bps: number) =>
  (raw * BigInt(bps)) / BigInt(10_000);

// ---------------------------------------------------------------- on-chain

export interface TokenTransfer {
  token: string;
  from: string;
  to: string;
  value: bigint;
}

export interface VerifiedTx {
  /** null while the transaction is not mined yet. */
  status: "pending" | "failed" | "success";
  timestamp: Date | null;
  transfers: TokenTransfer[];
}

async function rpc<T>(
  http: HttpClient,
  url: string,
  method: string,
  params: unknown[],
): Promise<T> {
  const r = await http.postJson<{ result?: T; error?: { message: string } }>(
    url,
    { jsonrpc: "2.0", id: 1, method, params },
    { provider: "evm_rpc", retries: 1, timeoutMs: 12_000 },
  );
  if (r.error) throw new Error(`${method}: ${r.error.message}`);
  return r.result as T;
}

const topicAddress = (t: string) => toEvmChecksum("0x" + t.slice(-40));

/** Reads a transaction's receipt and every ERC-20 Transfer it emitted. */
export async function readTransfers(
  http: HttpClient,
  chainId: string,
  txHash: string,
): Promise<VerifiedTx> {
  const chain = getChain(chainId);
  const url = chain && rpcUrl(chain);
  if (!url) throw new Error(`No RPC configured for ${chainId}.`);
  type Receipt = {
    status: string;
    blockNumber: string;
    logs: { address: string; topics: string[]; data: string }[];
  } | null;
  const receipt = await rpc<Receipt>(http, url, "eth_getTransactionReceipt", [
    txHash,
  ]);
  if (!receipt) return { status: "pending", timestamp: null, transfers: [] };
  const block = await rpc<{ timestamp: string } | null>(
    http,
    url,
    "eth_getBlockByNumber",
    [receipt.blockNumber, false],
  );
  const transfers = receipt.logs
    .filter(
      (l) =>
        l.topics[0]?.toLowerCase() === TRANSFER_TOPIC && l.topics.length === 3,
    )
    .map((l) => ({
      token: toEvmChecksum(l.address),
      from: topicAddress(l.topics[1]),
      to: topicAddress(l.topics[2]),
      value: BigInt(l.data === "0x" ? 0 : l.data),
    }));
  return {
    status: receipt.status === "0x1" ? "success" : "failed",
    timestamp: block ? new Date(parseInt(block.timestamp, 16) * 1000) : null,
    transfers,
  };
}

/** Sum of `token` moved from `from` to `to` in the given transfers. */
export function sumTransfers(
  transfers: TokenTransfer[],
  token: string,
  from: string,
  to: string,
): bigint {
  const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  return transfers
    .filter((t) => eq(t.token, token) && eq(t.from, from) && eq(t.to, to))
    .reduce((s, t) => s + t.value, BigInt(0));
}

/** ERC-20 decimals() of the token. */
export async function tokenDecimals(
  http: HttpClient,
  chainId: string,
  token: string,
): Promise<number> {
  const chain = getChain(chainId);
  const url = chain && rpcUrl(chain);
  if (!url) throw new Error(`No RPC configured for ${chainId}.`);
  const hex = await rpc<string>(http, url, "eth_call", [
    { to: token, data: "0x313ce567" },
    "latest",
  ]);
  const n = parseInt(hex, 16);
  if (!Number.isInteger(n) || n < 0 || n > 36)
    throw new Error("The token did not report its decimals.");
  return n;
}

/** A wallet's balance of `token` and of the chain's native coin (for gas), in raw units. */
export async function walletBalances(
  http: HttpClient,
  chainId: string,
  token: string,
  owner: string,
): Promise<{ token: bigint; native: bigint }> {
  const chain = getChain(chainId);
  const url = chain && rpcUrl(chain);
  if (!url) throw new Error(`No RPC configured for ${chainId}.`);
  const [raw, native] = await Promise.all([
    rpc<string>(http, url, "eth_call", [
      { to: token, data: "0x70a08231" + owner.toLowerCase().replace(/^0x/, "").padStart(64, "0") },
      "latest",
    ]),
    rpc<string>(http, url, "eth_getBalance", [owner, "latest"]),
  ]);
  return {
    token: BigInt(raw && raw !== "0x" ? raw : "0x0"),
    native: BigInt(native || "0x0"),
  };
}

export const isTxHash = (v: string) => /^0x[0-9a-fA-F]{64}$/.test(v);
