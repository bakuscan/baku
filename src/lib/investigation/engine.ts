/**
 * Investigation orchestrator (steps 1-7).
 *
 * Only stages that actually execute are recorded in investigation_steps and
 * streamed to the UI. Independent modules run in parallel with per-module
 * timeouts; the whole run has a request budget, an overall timeout and
 * cooperative cancellation.
 */
import "server-only";

import { getLlm } from "@/lib/ai/llm";
import { dataDir } from "@/lib/db/client";
import { asSystem } from "@/lib/db/context";
import { createHttpClient, type HttpClient } from "@/lib/http/client";
import { claimsModule } from "@/lib/modules/claims";
import { correlationModule } from "@/lib/modules/correlation";
import { GraphBuilder, createMemo, errorMessage, type ModuleContext, type SharedState } from "@/lib/modules/base";
import { githubModule } from "@/lib/modules/github";
import { recon } from "@/lib/modules/recon";
import { securityModule } from "@/lib/modules/security";
import { communityModule, xModule } from "@/lib/modules/social";
import { tokenModule } from "@/lib/modules/token";
import { walletsModule } from "@/lib/modules/wallets";
import { websiteModule } from "@/lib/modules/website";
import { safeFetch } from "@/lib/security/safe-fetch";
import { classifyTarget } from "@/lib/targets/classify";

import { MODULE_LABELS, type ModuleId } from "./plan";
import { persistResults } from "./persist";
import { buildSummary, scoreResults } from "./report";
import type { InvestigationResult, ModuleResult } from "./types";

const MODULE_TIMEOUT_MS: Partial<Record<ModuleId, number>> = { website: 360_000, developer_wallets: 150_000 };
const DEFAULT_MODULE_TIMEOUT_MS = 120_000;

export class InvestigationCancelledError extends Error {}

/** Pages and recorded control clicks from the website audit, replayed in the live view. */
function websiteTour(data: unknown) {
  const d = data as {
    pages?: { url: string; shot?: number; ok?: boolean; controls?: { box?: unknown }[]; linkBoxes?: unknown[] }[];
    controls?: { box?: unknown }[];
  } | null;
  return (d?.pages ?? [])
    .filter((p) => p.shot !== undefined)
    .slice(0, 40)
    .map((p) => ({
      url: p.url,
      shot: p.shot,
      ok: p.ok,
      actions: (p.shot === 0 ? d?.controls ?? [] : p.controls ?? []).filter((c) => c.box).slice(0, 8),
      links: (p.linkBoxes ?? []).slice(0, 40),
    }));
}

interface StepRecorder {
  start(module: string, stage: string): Promise<number>;
  finish(seq: number, status: "completed" | "failed" | "skipped", message?: string, detail?: unknown): Promise<void>;
  activity(module: string, message: string): Promise<void>;
  progress(pct: number, stage: string): Promise<void>;
  /** Replaces a running step's detail (interim results for the live view). */
  update(seq: number, detail: unknown): Promise<void>;
}

