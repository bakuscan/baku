/** The project's own token, as shown on the homepage. Empty until launch (set the NEXT_PUBLIC_TOKEN_* env vars). */
export const TOKEN = {
  symbol: process.env.NEXT_PUBLIC_TOKEN_SYMBOL || "",
  chain: process.env.NEXT_PUBLIC_TOKEN_CHAIN || "Robinhood Chain",
  address: process.env.NEXT_PUBLIC_TOKEN_ADDRESS || "",
  buyUrl: process.env.NEXT_PUBLIC_TOKEN_BUY_URL || "",
} as const;
