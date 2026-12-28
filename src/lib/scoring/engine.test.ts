import { describe, expect, it } from "vitest";

import { computeScore, decideVerdict, type ScoreComponentInput } from "./engine";
import { CATEGORIES, TOTAL_WEIGHT, scoreLabel } from "./methodology";

const comp = (over: Partial<ScoreComponentInput> & Pick<ScoreComponentInput, "id" | "category">): ScoreComponentInput => ({
  label: over.id,
  score: 80,
  confidence: 0.9,
  evidenceIds: [over.id],
  ...over,
});

/** One fully-measured component per category. */
const fullCoverage = (score: number) =>
  CATEGORIES.map((c) => comp({ id: `${c.id}.main`, category: c.id, score }));

describe("methodology", () => {
  it("weights sum to 100", () => {
    expect(TOTAL_WEIGHT).toBe(100);
  });

  it("maps score bands", () => {
    expect(scoreLabel(95)).toBe("Excellent");
    expect(scoreLabel(75)).toBe("Good");
    expect(scoreLabel(74.9)).toBe("Moderate");
    expect(scoreLabel(40)).toBe("High Risk");
    expect(scoreLabel(0)).toBe("Critical Risk");
  });
});

describe("computeScore", () => {
  it("returns UNCLEAR with null score when nothing was measured", () => {
    const r = computeScore([]);
    expect(r.overall).toBeNull();
    expect(r.coverage).toBe(0);
    expect(r.verdict).toBe("UNCLEAR");
  });

  it("does not treat missing data as zero", () => {
    const r = computeScore([
      comp({ id: "website.a", category: "website", score: 90 }),
      comp({ id: "contract.a", category: "contract_security", score: null }),
    ]);
    expect(r.overall).toBe(90);
    const contract = r.categories.find((c) => c.id === "contract_security")!;
    expect(contract.score).toBeNull();
    expect(contract.components[0].exclusionReason).toBe("missing-data");
    // Only website (15%) contributes coverage.
    expect(r.coverage).toBeCloseTo(0.15, 2);
  });

  it("renormalizes weights across measured categories", () => {
    const r = computeScore([
      comp({ id: "website.a", category: "website", score: 100 }), // weight 15
      comp({ id: "contract.a", category: "contract_security", score: 50 }), // weight 20
    ]);
    expect(r.overall).toBeCloseTo((100 * 15 + 50 * 20) / 35, 1);
  });

  it("excludes double-counted evidence", () => {
    const r = computeScore([
      comp({ id: "holders.top10", category: "liquidity_holders", score: 20, evidenceIds: ["ev-holders"] }),
      comp({ id: "developer.allocation", category: "developer_transparency", score: 10, evidenceIds: ["ev-holders"] }),
    ]);
    const dev = r.categories.find((c) => c.id === "developer_transparency")!;
    expect(dev.score).toBeNull();
    expect(dev.components[0].exclusionReason).toBe("double-counted");
    expect(r.warnings.some((w) => w.includes("developer.allocation"))).toBe(true);
  });

  it("allows several measurements of one source within a category", () => {
    const r = computeScore([
      comp({ id: "functionality.a", category: "website", score: 100, evidenceIds: ["page"] }),
      comp({ id: "quality.seo", category: "website", score: 50, evidenceIds: ["page"] }),
    ]);
    expect(r.categories.find((c) => c.id === "website")!.coverage).toBe(1);
    expect(r.overall).toBe(75);
  });

  it("computes sub-scores from component selections", () => {
    const r = computeScore([
      comp({ id: "holders.top10", category: "liquidity_holders", score: 30 }),
      comp({ id: "liquidity.depth", category: "liquidity_holders", score: 90 }),
      comp({ id: "contract.owner", category: "contract_security", score: 70 }),
      comp({ id: "functionality.links", category: "website", score: 100 }),
      comp({ id: "seo.meta", category: "website", score: 0 }),
    ]);
    const sub = Object.fromEntries(r.subScores.map((s) => [s.id, s.score]));
    expect(sub.holder_fairness).toBe(30);
    expect(sub.token_safety).toBe(80);
    expect(sub.website_functionality).toBe(100);
    expect(sub.github_development).toBeNull();
  });

  it("clamps out-of-range inputs", () => {
    const r = computeScore([comp({ id: "website.a", category: "website", score: 150, confidence: 4 })]);
    expect(r.overall).toBe(100);
    expect(r.categories[0].confidence).toBe(1);
  });

  it("issues REAL only with high score and coverage", () => {
    expect(computeScore(fullCoverage(92)).verdict).toBe("REAL");
    expect(computeScore(fullCoverage(60)).verdict).toBe("PARTLY REAL");
    expect(computeScore(fullCoverage(20)).verdict).toBe("LARP");
  });

  it("stays UNCLEAR when coverage is low, even for extreme scores", () => {
    const r = computeScore([comp({ id: "website.a", category: "website", score: 5 })]);
    expect(r.verdict).toBe("UNCLEAR");
  });
});

describe("decideVerdict", () => {
  it("requires verified, high-confidence critical findings for SCAM", () => {
    const heuristic = decideVerdict(30, 0.9, 0.9, [
      { id: "f1", severity: "critical", status: "heuristic", confidence: 0.95, scamIndicator: true },
    ]);
    expect(heuristic.verdict).not.toBe("SCAM");
    const lowConf = decideVerdict(30, 0.9, 0.9, [
      { id: "f1", severity: "critical", status: "verified", confidence: 0.5, scamIndicator: true },
    ]);
    expect(lowConf.verdict).not.toBe("SCAM");
    const verified = decideVerdict(80, 0.2, 0.2, [
      { id: "f1", severity: "critical", status: "verified", confidence: 0.95, scamIndicator: true },
    ]);
    expect(verified.verdict).toBe("SCAM");
  });

  it("downgrades LARP to LIKELY LARP when confidence is moderate", () => {
    expect(decideVerdict(20, 0.9, 0.5, []).verdict).toBe("LIKELY LARP");
  });
});
