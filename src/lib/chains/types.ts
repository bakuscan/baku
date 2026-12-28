export type ChainFamily = "evm" | "solana";

/** What a chain adapter can provide given the configured providers. */
export interface ChainCapabilities {
  tokenMetadata: boolean;
  holders: boolean;
  transfers: boolean;
  contractSource: boolean;
  liquidity: boolean;
  securityScan: boolean;
}

export interface ExplorerConfig {
  name: string;
  baseUrl: string;
  address: (address: string) => string;
  token: (address: string) => string;
  tx: (hash: string) => string;
}

export interface ChainDefinition {
  /** Stable internal id, used in URLs and the database. */
  id: string;
  name: string;
  family: ChainFamily;
  /** EVM chain id. */
  evmChainId?: number;
  nativeSymbol: string;
  explorer: ExplorerConfig;
  /** Env var holding the RPC URL. Never hardcode keyed RPC endpoints. */
  rpcEnvVar: string;
  /** Keyless public endpoint used only when no RPC is configured. Rate limited. */
  publicRpcUrl?: string;
  /** Provider-specific identifiers. Verify against provider docs before use. */
  providerIds: {
    dexscreener?: string;
    geckoterminal?: string;
    goplus?: string;
    etherscanV2?: number;
  };
}

export interface TokenMetadata {
  chainId: string;
  address: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  totalSupply: string | null;
  source: string;
  fetchedAt: string;
}

/**
 * Contract every chain adapter implements. Methods return `null` when the
 * data is unavailable so callers can record missing coverage rather than
 * treating absence as a negative finding.
 */
export interface ChainAdapter {
  readonly chain: ChainDefinition;
  capabilities(): ChainCapabilities;
  validateAddress(address: string): string | null;
  getTokenMetadata(address: string): Promise<TokenMetadata | null>;
}
