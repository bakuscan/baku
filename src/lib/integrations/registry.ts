/**
 * Catalogue of external providers and how their configuration is detected.
 *
 * Status here is derived from configuration only. "connected", "rate_limited",
 * "unavailable" and "error" require a live health check, which each adapter
 * reports once implemented; until then a configured provider is shown as
 * "configured" (credentials present, not yet verified).
 */

export type IntegrationCategory = "infrastructure" | "ai" | "social" | "code" | "market" | "security" | "blockchain";

export type IntegrationStatus =
  | "connected"
  | "configured"
  | "keyless"
  | "missing_credentials"
  | "rate_limited"
  | "unavailable"
  | "error"
  | "not_implemented";

export interface IntegrationDefinition {
  id: string;
  name: string;
  category: IntegrationCategory;
  description: string;
  /** All must be set for the integration to be usable. */
  requiredEnv: string[];
  /** Improves limits/features but not required. */
  optionalEnv?: string[];
  /** Works without credentials (public API, typically rate limited). */
  keyless?: boolean;
  docsUrl: string;
  /** Build phase that ships the adapter. */
  phase: number;
  implemented: boolean;
}

export const INTEGRATIONS: readonly IntegrationDefinition[] = [
  { id: "database", name: "PostgreSQL", category: "infrastructure", description: "Primary database and job queue. Uses embedded PGlite when DATABASE_URL is not set (single instance only).", requiredEnv: [], optionalEnv: ["DATABASE_URL"], keyless: true, docsUrl: "https://www.postgresql.org/docs/", phase: 2, implemented: true },
  { id: "browser", name: "Playwright (Chromium)", category: "infrastructure", description: "Isolated, non-destructive browser for website audits and PDF export.", requiredEnv: [], keyless: true, docsUrl: "https://playwright.dev", phase: 3, implemented: true },
  { id: "llm", name: "LLM provider", category: "ai", description: "Optional: claim extraction and report summaries. Scores never depend on it.", requiredEnv: ["LLM_PROVIDER", "LLM_API_KEY"], optionalEnv: ["LLM_MODEL"], docsUrl: "https://docs.claude.com", phase: 7, implemented: true },
  { id: "github", name: "GitHub REST", category: "code", description: "Repositories, commits, contributors, releases. Works unauthenticated at 60 req/h.", requiredEnv: [], optionalEnv: ["GITHUB_TOKEN"], keyless: true, docsUrl: "https://docs.github.com/en/rest", phase: 4, implemented: true },
  { id: "osv", name: "OSV.dev", category: "code", description: "Known vulnerabilities in npm dependencies.", requiredEnv: [], keyless: true, docsUrl: "https://google.github.io/osv.dev/api/", phase: 4, implemented: true },
  { id: "x", name: "X API v2", category: "social", description: "Profiles, posts and engagement via the official API. Access tier limits apply.", requiredEnv: ["X_BEARER_TOKEN"], docsUrl: "https://docs.x.com/x-api", phase: 4, implemented: true },
  { id: "x_bot", name: "X bot", category: "social", description: "Answers posts that mention the bot account with a scan, and fills the Community panel.", requiredEnv: ["X_BOT_CLIENT_ID", "X_BOT_CLIENT_SECRET", "X_BOT_REFRESH_TOKEN"], optionalEnv: ["X_BOT_HANDLE"], docsUrl: "https://docs.x.com/x-api/posts/create-post", phase: 9, implemented: true },
  { id: "telegram", name: "Telegram (public pages)", category: "social", description: "Member counts from public t.me preview pages.", requiredEnv: [], keyless: true, docsUrl: "https://core.telegram.org", phase: 4, implemented: true },
  { id: "discord", name: "Discord (invite API)", category: "social", description: "Server size from public invite metadata.", requiredEnv: [], keyless: true, docsUrl: "https://discord.com/developers/docs/resources/invite", phase: 4, implemented: true },
  { id: "dexscreener", name: "DEX Screener", category: "market", description: "Trading pairs, liquidity, price and volume; token profiles.", requiredEnv: [], keyless: true, docsUrl: "https://docs.dexscreener.com", phase: 5, implemented: true },
  { id: "geckoterminal", name: "GeckoTerminal", category: "market", description: "Price history and aggregate holder data.", requiredEnv: [], keyless: true, docsUrl: "https://apiguide.geckoterminal.com", phase: 5, implemented: true },
  { id: "etherscan", name: "Etherscan API V2", category: "blockchain", description: "Contract source, deployer, transactions and token transfers for EVM chains (one key, multichain). Some chains require a paid plan.", requiredEnv: ["ETHERSCAN_API_KEY"], docsUrl: "https://docs.etherscan.io", phase: 5, implemented: true },
  { id: "evm_rpc", name: "EVM RPC endpoints", category: "blockchain", description: "Read-only contract calls. Falls back to public endpoints when unset.", requiredEnv: [], optionalEnv: ["RPC_URL_ETHEREUM", "RPC_URL_BASE", "RPC_URL_BSC", "RPC_URL_ARBITRUM", "RPC_URL_OPTIMISM", "RPC_URL_POLYGON", "RPC_URL_AVALANCHE", "RPC_URL_ROBINHOOD", "RPC_URL_INK"], keyless: true, docsUrl: "https://ethereum.org/developers/docs/apis/json-rpc", phase: 5, implemented: true },
  { id: "solana_rpc", name: "Solana RPC", category: "blockchain", description: "Mint authorities and largest holders. The public endpoint is heavily rate limited.", requiredEnv: [], optionalEnv: ["RPC_URL_SOLANA"], keyless: true, docsUrl: "https://solana.com/docs/rpc", phase: 5, implemented: true },
  { id: "goplus", name: "GoPlus Security", category: "security", description: "Token security heuristics (owner privileges, taxes, honeypot flags, holders).", requiredEnv: [], keyless: true, docsUrl: "https://docs.gopluslabs.io", phase: 6, implemented: true },
  { id: "honeypot", name: "Honeypot.is", category: "security", description: "Buy/sell simulation on Ethereum, BNB Chain and Base.", requiredEnv: [], keyless: true, docsUrl: "https://docs.honeypot.is", phase: 6, implemented: true },
];

