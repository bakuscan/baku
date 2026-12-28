import { describe, expect, it } from "vitest";

import { INTEGRATIONS, resolveIntegrationStates } from "./registry";

describe("resolveIntegrationStates", () => {
  it("reports missing credentials for providers that require keys", () => {
    const states = resolveIntegrationStates({});
    const x = states.find((s) => s.definition.id === "x")!;
    expect(x.status).toBe("missing_credentials");
    expect(x.missingEnv).toEqual(["X_BEARER_TOKEN"]);
  });

  it("never reports 'connected' from configuration alone", () => {
    const env = Object.fromEntries(INTEGRATIONS.flatMap((i) => [...i.requiredEnv, ...(i.optionalEnv ?? [])]).map((k) => [k, "set"]));
    for (const s of resolveIntegrationStates(env)) {
      expect(s.status).not.toBe("connected");
    }
  });

  it("ignores blank values", () => {
    const states = resolveIntegrationStates({ X_BEARER_TOKEN: "   " });
    expect(states.find((s) => s.definition.id === "x")!.status).toBe("missing_credentials");
  });

  it("uses live observations over configuration", () => {
    const states = resolveIntegrationStates({}, [{ id: "dexscreener", status: "rate_limited", last_checked_at: "", latency_ms: 10, last_error: "HTTP 429" }]);
    expect(states.find((s) => s.definition.id === "dexscreener")!.status).toBe("rate_limited");
    expect(states.find((s) => s.definition.id === "goplus")!.status).toBe("keyless");
  });

  it("never lets a live result mask missing credentials", () => {
    const states = resolveIntegrationStates({}, [{ id: "x", status: "connected", last_checked_at: "", latency_ms: 1, last_error: null }]);
    expect(states.find((s) => s.definition.id === "x")!.status).toBe("missing_credentials");
  });
});
