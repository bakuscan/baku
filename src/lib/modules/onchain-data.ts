/** Memoised on-chain/provider lookups shared by token, security and wallet modules. */
import { adapterFor, EvmAdapter, SolanaAdapter } from "@/lib/chains/adapters";
import { getChain } from "@/lib/chains/registry";
import type { TokenMetadata } from "@/lib/chains/types";
import type { TokenRef } from "@/lib/investigation/types";
import { dexTokenPairs, pairsForToken, type DexPair } from "@/lib/providers/market";
import { goplusEvm, goplusNonEvm, type EvmSecurity, type NonEvmSecurity } from "@/lib/providers/security";

import type { ModuleContext } from "./base";

export const BURN_ADDRESSES = new Set([
  "0x0000000000000000000000000000000000000000",
  "0x000000000000000000000000000000000000dead",
  "0xdead000000000000000042069420694206942069",
  "1nc1nerator11111111111111111111111111111111",
]);

/** Well-known Solana AMM authorities that custody pool liquidity. */
export const SOLANA_POOL_AUTHORITIES: Record<string, string> = {
  "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1": "Raydium AMM v4",
  GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL: "Raydium CPMM",
};

const key = (t: TokenRef, what: string) => `${what}:${t.chainId}:${t.address.toLowerCase()}`;

export function tokenPairs(ctx: ModuleContext, t: TokenRef): Promise<DexPair[]> {
  return ctx.memo(key(t, "pairs"), async () => pairsForToken(await dexTokenPairs(ctx.http, t.address), t.address));
}

export function evmSecurity(ctx: ModuleContext, t: TokenRef): Promise<EvmSecurity | null> {
  return ctx.memo(key(t, "goplus"), () => goplusEvm(ctx.http, t.chainId, t.address));
}

export function nonEvmSecurity(ctx: ModuleContext, t: TokenRef): Promise<NonEvmSecurity | null> {
  if (t.family !== "solana") return Promise.resolve(null);
  return ctx.memo(key(t, "goplus"), () => goplusNonEvm(ctx.http, "solana", t.address));
}

export function tokenMetadata(ctx: ModuleContext, t: TokenRef): Promise<TokenMetadata | null> {
  return ctx.memo(key(t, "meta"), async () => adapterFor(t.chainId, ctx.http)?.getTokenMetadata(t.address) ?? null);
}

export function solanaMint(ctx: ModuleContext, t: TokenRef) {
  return ctx.memo(key(t, "mint"), () => new SolanaAdapter(getChain(t.chainId)!, ctx.http).mintInfo(t.address));
}

export function evmOwner(ctx: ModuleContext, t: TokenRef) {
  return ctx.memo(key(t, "owner"), () => new EvmAdapter(getChain(t.chainId)!, ctx.http).owner(t.address));
}
