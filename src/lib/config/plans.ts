/**
 * Subscription plans and usage limits. Prices are display values owned by the
 * operator; no payment provider is connected yet (billing is modular and
 * lands in Phase 9).
 */
export type PlanId = "free" | "pro" | "enterprise";

export interface PlanDefinition {
  id: PlanId;
  name: string;
  /** Monthly price in USD, or null for custom pricing. */
  priceMonthlyUsd: number | null;
  tagline: string;
  limits: {
    investigationsPerMonth: number | null;
    concurrentInvestigations: number;
    watchlistItems: number | null;
    reportRetentionDays: number | null;
    apiAccess: boolean;
  };
  features: string[];
}

export const PLANS: readonly PlanDefinition[] = [
  {
    id: "free",
    name: "Free",
    priceMonthlyUsd: 0,
    tagline: "Spot-check projects before you dig deeper.",
    limits: { investigationsPerMonth: 10, concurrentInvestigations: 1, watchlistItems: 3, reportRetentionDays: 30, apiAccess: false },
    features: ["Full investigation pipeline", "Shareable reports", "JSON export"],
  },
  {
    id: "pro",
    name: "Pro",
    priceMonthlyUsd: 29,
    tagline: "For researchers and active traders.",
    limits: { investigationsPerMonth: 200, concurrentInvestigations: 3, watchlistItems: 50, reportRetentionDays: 365, apiAccess: false },
    features: ["Everything in Free", "PDF export", "Watchlist monitoring & alerts", "Project comparison"],
  },
  {
    id: "enterprise",
    name: "Enterprise",
    priceMonthlyUsd: null,
    tagline: "Teams, API access and custom limits.",
    limits: { investigationsPerMonth: null, concurrentInvestigations: 10, watchlistItems: null, reportRetentionDays: null, apiAccess: true },
    features: ["Everything in Pro", "API access", "Custom usage limits", "Priority queue"],
  },
];
