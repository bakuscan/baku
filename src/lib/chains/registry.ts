import type { ChainDefinition, ChainFamily, ExplorerConfig } from "./types";

function etherscanStyle(name: string, baseUrl: string): ExplorerConfig {
  return {
    name,
    baseUrl,
    address: (a) => `${baseUrl}/address/${a}`,
    token: (a) => `${baseUrl}/token/${a}`,
    tx: (h) => `${baseUrl}/tx/${h}`,
  };
}

/**
 * Supported chains. Provider ids are best-known values and are re-verified
 * against each provider's documentation when its adapter is implemented.
 * Adding a chain = adding an entry here (+ an adapter for a new family).
 */
export const CHAINS: readonly ChainDefinition[] = [
  {
    id: "ethereum",
    name: "Ethereum",
    family: "evm",
    evmChainId: 1,
    nativeSymbol: "ETH",
    explorer: etherscanStyle("Etherscan", "https://etherscan.io"),
    rpcEnvVar: "RPC_URL_ETHEREUM",
    publicRpcUrl: "https://ethereum-rpc.publicnode.com",
    providerIds: { dexscreener: "ethereum", geckoterminal: "eth", goplus: "1", etherscanV2: 1 },
  },
  {
    id: "base",
    name: "Base",
    family: "evm",
    evmChainId: 8453,
    nativeSymbol: "ETH",
    explorer: etherscanStyle("BaseScan", "https://basescan.org"),
    rpcEnvVar: "RPC_URL_BASE",
    publicRpcUrl: "https://base-rpc.publicnode.com",
    providerIds: { dexscreener: "base", geckoterminal: "base", goplus: "8453", etherscanV2: 8453 },
  },
  {
    id: "bsc",
    name: "BNB Chain",
    family: "evm",
    evmChainId: 56,
    nativeSymbol: "BNB",
    explorer: etherscanStyle("BscScan", "https://bscscan.com"),
    rpcEnvVar: "RPC_URL_BSC",
    publicRpcUrl: "https://bsc-rpc.publicnode.com",
    providerIds: { dexscreener: "bsc", geckoterminal: "bsc", goplus: "56", etherscanV2: 56 },
  },
  {
    id: "arbitrum",
    name: "Arbitrum One",
    family: "evm",
    evmChainId: 42161,
    nativeSymbol: "ETH",
    explorer: etherscanStyle("Arbiscan", "https://arbiscan.io"),
    rpcEnvVar: "RPC_URL_ARBITRUM",
    publicRpcUrl: "https://arbitrum-one-rpc.publicnode.com",
    providerIds: { dexscreener: "arbitrum", geckoterminal: "arbitrum", goplus: "42161", etherscanV2: 42161 },
  },
  {
    id: "optimism",
    name: "OP Mainnet",
    family: "evm",
    evmChainId: 10,
    nativeSymbol: "ETH",
    explorer: etherscanStyle("Optimistic Etherscan", "https://optimistic.etherscan.io"),
    rpcEnvVar: "RPC_URL_OPTIMISM",
    publicRpcUrl: "https://optimism-rpc.publicnode.com",
    providerIds: { dexscreener: "optimism", geckoterminal: "optimism", goplus: "10", etherscanV2: 10 },
  },
  {
    id: "polygon",
    name: "Polygon PoS",
    family: "evm",
    evmChainId: 137,
    nativeSymbol: "POL",
    explorer: etherscanStyle("PolygonScan", "https://polygonscan.com"),
    rpcEnvVar: "RPC_URL_POLYGON",
    publicRpcUrl: "https://polygon-bor-rpc.publicnode.com",
    providerIds: { dexscreener: "polygon", geckoterminal: "polygon_pos", goplus: "137", etherscanV2: 137 },
  },
  {
    id: "avalanche",
    name: "Avalanche C-Chain",
    family: "evm",
    evmChainId: 43114,
    nativeSymbol: "AVAX",
    explorer: etherscanStyle("Snowtrace", "https://snowtrace.io"),
    rpcEnvVar: "RPC_URL_AVALANCHE",
    publicRpcUrl: "https://avalanche-c-chain-rpc.publicnode.com",
    providerIds: { dexscreener: "avalanche", geckoterminal: "avax", goplus: "43114", etherscanV2: 43114 },
  },
  {
    id: "robinhood",
    name: "Robinhood Chain",
    family: "evm",
    evmChainId: 4663,
    nativeSymbol: "ETH",
    explorer: etherscanStyle("Robinhood Chain Explorer", "https://robinhoodchain.blockscout.com"),
    rpcEnvVar: "RPC_URL_ROBINHOOD",
    publicRpcUrl: "https://rpc.mainnet.chain.robinhood.com",
    providerIds: { dexscreener: "robinhood", geckoterminal: "robinhood", goplus: "4663" },
  },
  {
    id: "ink",
    name: "Ink",
    family: "evm",
    evmChainId: 57073,
    nativeSymbol: "ETH",
    explorer: etherscanStyle("Ink Explorer", "https://explorer.inkonchain.com"),
    rpcEnvVar: "RPC_URL_INK",
    publicRpcUrl: "https://rpc-gel.inkonchain.com",
    // GoPlus, Honeypot.is and Etherscan V2 do not cover Ink (checked December 2026).
    providerIds: { dexscreener: "ink", geckoterminal: "ink" },
  },
  {
    id: "solana",
    name: "Solana",
    family: "solana",
    nativeSymbol: "SOL",
    explorer: {
      name: "Solscan",
      baseUrl: "https://solscan.io",
      address: (a) => `https://solscan.io/account/${a}`,
      token: (a) => `https://solscan.io/token/${a}`,
      tx: (h) => `https://solscan.io/tx/${h}`,
    },
    rpcEnvVar: "RPC_URL_SOLANA",
    publicRpcUrl: "https://api.mainnet-beta.solana.com",
    providerIds: { dexscreener: "solana", geckoterminal: "solana", goplus: "solana" },
  },
];

const BY_ID = new Map(CHAINS.map((c) => [c.id, c]));

export function getChain(id: string): ChainDefinition | undefined {
  return BY_ID.get(id);
}

export function chainsForFamily(family: ChainFamily): ChainDefinition[] {
  return CHAINS.filter((c) => c.family === family);
}

export const FAMILY_LABELS: Record<ChainFamily, string> = {
  evm: "EVM",
  solana: "Solana",
};
