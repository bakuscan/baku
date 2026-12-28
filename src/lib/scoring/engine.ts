/**
 * Transparent weighted scoring engine.
 *
 * Rules (see methodology.ts):
 * - Missing data is excluded, never scored as zero. It lowers coverage and
 *   confidence instead of the score.
 * - Each piece of evidence counts toward one category. A component whose
 *   evidence was entirely consumed by another category is excluded as
 *   double-counted. Several measurements of the same source inside one
 *   category (e.g. load time and headers from one page audit) are distinct.
 * - Severe verdicts require both coverage and confidence thresholds.
 */
import {
  CATEGORIES,
  SUB_SCORES,
  TOTAL_WEIGHT,
  VERDICT_RULES,
  scoreLabel,
  type CategoryId,
  type ScoreLabel,
  type SubScoreId,
  type Verdict,
} from "./methodology";

export interface ScoreComponentInput {
  /** Dotted id, e.g. "functionality.broken_links" or "holders.top10". */
  id: string;
  category: CategoryId;
  label: string;
  /** 0-100, or null when the signal could not be measured. */
  score: number | null;
  /** Relative weight within its category. Defaults to 1. */
  weight?: number;
  /** 0-1: how reliable this measurement is. */
  confidence: number;
  evidenceIds: string[];
  explanation?: string;
}

export type FindingSeverity = "critical" | "high" | "medium" | "low" | "info" | "positive";
export type FindingStatus = "verified" | "heuristic" | "unverified";

export interface FindingInput {
  id: string;
  severity: FindingSeverity;
  status: FindingStatus;
  confidence: number;
  /** Set only by modules with a verified scam signal (e.g. simulated sell reverts). */
  scamIndicator?: boolean;
}

export interface ComponentResult extends ScoreComponentInput {
  included: boolean;
  exclusionReason?: "missing-data" | "double-counted";
}

export interface CategoryResult {
  id: CategoryId;
  label: string;
  weight: number;
  score: number | null;
  /** Fraction (0-1) of this category's components that produced data. */
  coverage: number;
  confidence: number;
  components: ComponentResult[];
}

export interface SubScoreResult {
  id: SubScoreId;
  label: string;
  score: number | null;
  componentIds: string[];
}

