/**
 * Scoring methodology: category weights, labels and sub-score definitions.
 * Displayed verbatim in the UI so users can see exactly how scores are built.
 */

export type CategoryId =
  | "website"
  | "social"
  | "github"
  | "contract_security"
  | "liquidity_holders"
  | "developer_transparency"
  | "claims"
  | "community";

export interface CategoryDefinition {
  id: CategoryId;
  label: string;
  weight: number;
  description: string;
}

export const SCORING_VERSION = "1.0.0";

export const CATEGORIES: readonly CategoryDefinition[] = [
  { id: "website", label: "Website Quality", weight: 15, description: "Availability, broken links/resources, JS errors, security headers, SEO and accessibility basics." },
  { id: "social", label: "X / Social Credibility", weight: 10, description: "Account age, posting consistency and engagement quality. Bot labels are never inferred automatically." },
  { id: "github", label: "GitHub Development", weight: 15, description: "Commit cadence, contributor diversity, releases, CI and dependency health. Stars alone are not quality." },
  { id: "contract_security", label: "Smart Contract Security", weight: 20, description: "Verification, owner privileges, mint/blacklist/pause, taxes, proxies and honeypot indicators." },
  { id: "liquidity_holders", label: "Liquidity & Holder Distribution", weight: 15, description: "Liquidity depth, lock verification and holder concentration excluding identified pools, burns and exchanges." },
  { id: "developer_transparency", label: "Developer Transparency", weight: 10, description: "Public team, disclosed wallets, deployer history and allocation disclosures." },
  { id: "claims", label: "Project Claim Verification", weight: 10, description: "Partnership, investor, listing and audit claims checked against independent sources." },
  { id: "community", label: "Community & Ecosystem", weight: 5, description: "Telegram/Discord presence, organic discussion and ecosystem integrations." },
];

export const TOTAL_WEIGHT = CATEGORIES.reduce((s, c) => s + c.weight, 0);

export type ScoreLabel = "Excellent" | "Good" | "Moderate" | "High Risk" | "Critical Risk";

export const SCORE_BANDS: ReadonlyArray<{ min: number; label: ScoreLabel }> = [
  { min: 90, label: "Excellent" },
  { min: 75, label: "Good" },
  { min: 60, label: "Moderate" },
  { min: 40, label: "High Risk" },
  { min: 0, label: "Critical Risk" },
];

export function scoreLabel(score: number): ScoreLabel {
  return SCORE_BANDS.find((b) => score >= b.min)!.label;
}

export type Verdict = "REAL" | "LIKELY REAL" | "PARTLY REAL" | "LIKELY LARP" | "LARP" | "SCAM" | "UNCLEAR";

export const VERDICT_DESCRIPTIONS: Record<Verdict, string> = {
  REAL: "Strong, well-covered evidence that the project is what it claims to be.",
  "LIKELY REAL": "Evidence mostly supports the project's claims, with some gaps.",
  "PARTLY REAL": "A mix of substantiated and unsubstantiated claims.",
  "LIKELY LARP": "Most claims could not be substantiated and several indicators are weak.",
  LARP: "Well-covered evidence indicates the project is largely not what it claims.",
  SCAM: "Verified, high-confidence critical findings (e.g. honeypot behaviour) were observed.",
  UNCLEAR: "Not enough data was available to reach a responsible conclusion.",
};

export type SubScoreId =
  | "token_safety"
  | "developer_transparency"
  | "website_functionality"
  | "social_credibility"
  | "github_development"
  | "holder_fairness";

/** A sub-score is the weighted mean of selected components. */
export const SUB_SCORES: ReadonlyArray<{
  id: SubScoreId;
  label: string;
  select: { category: CategoryId; componentPrefix?: string }[];
}> = [
  { id: "token_safety", label: "Token Safety", select: [{ category: "contract_security" }, { category: "liquidity_holders", componentPrefix: "liquidity." }] },
  { id: "developer_transparency", label: "Developer Transparency", select: [{ category: "developer_transparency" }] },
  { id: "website_functionality", label: "Website Functionality", select: [{ category: "website", componentPrefix: "functionality." }] },
  { id: "social_credibility", label: "Social Credibility", select: [{ category: "social" }] },
  { id: "github_development", label: "GitHub Development", select: [{ category: "github" }] },
  { id: "holder_fairness", label: "Holder Fairness", select: [{ category: "liquidity_holders", componentPrefix: "holders." }] },
];

/** Thresholds governing when strong verdicts may be issued. */
export const VERDICT_RULES = {
  minCoverageForAnyVerdict: 0.35,
  minConfidenceForAnyVerdict: 0.3,
  minCoverageForReal: 0.7,
  minConfidenceForLarp: 0.6,
  minConfidenceForScam: 0.8,
} as const;