function stepRecorder(investigationId: string): StepRecorder {
  let seq = 0;
  return {
    async start(module, stage) {
      const s = ++seq;
      await asSystem((q) =>
        q.query("INSERT INTO investigation_steps (investigation_id, seq, module, stage, status) VALUES ($1,$2,$3,$4,'running')", [investigationId, s, module, stage]),
      );
      return s;
    },
    async finish(s, status, message, detail) {
      await asSystem((q) =>
        q.query("UPDATE investigation_steps SET status=$3, message=$4, detail=$5, finished_at=now() WHERE investigation_id=$1 AND seq=$2", [investigationId, s, status, message?.slice(0, 500) ?? null, detail === undefined ? null : JSON.stringify(detail)]),
      );
    },
    async update(s, detail) {
      await asSystem((q) => q.query("UPDATE investigation_steps SET detail=$3 WHERE investigation_id=$1 AND seq=$2 AND status='running'", [investigationId, s, JSON.stringify(detail)]));
    },
    async activity(module, message) {
      const s = ++seq;
      await asSystem((q) =>
        q.query("INSERT INTO investigation_steps (investigation_id, seq, module, stage, status, message, finished_at) VALUES ($1,$2,$3,'activity','completed',$4, now())", [investigationId, s, module, message.slice(0, 300)]),
      );
    },
    async progress(pct, stage) {
      await asSystem((q) => q.query("UPDATE investigations SET progress=GREATEST(progress,$2), current_stage=$3 WHERE id=$1", [investigationId, Math.round(pct), stage]));
    },
  };
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

function failedResult(module: ModuleId, err: unknown): ModuleResult {
  const now = new Date().toISOString();
  return { module, status: "failed", summary: `Failed: ${errorMessage(err)}`, data: null, evidence: [], findings: [], components: [], limitations: [`${MODULE_LABELS[module]} failed: ${errorMessage(err)}`], startedAt: now, finishedAt: now };
}

export interface RunOptions {
  signal?: AbortSignal;
  /** Injected for tests; defaults to the SSRF-guarded client. */
  http?: HttpClient;
  /** Marks results as TEST DATA (required whenever `http` serves fixtures). */
  testData?: boolean;
}

export async function runInvestigation(investigationId: string, opts: RunOptions = {}): Promise<void> {
  const started = Date.now();
  const inv = await asSystem(async (q) => {
    const { rows } = await q.query<{ target_input: string; status: string; cancel_requested: boolean }>(
      "UPDATE investigations SET status='running', started_at=COALESCE(started_at, now()), error=NULL WHERE id=$1 AND status IN ('queued','running') RETURNING target_input, status, cancel_requested",
      [investigationId],
    );
    return rows[0];
  });
  if (!inv) return; // cancelled or already finished

  const controller = new AbortController();
  const overall = Number(process.env.INVESTIGATION_TIMEOUT_MS ?? 600_000);
  const timeout = setTimeout(() => controller.abort(new Error("Investigation exceeded its time limit.")), overall);
  opts.signal?.addEventListener("abort", () => controller.abort(opts.signal!.reason));
  // Poll for user cancellation.
  const cancelPoll = setInterval(async () => {
    try {
      const { rows } = await asSystem((q) => q.query<{ cancel_requested: boolean }>("SELECT cancel_requested FROM investigations WHERE id=$1", [investigationId]));
      if (rows[0]?.cancel_requested) controller.abort(new InvestigationCancelledError("Cancelled by user."));
    } catch {
      // transient DB errors: try again next tick
    }
  }, 2000);

  const steps = stepRecorder(investigationId);
  const http =
    opts.http ??
    createHttpClient({
      fetcher: (url, o) => safeFetch(url, { ...o, signal: controller.signal }),
      budget: Number(process.env.INVESTIGATION_REQUEST_BUDGET ?? 400),
      signal: controller.signal,
    });
  const results: InvestigationResult["modules"] = {};
  const shared: SharedState = {};
  const graph = new GraphBuilder();
  const llm = getLlm();
  let currentModule = "engine";
  const memo = createMemo();

  const ctxFor = (module: ModuleId): ModuleContext => ({
    investigationId,
    target: null as never, // set after validation
    http,
    signal: controller.signal,
    graph,
    results,
    shared,
    llm,
    dataDir: dataDir(),
    log: (message) => steps.activity(module, message),
    memo,
  });

  try {
    // ---- 1. validation
    let seq = await steps.start("validation", "Validating target");
    const classified = classifyTarget(inv.target_input);
    if (!classified.ok) {
      await steps.finish(seq, "failed", classified.error);
      throw new Error(classified.error);
    }
    const target = classified.target;
    await steps.finish(seq, "completed", `Recognised as ${target.kind.replace("_", " ")}: ${target.normalized}`);
    await steps.progress(5, "Validating target");
    const ctx = (m: ModuleId) => ({ ...ctxFor(m), target });

    // ---- 2-3. reconnaissance & discovery
    currentModule = "recon";
    seq = await steps.start("recon", "Reconnaissance & auto-discovery");
    await steps.progress(8, "Reconnaissance");
    const { result: reconResult, candidates } = await withTimeout(recon(ctx("recon")), 150_000, "Reconnaissance");
    results.recon = reconResult;
    await steps.finish(seq, "completed", reconResult.summary, { nodes: graph.toJSON().nodes.map((n) => ({ type: n.type, label: n.label, confidence: n.confidence })) });
    await steps.progress(20, "Planning");

    // ---- 4. planning (based on what was actually discovered)
    const runnable = (): ModuleId[] => {
      const m: ModuleId[] = [];
      if (shared.website) m.push("website");
      if (graph.byType("x").length) m.push("social_x");
      if (graph.byType("github_owner").length || graph.byType("github_repo").length) m.push("github");
      if (graph.byType("telegram").length || graph.byType("discord").length) m.push("community");
      if (shared.token) m.push("token", "contract_security", "developer_wallets");
      return m;
    };
    const plan = runnable();
    seq = await steps.start("planning", "Planning investigation");
    await steps.finish(seq, "completed", plan.length ? `Selected: ${plan.map((m) => MODULE_LABELS[m]).join(", ")}` : "No analysable assets were discovered", { modules: plan });

    // ---- 5. parallel modules
    const implementations: Partial<Record<ModuleId, (c: ModuleContext) => Promise<ModuleResult>>> = {
      website: websiteModule,
      social_x: xModule,
      github: githubModule,
      community: communityModule,
      token: tokenModule,
      contract_security: securityModule,
      developer_wallets: walletsModule,
    };
    const done = new Set<ModuleId>();
    let completed = 0;
    const runModule = async (m: ModuleId) => {
      if (done.has(m)) return;
      done.add(m);
      controller.signal.throwIfAborted();
      const s = await steps.start(m, MODULE_LABELS[m]);
      try {
        const progress = (detail: unknown) => void steps.update(s, detail).catch(() => {});
        const r = await withTimeout(implementations[m]!({ ...ctx(m), progress }), MODULE_TIMEOUT_MS[m] ?? DEFAULT_MODULE_TIMEOUT_MS, MODULE_LABELS[m]);
        results[m] = r;
        await steps.finish(s, r.status === "failed" ? "failed" : r.status === "skipped" ? "skipped" : "completed", r.summary, {
          findings: r.findings.length,
          evidence: r.evidence.length,
          limitations: r.limitations.slice(0, 5),
          // Recorded control clicks, replayed over the screenshot in the live view.
          ...(m === "website" ? { tour: websiteTour(r.data) } : {}),
        });
      } catch (e) {
        if (controller.signal.aborted) throw controller.signal.reason;
        results[m] = failedResult(m, e);
        await steps.finish(s, "failed", errorMessage(e));
      }
      completed++;
      await steps.progress(20 + Math.min(60, (completed / Math.max(plan.length, 1)) * 60), MODULE_LABELS[m]);
    };

    const onChain = shared.token
      ? (async () => {
          await Promise.all([runModule("token"), runModule("contract_security")]);
          await runModule("developer_wallets");
        })()
      : Promise.resolve();
    await Promise.all([...plan.filter((m) => !["token", "contract_security", "developer_wallets"].includes(m)).map(runModule), onChain]);

    // Late discovery: accounts found only after JavaScript rendering.
    const late = runnable().filter((m) => !done.has(m));
    if (late.length) {
      await steps.activity("planning", `Newly discovered assets; adding: ${late.map((m) => MODULE_LABELS[m]).join(", ")}`);
      await Promise.all(late.map(runModule));
    }

    // ---- claims & correlation
    controller.signal.throwIfAborted();
    currentModule = "claims";
    seq = await steps.start("claims", MODULE_LABELS.claims);
    try {
      results.claims = await withTimeout(claimsModule(ctx("claims")), 150_000, "Claim verification");
      await steps.finish(seq, results.claims.status === "skipped" ? "skipped" : "completed", results.claims.summary);
    } catch (e) {
      if (controller.signal.aborted) throw controller.signal.reason;
      results.claims = failedResult("claims", e);
      await steps.finish(seq, "failed", errorMessage(e));
    }
    await steps.progress(85, "Correlating evidence");

    currentModule = "correlation";
    seq = await steps.start("correlation", MODULE_LABELS.correlation);
    results.correlation = await correlationModule(ctx("correlation"));
    await steps.finish(seq, "completed", results.correlation.summary);
    await steps.progress(90, "Scoring");

    // ---- 7. scoring & report
    currentModule = "report";
    seq = await steps.start("report", "Scoring & generating report");
    const score = scoreResults(results);
    const result: InvestigationResult = {
      target,
      graph: graph.toJSON(),
      modules: results,
      limitations: Object.values(results).flatMap((r) => r?.limitations ?? []),
      candidates: candidates.length ? candidates : undefined,
      requestCount: http.requestCount,
      durationMs: Date.now() - started,
      testData: opts.testData || undefined,
    };
    const summary = await buildSummary(result, score, llm, controller.signal);
    result.summary = summary.text;
    result.summarySource = summary.source;
    await persistResults(investigationId, result, score, http.health);
    await steps.finish(seq, "completed", `${score.verdict} · ${score.overall ?? "—"}/100 · ${Math.round(score.coverage * 100)}% coverage`);
  } catch (e) {
    const cancelled = e instanceof InvestigationCancelledError || controller.signal.reason instanceof InvestigationCancelledError;
    await asSystem(async (q) => {
      await q.query("UPDATE investigations SET status=$2, error=$3, completed_at=now(), current_stage=NULL WHERE id=$1", [
        investigationId,
        cancelled ? "cancelled" : "failed",
        cancelled ? null : `${currentModule}: ${errorMessage(e)}`,
      ]);
      await q.query("UPDATE investigation_steps SET status='failed', finished_at=now(), message=COALESCE(message, $2) WHERE investigation_id=$1 AND status='running'", [investigationId, cancelled ? "Cancelled" : errorMessage(e)]);
      if (!cancelled) await q.query("INSERT INTO error_logs (source, message, context) VALUES ('investigation', $1, $2)", [errorMessage(e), JSON.stringify({ investigationId, module: currentModule })]);
    });
    if (!cancelled) throw e;
  } finally {
    clearTimeout(timeout);
    clearInterval(cancelPoll);
  }
}