export interface ScoreResult {
  overall: number | null;
  label: ScoreLabel | null;
  coverage: number;
  confidence: number;
  verdict: Verdict;
  verdictReasons: string[];
  categories: CategoryResult[];
  subScores: SubScoreResult[];
  warnings: string[];
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const clamp100 = (n: number) => Math.min(100, Math.max(0, n));
const round1 = (n: number) => Math.round(n * 10) / 10;

function weightedMean(items: { value: number; weight: number }[]): number | null {
  const total = items.reduce((s, i) => s + i.weight, 0);
  if (total <= 0) return null;
  return items.reduce((s, i) => s + i.value * i.weight, 0) / total;
}

export function computeScore(components: ScoreComponentInput[], findings: FindingInput[] = []): ScoreResult {
  const warnings: string[] = [];
  const evidenceCategory = new Map<string, CategoryId>();
  const seenIds = new Set<string>();

  const results: ComponentResult[] = components.map((c) => {
    if (seenIds.has(c.id)) warnings.push(`Duplicate component id "${c.id}".`);
    seenIds.add(c.id);
    const base = { ...c, weight: c.weight ?? 1, confidence: clamp01(c.confidence) };
    if (c.score === null || Number.isNaN(c.score)) {
      return { ...base, included: false, exclusionReason: "missing-data" as const };
    }
    const usable = c.evidenceIds.filter((e) => (evidenceCategory.get(e) ?? c.category) === c.category);
    if (c.evidenceIds.length > 0 && usable.length === 0) {
      warnings.push(`Component "${c.id}" reuses evidence already scored in another category; excluded.`);
      return { ...base, included: false, exclusionReason: "double-counted" as const };
    }
    c.evidenceIds.forEach((e) => {
      if (!evidenceCategory.has(e)) evidenceCategory.set(e, c.category);
    });
    return { ...base, score: clamp100(c.score), included: true };
  });

  const categories: CategoryResult[] = CATEGORIES.map((def) => {
    const comps = results.filter((r) => r.category === def.id);
    const included = comps.filter((r) => r.included);
    const totalW = comps.reduce((s, r) => s + (r.weight ?? 1), 0);
    const includedW = included.reduce((s, r) => s + (r.weight ?? 1), 0);
    const score = weightedMean(included.map((r) => ({ value: r.score as number, weight: r.weight ?? 1 })));
    const confidence = weightedMean(included.map((r) => ({ value: r.confidence, weight: r.weight ?? 1 }))) ?? 0;
    return {
      id: def.id,
      label: def.label,
      weight: def.weight,
      score: score === null ? null : round1(score),
      coverage: totalW > 0 ? includedW / totalW : 0,
      confidence,
      components: comps,
    };
  });

  const scored = categories.filter((c) => c.score !== null);
  const overallRaw = weightedMean(scored.map((c) => ({ value: c.score as number, weight: c.weight })));
  const overall = overallRaw === null ? null : round1(overallRaw);

  // Coverage: share of total weight backed by data, scaled by in-category coverage.
  const coverage = categories.reduce((s, c) => s + c.weight * c.coverage, 0) / TOTAL_WEIGHT;
  // Confidence: reliability of what we measured, discounted by what we couldn't.
  const measuredConfidence = weightedMean(scored.map((c) => ({ value: c.confidence, weight: c.weight }))) ?? 0;
  const confidence = clamp01(measuredConfidence * Math.sqrt(coverage));

  const subScores: SubScoreResult[] = SUB_SCORES.map((def) => {
    const picked = results.filter(
      (r) =>
        r.included &&
        def.select.some((s) => s.category === r.category && (!s.componentPrefix || r.id.startsWith(s.componentPrefix))),
    );
    const score = weightedMean(picked.map((r) => ({ value: r.score as number, weight: r.weight ?? 1 })));
    return { id: def.id, label: def.label, score: score === null ? null : round1(score), componentIds: picked.map((p) => p.id) };
  });

  const { verdict, reasons } = decideVerdict(overall, coverage, confidence, findings);

  return {
    overall,
    label: overall === null ? null : scoreLabel(overall),
    coverage: round1(coverage * 100) / 100,
    confidence: round1(confidence * 100) / 100,
    verdict,
    verdictReasons: reasons,
    categories,
    subScores,
    warnings,
  };
}

export function decideVerdict(
  overall: number | null,
  coverage: number,
  confidence: number,
  findings: FindingInput[],
): { verdict: Verdict; reasons: string[] } {
  const R = VERDICT_RULES;
  const scamSignals = findings.filter(
    (f) => f.scamIndicator && f.status === "verified" && f.severity === "critical" && f.confidence >= R.minConfidenceForScam,
  );
  if (scamSignals.length > 0) {
    return {
      verdict: "SCAM",
      reasons: [`${scamSignals.length} verified critical finding(s) with confidence ≥ ${R.minConfidenceForScam}.`],
    };
  }
  if (overall === null) return { verdict: "UNCLEAR", reasons: ["No category produced measurable data."] };
  if (coverage < R.minCoverageForAnyVerdict) {
    return { verdict: "UNCLEAR", reasons: [`Data coverage ${(coverage * 100).toFixed(0)}% is below the ${R.minCoverageForAnyVerdict * 100}% minimum.`] };
  }
  if (confidence < R.minConfidenceForAnyVerdict) {
    return { verdict: "UNCLEAR", reasons: [`Confidence ${(confidence * 100).toFixed(0)}% is below the ${R.minConfidenceForAnyVerdict * 100}% minimum.`] };
  }

  const reasons = [`Overall score ${overall} with ${(coverage * 100).toFixed(0)}% coverage.`];
  if (overall >= 85) {
    if (coverage >= R.minCoverageForReal) return { verdict: "REAL", reasons };
    return { verdict: "LIKELY REAL", reasons: [...reasons, "Coverage too low to state REAL."] };
  }
  if (overall >= 70) return { verdict: "LIKELY REAL", reasons };
  if (overall >= 55) return { verdict: "PARTLY REAL", reasons };
  if (overall >= 40) return { verdict: "LIKELY LARP", reasons };
  if (confidence >= R.minConfidenceForLarp) return { verdict: "LARP", reasons };
  return { verdict: "LIKELY LARP", reasons: [...reasons, "Confidence too low to state LARP."] };
}
