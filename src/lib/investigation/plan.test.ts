import { describe, expect, it } from "vitest";

import { classifyTarget } from "@/lib/targets/classify";

import { planInvestigation } from "./plan";

const planFor = (input: string) => {
  const r = classifyTarget(input);
  if (!r.ok) throw new Error(r.error);
  return planInvestigation(r.target);
};

describe("planInvestigation", () => {
  it("starts with recon and ends with correlation + report", () => {
    const plan = planFor("example.com");
    expect(plan[0].id).toBe("recon");
    expect(plan.slice(-2).map((m) => m.id)).toEqual(["correlation", "report"]);
  });

  it("runs entry modules immediately and defers the rest", () => {
    const plan = planFor("0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48");
    const initial = plan.filter((m) => m.trigger === "initial").map((m) => m.id);
    expect(initial).toEqual(["token", "contract_security", "developer_wallets"]);
    expect(plan.find((m) => m.id === "website")?.trigger).toBe("on-discovery");
  });

  it("defers all analysis for ambiguous names", () => {
    const plan = planFor("Some Project");
    expect(plan.filter((m) => m.trigger === "initial")).toHaveLength(0);
    expect(plan[0].reason).toMatch(/Resolve the name/);
  });

  it("never plans a module twice", () => {
    const ids = planFor("https://github.com/a/b").map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
