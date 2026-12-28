import { describe, expect, it } from "vitest";

import { diffSnapshots, type Snapshot } from "./monitor";

const base: Snapshot = {
  takenAt: "2026-01-01T00:00:00Z",
  liquidityUsd: 100_000,
  top10Pct: 30,
  creatorPercent: 10,
  ownerAddress: "0xaaa",
  securityFlags: { honeypot: false, mintable: false },
  githubPushedAt: new Date(Date.now() - 10 * 86_400_000).toISOString(),
  githubLatestRelease: "v1.0.0",
  xFollowers: 10_000,
  xLastPostAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
  errors: [],
};

describe("diffSnapshots", () => {
  it("emits nothing for the first (baseline) snapshot", () => {
    expect(diffSnapshots(null, base, "T")).toEqual([]);
  });

  it("emits nothing when nothing material changed", () => {
    expect(diffSnapshots(base, { ...base, liquidityUsd: 95_000, top10Pct: 32 }, "T")).toEqual([]);
  });

  it("detects liquidity drops with graded severity", () => {
    expect(diffSnapshots(base, { ...base, liquidityUsd: 60_000 }, "T")[0]).toMatchObject({ type: "liquidity_drop", severity: "high" });
    expect(diffSnapshots(base, { ...base, liquidityUsd: 10_000 }, "T")[0]).toMatchObject({ type: "liquidity_drop", severity: "critical" });
  });

  it("detects developer wallet and ownership changes", () => {
    const types = diffSnapshots(base, { ...base, creatorPercent: 4, ownerAddress: "0xbbb" }, "T").map((a) => a.type);
    expect(types).toEqual(expect.arrayContaining(["developer_wallet", "ownership_change"]));
  });

  it("detects newly raised security flags only", () => {
    const alerts = diffSnapshots(base, { ...base, securityFlags: { honeypot: true, mintable: false } }, "T");
    expect(alerts).toEqual([expect.objectContaining({ type: "security_flag", severity: "critical" })]);
  });

  it("detects releases, inactivity and X changes", () => {
    const next: Snapshot = {
      ...base,
      githubLatestRelease: "v1.1.0",
      githubPushedAt: new Date(Date.now() - 120 * 86_400_000).toISOString(),
      xFollowers: 6000,
      xLastPostAt: new Date(Date.now() - 40 * 86_400_000).toISOString(),
    };
    const prev: Snapshot = { ...base, githubPushedAt: new Date(Date.now() - 80 * 86_400_000).toISOString(), xLastPostAt: new Date(Date.now() - 25 * 86_400_000).toISOString() };
    const types = diffSnapshots(prev, next, "T").map((a) => a.type);
    expect(types).toEqual(expect.arrayContaining(["github_release", "github_inactive", "x_followers", "x_inactive"]));
  });

  it("ignores providers that were unavailable (null) at either check", () => {
    expect(diffSnapshots(base, { ...base, liquidityUsd: null, top10Pct: null, xFollowers: null }, "T")).toEqual([]);
  });
});
