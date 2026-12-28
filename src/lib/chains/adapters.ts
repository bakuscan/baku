/**
 * Chain-specific, read-only adapters. Each family speaks its own RPC dialect;
 * nothing here signs transactions, connects wallets or holds keys.
 */
import type { HttpClient } from "@/lib/http/client";

import { validateEvmAddress, validateSolanaAddress } from "./address";
import { CHAINS, getChain } from "./registry";
import type { ChainAdapter, ChainCapabilities, ChainDefinition, ChainFamily, TokenMetadata } from "./types";

export function rpcUrl(chain: ChainDefinition): string | null {
  return process.env[chain.rpcEnvVar]?.trim() || chain.publicRpcUrl || null;
}

async function jsonRpc<T>(http: HttpClient, url: string, method: string, params: unknown[], provider: string): Promise<T> {
  const r = await http.postJson<{ result?: T; error?: { message: string } }>(
    url,
    { jsonrpc: "2.0", id: 1, method, params },
    { provider, retries: 1, timeoutMs: 12_000 },
  );
  if (r.error) throw new Error(`${method}: ${r.error.message}`);
  return r.result as T;
}

// ---------------------------------------------------------------- EVM ABI helpers

export function decodeAbiString(hex: string): string | null {
  const h = hex.replace(/^0x/, "");
  if (h.length < 64) return null;
  try {
    if (h.length === 64) {
      // bytes32-encoded string (older tokens)
      const bytes = Buffer.from(h, "hex");
      return bytes.toString("utf8").replace(/\0+$/, "") || null;
    }
    const offset = parseInt(h.slice(0, 64), 16) * 2;
    const len = parseInt(h.slice(offset, offset + 64), 16);
    if (!Number.isFinite(len) || len > 1000) return null;
    return Buffer.from(h.slice(offset + 64, offset + 64 + len * 2), "hex").toString("utf8") || null;
  } catch {
    return null;
  }
}

export function decodeAbiUint(hex: string): bigint | null {
  const h = hex.replace(/^0x/, "");
  if (!h || !/^[0-9a-fA-F]+$/.test(h)) return null;
  return BigInt("0x" + h.slice(0, 64));
}

export function decodeAbiAddress(hex: string): string | null {
  const h = hex.replace(/^0x/, "");
  if (h.length < 64) return null;
  return "0x" + h.slice(24, 64);
}

const SELECTORS = {
  name: "0x06fdde03",
  symbol: "0x95d89b41",
  decimals: "0x313ce567",
  totalSupply: "0x18160ddd",
  owner: "0x8da5cb5b",
} as const;

export class EvmAdapter implements ChainAdapter {
  constructor(
    readonly chain: ChainDefinition,
    private readonly http: HttpClient,
  ) {}

  capabilities(): ChainCapabilities {
    const explorer = Boolean(process.env.ETHERSCAN_API_KEY);
    return { tokenMetadata: true, holders: true, transfers: explorer, contractSource: explorer, liquidity: true, securityScan: true };
  }

  validateAddress(address: string) {
    return validateEvmAddress(address)?.normalized ?? null;
  }

  private call(to: string, data: string) {
    const url = rpcUrl(this.chain);
    if (!url) throw new Error("No RPC configured");
    return jsonRpc<string>(this.http, url, "eth_call", [{ to, data }, "latest"], "evm_rpc");
  }

  async hasCode(address: string): Promise<boolean> {
    const url = rpcUrl(this.chain);
    if (!url) return false;
    const code = await jsonRpc<string>(this.http, url, "eth_getCode", [address, "latest"], "evm_rpc");
    return typeof code === "string" && code !== "0x" && code.length > 2;
  }

  async owner(address: string): Promise<string | null> {
    try {
      return decodeAbiAddress(await this.call(address, SELECTORS.owner));
    } catch {
      return null;
    }
  }

  async getTokenMetadata(address: string): Promise<TokenMetadata | null> {
    const safe = async (sel: string) => {
      try {
        return await this.call(address, sel);
      } catch {
        return null;
      }
    };
    const [name, symbol, decimals, supply] = await Promise.all([
      safe(SELECTORS.name),
      safe(SELECTORS.symbol),
      safe(SELECTORS.decimals),
      safe(SELECTORS.totalSupply),
    ]);
    if (!name && !symbol && !supply) return null;
    const dec = decimals ? decodeAbiUint(decimals) : null;
    return {
      chainId: this.chain.id,
      address,
      name: name ? decodeAbiString(name) : null,
      symbol: symbol ? decodeAbiString(symbol) : null,
      decimals: dec === null ? null : Number(dec),
      totalSupply: supply ? decodeAbiUint(supply)?.toString() ?? null : null,
      source: "rpc",
      fetchedAt: new Date().toISOString(),
    };
  }
}

