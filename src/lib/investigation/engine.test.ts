/**
 * End-to-end pipeline test against the TEST DATA fixture (mock providers,
 * real Postgres via PGlite). No network access.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { freshDb, insertUser } from "../../../tests/db";
import { TEST_CREATOR, TEST_SITE, TEST_TOKEN, mockHttp } from "../../../tests/fixtures/test-project";
import type { Database } from "../db/client";
import { claimJob } from "../jobs/queue";
import { runInvestigation } from "./engine";
import { createInvestigation, getReportBundle } from "./service";
import type { InvestigationResult } from "./types";

let db: Database;
let userId: string;
const user = () => ({ id: userId, wallet: "0x0000000000000000000000000000000000000001", role: "user" as const, displayName: null, plan: "free" as const });

beforeAll(async () => {
  process.env.WEBAUDIT_BROWSER = "off";
  process.env.WEBAUDIT_DATA_DIR = `${process.env.TEMP ?? "/tmp"}/webaudit-test-${Date.now()}`;
  delete process.env.ETHERSCAN_API_KEY;
  delete process.env.X_BEARER_TOKEN;
  delete process.env.LLM_API_KEY;
  db = await freshDb();
  userId = await insertUser(db, "t@example.com");
}, 30_000);

afterAll(async () => {
  await db.close();
});

describe("investigation pipeline (TEST DATA fixture)", () => {
  let id: string;

  it("creates a queued job for a valid target", async () => {
    id = await createInvestigation(user(), TEST_SITE);
    const job = await claimJob("test-worker");
    expect(job).toMatchObject({ type: "investigation", investigation_id: id });
  });

  it("runs every applicable module and persists a scored report", async () => {
    const http = mockHttp();
    await runInvestigation(id, { http, testData: true });
    const bundle = await getReportBundle(user(), id);
    expect(bundle?.investigation.status).toBe("completed");
    const result = bundle!.result as InvestigationResult;
    expect(result.testData).toBe(true);

    // Discovery: website → X, GitHub, Telegram, token (from explorer link).
    const types = result.graph.nodes.map((n) => n.type);
    expect(types).toEqual(expect.arrayContaining(["website", "x", "github_repo", "telegram", "token", "docs"]));
    expect(result.graph.nodes.find((n) => n.type === "token")?.address).toBe(TEST_TOKEN);

    // Modules: X skipped for missing credentials, others completed.
    expect(result.modules.social_x?.status).toBe("skipped");
    expect(result.modules.website?.status).toBe("partial"); // static fallback, browser disabled
    for (const m of ["token", "contract_security", "github", "community", "claims", "correlation"] as const) {
      expect(result.modules[m]?.status, m).toBe("completed");
    }

    // Holder concentration excludes the pool and burn address.
    const holders = (result.modules.token!.data as { holders: { top10Pct: number; excludedPct: number } }).holders;
    expect(holders.excludedPct).toBeCloseTo(17, 0);
    expect(holders.top10Pct).toBeCloseTo(18 + 9 + 6 * 2, 0);

    // Contradictions: LP "locked" claim vs 0% locked; "renounced" vs active owner; holder count claim.
    const titles = bundle!.findings.map((f) => f.title);
    expect(titles.some((t) => /claims locked liquidity/i.test(t))).toBe(true);
    expect(titles.some((t) => /renounced/i.test(t))).toBe(true);
    expect(titles.some((t) => /Contradicted claim: "Join 50,000 holders/i.test(t))).toBe(true);
    // Audit claim confirmed on the (fixture) auditor page that mentions the contract.
    expect(titles).toContain("Audit claim confirmed on auditor's site");
    // Deployer holds 18%.
    expect(bundle!.findings.find((f) => /Single wallet holds 18/.test(f.title))?.explanation).toContain(TEST_CREATOR);

    // Score: present, gated verdict, evidence ids persisted.
    expect(bundle!.score?.overall).not.toBeNull();
    expect(bundle!.score?.verdict).not.toBe("SCAM");
    expect(bundle!.evidence.length).toBeGreaterThan(10);
    const withEvidence = bundle!.findings.filter((f) => f.evidence_ids.length > 0);
    expect(withEvidence.length).toBe(bundle!.findings.length);

    // Live steps were recorded, including activity lines.
    expect(bundle!.steps.some((s) => s.stage === "activity")).toBe(true);
    expect(bundle!.steps.filter((s) => s.status === "running")).toHaveLength(0);

    // Normalized entity tables.
    const tokens = await db.query<{ symbol: string }>("SELECT symbol FROM tokens");
    expect(tokens.rows[0].symbol).toBe("TEST");
    const snaps = await db.query("SELECT 1 FROM holder_snapshots");
    expect(snaps.rows).toHaveLength(1);
  }, 60_000);

  it("isolates reports between users", async () => {
    const other = await insertUser(db, "other@example.com");
    const bundle = await getReportBundle({ id: other, wallet: "0x0000000000000000000000000000000000000002", role: "user", displayName: null, plan: "free" }, id);
    expect(bundle).toBeNull();
  });

  it("enforces the concurrent investigation limit", async () => {
    await createInvestigation(user(), "https://second.test");
    await expect(createInvestigation(user(), "https://third.test")).rejects.toThrow(/at a time/);
  });

  it("handles a target that resolves to nothing as a partial, unclear report", async () => {
    await db.query("UPDATE investigations SET status='completed' WHERE status='queued'");
    const lonely = await createInvestigation(user(), "Nonexistent Project Name");
    await runInvestigation(lonely, { http: mockHttp([]), testData: true });
    const bundle = await getReportBundle(user(), lonely);
    expect(bundle?.investigation.status).toBe("completed");
    expect(bundle?.score?.verdict).toBe("UNCLEAR");
    expect(bundle?.score?.overall).toBeNull();
  }, 30_000);
});
