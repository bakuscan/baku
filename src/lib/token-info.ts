import "server-only";

import { asSystem } from "@/lib/db/context";
import { TOKEN } from "@/lib/token";

export interface TokenInfo {
  symbol: string;
  chain: string;
  address: string;
  buyUrl: string;
}

/** The token shown on the website: env defaults, overridden by what an admin saved in the panel. */
export async function getTokenInfo(): Promise<TokenInfo> {
  const base: TokenInfo = { ...TOKEN };
  try {
    const { rows } = await asSystem((q) => q.query<{ value: Partial<TokenInfo> }>("SELECT value FROM system_settings WHERE key='token'"));
    const v = rows[0]?.value ?? {};
    const pick = (k: keyof TokenInfo) => (typeof v[k] === "string" && v[k] !== undefined ? (v[k] as string) : base[k]);
    return { symbol: pick("symbol"), chain: pick("chain") || base.chain, address: pick("address"), buyUrl: pick("buyUrl") };
  } catch {
    return base;
  }
}