// ---------------------------------------------------------------- Solana

export interface SolanaMintInfo {
  decimals: number;
  supply: string;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  program: "spl-token" | "spl-token-2022" | "unknown";
  extensions: string[];
}

export class SolanaAdapter implements ChainAdapter {
  constructor(
    readonly chain: ChainDefinition,
    private readonly http: HttpClient,
  ) {}

  capabilities(): ChainCapabilities {
    return { tokenMetadata: true, holders: true, transfers: false, contractSource: false, liquidity: true, securityScan: true };
  }

  validateAddress(address: string) {
    return validateSolanaAddress(address)?.normalized ?? null;
  }

  private rpc<T>(method: string, params: unknown[]) {
    return jsonRpc<T>(this.http, rpcUrl(this.chain)!, method, params, "solana_rpc");
  }

  async mintInfo(address: string): Promise<SolanaMintInfo | null> {
    type Acc = {
      value: {
        owner: string;
        data: { parsed?: { type: string; info: Record<string, unknown> } };
      } | null;
    };
    const r = await this.rpc<Acc>("getAccountInfo", [address, { encoding: "jsonParsed" }]);
    const parsed = r.value?.data?.parsed;
    if (!parsed || parsed.type !== "mint") return null;
    const info = parsed.info;
    const ext = Array.isArray(info.extensions) ? (info.extensions as { extension: string }[]).map((e) => e.extension) : [];
    return {
      decimals: Number(info.decimals),
      supply: String(info.supply),
      mintAuthority: (info.mintAuthority as string | null) ?? null,
      freezeAuthority: (info.freezeAuthority as string | null) ?? null,
      program:
        r.value!.owner === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
          ? "spl-token"
          : r.value!.owner === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
            ? "spl-token-2022"
            : "unknown",
      extensions: ext,
    };
  }

  /** Top 20 token accounts, resolved to owner wallets where possible. */
  async largestHolders(address: string): Promise<{ account: string; owner: string | null; amount: number }[]> {
    const r = await this.rpc<{ value: { address: string; uiAmount: number | null; uiAmountString?: string }[] }>(
      "getTokenLargestAccounts",
      [address],
    );
    const accounts = r.value ?? [];
    let owners: (string | null)[] = accounts.map(() => null);
    if (accounts.length) {
      try {
        const m = await this.rpc<{ value: ({ data: { parsed?: { info?: { owner?: string } } } } | null)[] }>(
          "getMultipleAccounts",
          [accounts.map((a) => a.address), { encoding: "jsonParsed" }],
        );
        owners = m.value.map((v) => v?.data?.parsed?.info?.owner ?? null);
      } catch {
        // owners stay unresolved; holders are reported per token account
      }
    }
    return accounts.map((a, i) => ({
      account: a.address,
      owner: owners[i],
      amount: a.uiAmount ?? Number(a.uiAmountString ?? 0),
    }));
  }

  async getTokenMetadata(address: string): Promise<TokenMetadata | null> {
    const m = await this.mintInfo(address);
    if (!m) return null;
    return {
      chainId: this.chain.id,
      address,
      name: null,
      symbol: null,
      decimals: m.decimals,
      totalSupply: m.supply,
      source: "solana-rpc",
      fetchedAt: new Date().toISOString(),
    };
  }
}

// ---------------------------------------------------------------- factory

export type AnyAdapter = EvmAdapter | SolanaAdapter;

export function adapterFor(chainId: string, http: HttpClient): AnyAdapter | null {
  const chain = getChain(chainId);
  if (!chain) return null;
  const byFamily: Record<ChainFamily, () => AnyAdapter> = {
    evm: () => new EvmAdapter(chain, http),
    solana: () => new SolanaAdapter(chain, http),
  };
  return byFamily[chain.family]();
}

/** For an EVM address with no market data, find which chains have contract code at it. */
export async function findEvmDeployments(http: HttpClient, address: string): Promise<string[]> {
  const evm = CHAINS.filter((c) => c.family === "evm");
  const found = await Promise.all(
    evm.map(async (c) => {
      try {
        return (await new EvmAdapter(c, http).hasCode(address)) ? c.id : null;
      } catch {
        return null;
      }
    }),
  );
  return found.filter((x): x is string => x !== null);
}
