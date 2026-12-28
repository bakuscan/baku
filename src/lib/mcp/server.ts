/**
 * Baku's MCP server: a JSON-RPC 2.0 handler for the Streamable HTTP
 * transport (stateless; every response is plain JSON). Agents call it with an
 * API key and get four tools: start a scan, follow it, read its report and
 * list past scans. Framework-independent; the service calls are injected so it
 * can be tested without a database.
 */
import type { SessionUser } from "@/lib/auth/users";
import type {
  InvestigationRow,
  ReportBundle,
} from "@/lib/investigation/service";

export const MCP_PROTOCOL_VERSIONS = [
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;
export const SERVER_INFO = {
  name: "baku",
  title: "Baku",
  version: "0.1.0",
} as const;

export interface McpDeps {
  createInvestigation(user: SessionUser, target: string): Promise<string>;
  getInvestigation(
    user: SessionUser,
    id: string,
  ): Promise<InvestigationRow | null>;
  getReportBundle(user: SessionUser, id: string): Promise<ReportBundle | null>;
  listInvestigations(
    user: SessionUser,
    opts: { limit?: number },
  ): Promise<InvestigationRow[]>;
  /** Absolute base URL for links back to the app, e.g. https://baku.app */
  baseUrl: string;
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
interface Request {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}
export interface Response {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: Json };
}

const ok = (id: Request["id"], result: unknown): Response => ({
  jsonrpc: "2.0",
  id: id ?? null,
  result,
});
const fail = (id: Request["id"], code: number, message: string): Response => ({
  jsonrpc: "2.0",
  id: id ?? null,
  error: { code, message },
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const TOOLS = [
  {
    name: "scan_target",
    title: "Scan a project",
    description:
      "Start a Baku investigation of a crypto project. Accepts a website URL, an X profile or post, a GitHub repository, a contract address (EVM chains or Solana), a $SYMBOL or a project name. Returns an investigation id; scans take about one to four minutes, so poll get_investigation until status is completed, then call get_report. Counts toward the account's monthly scan limit.",
    inputSchema: {
      type: "object",
      properties: {
        target: {
          type: "string",
          description:
            "What to investigate, e.g. https://example.com or 0x1f98…F984",
          maxLength: 1024,
        },
      },
      required: ["target"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
  },
  {
    name: "get_investigation",
    title: "Check a scan",
    description:
      "Status and progress of an investigation (queued, running, completed, failed, cancelled), with the verdict and score once it has completed.",
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "Investigation id returned by scan_target",
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "get_report",
    title: "Read a report",
    description:
      "The finished report: verdict, overall score out of 100, coverage, confidence, the summary, and the findings (red flags and positive signals) with their severity and explanation. Scores are analytical indicators, not investment advice.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Investigation id" },
        max_findings: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          default: 15,
          description: "How many findings to include, most severe first",
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "list_investigations",
    title: "List scans",
    description:
      "The account's most recent investigations, newest first, with status, verdict and score.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 50, default: 10 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
] as const;

const INSTRUCTIONS =
  "Baku investigates crypto projects: it opens every page of the website, tests Connect wallet and Google sign-in, and checks the contract, liquidity, holders, developer wallets, GitHub and socials. Start with scan_target, poll get_investigation every 15 to 30 seconds until status is completed, then read get_report. Treat scores as analytical indicators, not investment advice.";

function brief(inv: InvestigationRow, baseUrl: string) {
  return {
    id: inv.id,
    target: inv.target_normalized,
    kind: inv.target_kind,
    status: inv.status,
    progress: inv.progress,
    stage: inv.current_stage,
    verdict: inv.verdict,
    score: inv.overall_score === null ? null : Number(inv.overall_score),
    error: inv.error,
    created_at: inv.created_at,
    url: `${baseUrl}${inv.status === "completed" ? "/report/" : "/scan/"}${inv.id}`,
  };
}

/** Text plus structured content, as MCP tool results carry both. */
function toolResult(
  structured: Record<string, unknown>,
  text: string,
  isError = false,
) {
  return {
    content: [{ type: "text", text }],
    structuredContent: structured,
    isError,
  };
}

async function callTool(
  user: SessionUser,
  deps: McpDeps,
  name: string,
  args: Record<string, unknown>,
) {
  switch (name) {
    case "scan_target": {
      const target = typeof args.target === "string" ? args.target.trim() : "";
      if (!target || target.length > 1024)
        return toolResult(
          { error: "target is required" },
          "Give a target: a website, X profile, GitHub repo, contract address, $SYMBOL or project name.",
          true,
        );
      try {
        const id = await deps.createInvestigation(user, target);
        const data = {
          id,
          status: "queued",
          url: `${deps.baseUrl}/scan/${id}`,
        };
        return toolResult(
          data,
          `Investigation ${id} started for ${target}. Poll get_investigation with this id; it usually finishes in one to four minutes. Live view: ${data.url}`,
        );
      } catch (e) {
        const message =
          e instanceof Error ? e.message : "Could not start the investigation.";
        return toolResult({ error: message }, message, true);
      }
    }
    case "get_investigation": {
      const id = String(args.id ?? "");
      const inv = UUID.test(id) ? await deps.getInvestigation(user, id) : null;
      if (!inv)
        return toolResult(
          { error: "not found" },
          `No investigation ${id} on this account.`,
          true,
        );
      const b = brief(inv, deps.baseUrl);
      const text =
        inv.status === "completed"
          ? `Completed: ${inv.verdict ?? "no verdict"}${b.score !== null ? `, score ${b.score.toFixed(0)}/100` : ""}. Call get_report for the findings.`
          : inv.status === "failed" || inv.status === "cancelled"
            ? `The investigation ${inv.status}${inv.error ? `: ${inv.error}` : "."}`
            : `${inv.status}, ${inv.progress}%${inv.current_stage ? ` (${inv.current_stage})` : ""}. Check again in 15 to 30 seconds.`;
      return toolResult(b, text);
    }
    case "get_report": {
      const id = String(args.id ?? "");
      const max = Math.min(
        50,
        Math.max(1, Number(args.max_findings ?? 15) || 15),
      );
      const bundle = UUID.test(id)
        ? await deps.getReportBundle(user, id)
        : null;
      if (!bundle)
        return toolResult(
          { error: "not found" },
          `No investigation ${id} on this account.`,
          true,
        );
      const inv = bundle.investigation;
      if (inv.status !== "completed" || !bundle.score) {
        return toolResult(
          brief(inv, deps.baseUrl),
          `The report is not ready: the investigation is ${inv.status} (${inv.progress}%). Poll get_investigation first.`,
          true,
        );
      }
      const s = bundle.score;
      const findings = bundle.findings
        .slice(0, max)
        .map((f) => ({
          severity: f.severity,
          title: f.title,
          explanation: f.explanation,
          recommendation: f.recommendation,
          module: f.module,
          confidence: f.confidence,
        }));
      const data = {
        id: inv.id,
        target: inv.target_normalized,
        verdict: s.verdict,
        score: s.overall,
        label: s.label,
        coverage: s.coverage,
        confidence: s.confidence,
        summary: bundle.report?.summary ?? null,
        findings,
        findings_total: bundle.findings.length,
        url: `${deps.baseUrl}/report/${inv.id}`,
        disclaimer:
          "Scores are analytical indicators, not investment advice or a guarantee of safety.",
      };
      const lines = [
        `${inv.target_normalized}: ${s.verdict}${s.overall !== null ? `, ${Math.round(s.overall)}/100 (${s.label})` : ""}; coverage ${Math.round(s.coverage * 100)}%, confidence ${Math.round(s.confidence * 100)}%.`,
        bundle.report?.summary ? `Summary: ${bundle.report.summary}` : null,
        findings.length ? "Findings:" : "No findings.",
        ...findings.map(
          (f) => `- [${f.severity}] ${f.title}: ${f.explanation}`,
        ),
        `Full report: ${data.url}`,
        data.disclaimer,
      ].filter(Boolean);
      return toolResult(data, lines.join("\n"));
    }
    case "list_investigations": {
      const limit = Math.min(50, Math.max(1, Number(args.limit ?? 10) || 10));
      const rows = await deps.listInvestigations(user, { limit });
      const items = rows.map((r) => brief(r, deps.baseUrl));
      const text = items.length
        ? items
            .map(
              (i) =>
                `- ${i.id} ${i.target}: ${i.status}${i.verdict ? `, ${i.verdict}` : ""}${i.score !== null ? ` ${i.score.toFixed(0)}/100` : ""}`,
            )
            .join("\n")
        : "No investigations yet. Start one with scan_target.";
      return toolResult({ investigations: items }, text);
    }
    default:
      return null;
  }
}

/** Handles one JSON-RPC message; returns null for notifications (no response). */
export async function handleMessage(
  message: unknown,
  user: SessionUser,
  deps: McpDeps,
): Promise<Response | null> {
  const req = message as Request;
  if (
    !req ||
    typeof req !== "object" ||
    req.jsonrpc !== "2.0" ||
    typeof req.method !== "string"
  ) {
    return fail(null, -32600, "Invalid request");
  }
  const isNotification = req.id === undefined;
  const params = (
    req.params && typeof req.params === "object" ? req.params : {}
  ) as Record<string, unknown>;
  switch (req.method) {
    case "initialize": {
      const requested = String(params.protocolVersion ?? "");
      const protocolVersion = (
        MCP_PROTOCOL_VERSIONS as readonly string[]
      ).includes(requested)
        ? requested
        : MCP_PROTOCOL_VERSIONS[0];
      return ok(req.id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return isNotification ? null : ok(req.id, {});
    case "tools/list":
      return ok(req.id, { tools: TOOLS });
    case "tools/call": {
      const name = String(params.name ?? "");
      const args = (
        params.arguments && typeof params.arguments === "object"
          ? params.arguments
          : {}
      ) as Record<string, unknown>;
      const result = await callTool(user, deps, name, args);
      return result
        ? ok(req.id, result)
        : fail(req.id, -32602, `Unknown tool: ${name}`);
    }
    default:
      if (req.method.startsWith("notifications/")) return null;
      return isNotification
        ? null
        : fail(req.id, -32601, `Method not found: ${req.method}`);
  }
}
