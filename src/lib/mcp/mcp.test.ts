import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createApiKey,
  getUserByApiKey,
  listApiKeys,
  looksLikeApiKey,
  revokeApiKey,
} from "@/lib/auth/api-keys";
import type { SessionUser } from "@/lib/auth/users";
import type { Database } from "@/lib/db/client";
import type {
  InvestigationRow,
  ReportBundle,
} from "@/lib/investigation/service";

import { freshDb, insertUser } from "../../../tests/db";
import { TOOLS, handleMessage, type McpDeps } from "./server";

let db: Database;
let userId: string;
beforeAll(async () => {
  db = await freshDb();
  userId = await insertUser(db, "agent-owner@example.com");
  await db.query(
    "UPDATE users SET wallet_address='0x00000000000000000000000000000000000000aa' WHERE id=$1",
    [userId],
  );
}, 30_000);
afterAll(async () => db.close());

describe("API keys", () => {
  it("creates a key that resolves to its owner, stores only a hash, and stops working once revoked", async () => {
    const { id, key } = await createApiKey(userId, "Claude Code");
    expect(looksLikeApiKey(key)).toBe(true);
    const stored = await db.query<{ key_hash: string }>(
      "SELECT key_hash FROM api_keys WHERE id=$1",
      [id],
    );
    expect(stored.rows[0].key_hash).not.toContain(key);

    const user = await getUserByApiKey(key);
    expect(user).toMatchObject({ id: userId, plan: "free" });
    expect((await listApiKeys(userId)).map((k) => k.name)).toEqual([
      "Claude Code",
    ]);

    expect(await revokeApiKey(userId, id)).toBe(true);
    expect(await getUserByApiKey(key)).toBeNull();
    expect(await listApiKeys(userId)).toEqual([]);
  });

  it("rejects malformed and unknown keys", async () => {
    expect(await getUserByApiKey("nope")).toBeNull();
    expect(await getUserByApiKey(`cpk_${"a".repeat(43)}`)).toBeNull();
  });

  it("only the owner can revoke a key", async () => {
    const other = await insertUser(db, "someone-else@example.com");
    const { id } = await createApiKey(userId, "Laptop");
    expect(await revokeApiKey(other, id)).toBe(false);
  });
});

// ---------------------------------------------------------------- the MCP handler, with fake services

const user: SessionUser = {
  id: "u1",
  wallet: "0x00000000000000000000000000000000000000aa",
  role: "user",
  displayName: null,
  plan: "free",
};
const ID = "11111111-1111-4111-8111-111111111111";
const row = (over: Partial<InvestigationRow> = {}): InvestigationRow =>
  ({
    id: ID,
    user_id: "u1",
    target_input: "https://example.com",
    target_kind: "website",
    target_normalized: "https://example.com",
    status: "completed",
    progress: 100,
    current_stage: "Done",
    error: null,
    overall_score: "68.2",
    score_label: "Moderate",
    verdict: "PARTLY REAL",
    coverage: "0.55",
    confidence: "0.54",
    created_at: "2026-12-20T00:00:00Z",
    started_at: null,
    completed_at: null,
    ...over,
  }) as InvestigationRow;

const deps = (over: Partial<McpDeps> = {}): McpDeps => ({
  createInvestigation: async () => ID,
  getInvestigation: async (_u, id) => (id === ID ? row() : null),
  getReportBundle: async (_u, id) =>
    id === ID
      ? ({
          investigation: row(),
          result: null,
          score: {
            overall: 68.2,
            label: "Moderate",
            coverage: 0.55,
            confidence: 0.54,
            verdict: "PARTLY REAL",
            verdictReasons: [],
            categories: [],
            subScores: [],
            warnings: [],
          },
          findings: [
            {
              id: "f1",
              module: "website",
              category: "website",
              title: "Google sign-in is broken",
              severity: "medium",
              status: "verified",
              confidence: 0.85,
              explanation: "invalid_client",
              recommendation: null,
              evidence_ids: [],
              scam_indicator: false,
              created_at: "",
            },
          ],
          evidence: [],
          steps: [],
          report: {
            share_token: null,
            summary: "A mixed picture.",
            generated_at: "",
            version: 1,
          },
        } as unknown as ReportBundle)
      : null,
  listInvestigations: async () => [row()],
  baseUrl: "https://baku.test",
  ...over,
});

const call = (method: string, params?: Record<string, unknown>, d = deps()) =>
  handleMessage({ jsonrpc: "2.0", id: 1, method, params }, user, d);

describe("MCP handler", () => {
  it("negotiates the protocol and lists the four tools", async () => {
    const init = (await call("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "t", version: "1" },
    }))!;
    expect(init.result).toMatchObject({
      protocolVersion: "2025-06-18",
      serverInfo: { name: "baku" },
      capabilities: { tools: {} },
    });
    const fallback = (await call("initialize", {
      protocolVersion: "1999-01-01",
    }))!;
    expect(
      (fallback.result as { protocolVersion: string }).protocolVersion,
    ).toBe("2025-06-18");
    const list = (await call("tools/list"))!;
    expect(
      (list.result as { tools: { name: string }[] }).tools.map((t) => t.name),
    ).toEqual(TOOLS.map((t) => t.name));
  });

  it("starts a scan and reports its status", async () => {
    const started = (await call("tools/call", {
      name: "scan_target",
      arguments: { target: "https://example.com" },
    }))!;
    expect(started.result).toMatchObject({
      isError: false,
      structuredContent: { id: ID, url: `https://baku.test/scan/${ID}` },
    });
    const status = (await call("tools/call", {
      name: "get_investigation",
      arguments: { id: ID },
    }))!;
    expect(status.result).toMatchObject({
      structuredContent: {
        status: "completed",
        verdict: "PARTLY REAL",
        score: 68.2,
      },
    });
  });

  it("returns the report with findings, and errors for unknown ids", async () => {
    const report = (await call("tools/call", {
      name: "get_report",
      arguments: { id: ID },
    }))!;
    const r = report.result as {
      structuredContent: { verdict: string; findings: { title: string }[] };
      content: { text: string }[];
    };
    expect(r.structuredContent.verdict).toBe("PARTLY REAL");
    expect(r.structuredContent.findings[0].title).toBe(
      "Google sign-in is broken",
    );
    expect(r.content[0].text).toContain("not investment advice");
    const missing = (await call("tools/call", {
      name: "get_report",
      arguments: { id: "not-a-uuid" },
    }))!;
    expect(missing.result).toMatchObject({ isError: true });
  });

  it("surfaces service errors (like the monthly limit) as tool errors", async () => {
    const d = deps({
      createInvestigation: async () => {
        throw new Error("Monthly limit reached.");
      },
    });
    const r = (await call(
      "tools/call",
      { name: "scan_target", arguments: { target: "x.com/foo" } },
      d,
    ))!;
    expect(r.result).toMatchObject({
      isError: true,
      structuredContent: { error: "Monthly limit reached." },
    });
  });

  it("follows JSON-RPC rules for notifications, unknown methods and unknown tools", async () => {
    expect(
      await handleMessage(
        { jsonrpc: "2.0", method: "notifications/initialized" },
        user,
        deps(),
      ),
    ).toBeNull();
    expect((await call("resources/list"))!.error?.code).toBe(-32601);
    expect((await call("tools/call", { name: "nope" }))!.error?.code).toBe(
      -32602,
    );
    expect(
      (await handleMessage({ hello: "world" }, user, deps()))!.error?.code,
    ).toBe(-32600);
  });
});