export interface IntegrationState {
  definition: IntegrationDefinition;
  status: IntegrationStatus;
  missingEnv: string[];
  configuredOptionalEnv: string[];
  live?: LiveHealth | null;
}

export interface LiveHealth {
  id: string;
  status: string;
  last_checked_at: string;
  latency_ms: number | null;
  last_error: string | null;
}

export function resolveIntegrationStates(env: Record<string, string | undefined>, live: LiveHealth[] = []): IntegrationState[] {
  const isSet = (k: string) => typeof env[k] === "string" && env[k]!.trim() !== "";
  return INTEGRATIONS.map((definition) => {
    const missingEnv = definition.requiredEnv.filter((k) => !isSet(k));
    const configuredOptionalEnv = (definition.optionalEnv ?? []).filter(isSet);
    let status: IntegrationStatus;
    if (missingEnv.length > 0) status = "missing_credentials";
    else if (!definition.implemented) status = "not_implemented";
    else if (definition.requiredEnv.length === 0 && definition.keyless && configuredOptionalEnv.length === 0) status = "keyless";
    else status = "configured";
    // A live observation (health check or real investigation traffic) overrides config-derived status.
    const observed = live.find((l) => l.id === definition.id);
    if (observed && status !== "missing_credentials" && ["connected", "rate_limited", "unavailable", "error"].includes(observed.status)) {
      status = observed.status as IntegrationStatus;
    }
    return { definition, status, missingEnv, configuredOptionalEnv, live: observed ?? null };
  });
}

export const STATUS_LABELS: Record<IntegrationStatus, string> = {
  connected: "Connected",
  configured: "Configured · not yet checked",
  keyless: "Public access · not yet checked",
  missing_credentials: "Missing credentials",
  rate_limited: "Rate limited",
  unavailable: "Unavailable",
  error: "Error",
  not_implemented: "Adapter pending",
};
