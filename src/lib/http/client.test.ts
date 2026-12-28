import { describe, expect, it } from "vitest";

import type { SafeFetchResult } from "@/lib/security/safe-fetch";

import { BudgetExceededError, HttpError, createHttpClient, type Fetcher } from "./client";

const res = (status: number, body: string, headers: Record<string, string> = {}): SafeFetchResult => ({
  requestedUrl: "",
  finalUrl: "https://api.test/x",
  status,
  headers,
  redirectChain: [],
  body: new TextEncoder().encode(body),
  truncated: false,
  durationMs: 1,
});

function scripted(responses: SafeFetchResult[]): Fetcher & { calls: number } {
  const f = (async () => {
    f.calls++;
    return responses.shift() ?? res(500, "exhausted");
  }) as unknown as Fetcher & { calls: number };
  f.calls = 0;
  return f;
}

describe("http client", () => {
  it("retries transient failures and records provider health", async () => {
    const fetcher = scripted([res(503, ""), res(200, '{"ok":true}')]);
    const http = createHttpClient({ fetcher });
    expect(await http.getJson("https://api.test/x", { provider: "p", retries: 1 })).toEqual({ ok: true });
    expect(fetcher.calls).toBe(2);
    expect(http.health.get("p")).toMatchObject({ ok: 1, errors: 1 });
  });

  it("honours Retry-After on 429 and reports rate limiting", async () => {
    const fetcher = scripted([res(429, "", { "retry-after": "0.01" }), res(200, "{}")]);
    const http = createHttpClient({ fetcher });
    await http.getJson("https://api.test/x", { provider: "p", retries: 1 });
    expect(http.health.get("p")?.rateLimited).toBe(1);
  });

  it("does not retry client errors", async () => {
    const fetcher = scripted([res(404, "nope")]);
    const http = createHttpClient({ fetcher });
    await expect(http.getJson("https://api.test/x", { provider: "p", retries: 3 })).rejects.toBeInstanceOf(HttpError);
    expect(fetcher.calls).toBe(1);
  });

  it("enforces the per-investigation request budget", async () => {
    const http = createHttpClient({ fetcher: scripted([res(200, "{}"), res(200, "{}"), res(200, "{}")]), budget: 2 });
    await http.getJson("https://api.test/1", { provider: "p" });
    await http.getJson("https://api.test/2", { provider: "p" });
    await expect(http.getJson("https://api.test/3", { provider: "p" })).rejects.toBeInstanceOf(BudgetExceededError);
  });

  it("stops immediately when cancelled", async () => {
    const ac = new AbortController();
    ac.abort(new Error("cancelled"));
    const http = createHttpClient({ fetcher: scripted([res(200, "{}")]), signal: ac.signal });
    await expect(http.getJson("https://api.test/x", { provider: "p" })).rejects.toThrow("cancelled");
  });

  it("rejects invalid JSON with a typed error", async () => {
    const http = createHttpClient({ fetcher: scripted([res(200, "<html>")]) });
    await expect(http.getJson("https://api.test/x", { provider: "p" })).rejects.toThrow(/invalid JSON/);
  });
});
