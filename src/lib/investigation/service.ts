/**
 * User-facing investigation operations. Every query runs through `asUser`,
 * so Row Level Security enforces ownership in addition to the explicit
 * user_id filters below.
 */
import { randomBytes } from "node:crypto";

import { audit, type SessionUser } from "@/lib/auth/users";
import { getPlanLimits } from "@/lib/config/limits";
import { asSystem, asUser, isUuid } from "@/lib/db/context";
import { cancelJobsFor, enqueue } from "@/lib/jobs/queue";
import type { ScoreResult } from "@/lib/scoring/engine";
import { classifyTarget, type ClassifiedTarget } from "@/lib/targets/classify";

import type { InvestigationResult } from "./types";

export class ServiceError extends Error {
  constructor(
    message: string,
    public readonly code: "invalid" | "limit" | "not_found" | "conflict",
  ) {
    super(message);
  }
}

export type InvestigationStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export interface InvestigationRow {
  id: string;
  user_id: string;
  target_input: string;
  target_kind: ClassifiedTarget["kind"];
  target_normalized: string;
  status: InvestigationStatus;
  progress: number;
  current_stage: string | null;
  error: string | null;
  overall_score: string | null;
  score_label: string | null;
  verdict: string | null;
  coverage: string | null;
  confidence: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
}

const LIST_COLUMNS = `id, user_id, target_input, target_kind, target_normalized, status, progress, current_stage, error,
  overall_score, score_label, verdict, coverage, confidence, created_at, started_at, completed_at`;

export async function createInvestigation(user: SessionUser, input: string, ip?: string | null): Promise<string> {
  const classified = classifyTarget(input);
  if (!classified.ok) throw new ServiceError(classified.error, "invalid");
  const actor = { id: user.id, role: user.role };
  return asUser(actor, async (q) => {
    const limits = (await getPlanLimits(q))[user.plan];
    const { rows: usage } = await q.query<{ month: number; active: number }>(
      `SELECT count(*) FILTER (WHERE created_at >= date_trunc('month', now()))::int AS month,
              count(*) FILTER (WHERE status IN ('queued','running'))::int AS active
         FROM investigations WHERE user_id = $1`,
      [user.id],
    );
    if (limits.investigationsPerMonth !== null && usage[0].month >= limits.investigationsPerMonth) {
      throw new ServiceError(`Your ${user.plan} plan allows ${limits.investigationsPerMonth} investigations per month.`, "limit");
    }
    if (usage[0].active >= limits.concurrentInvestigations) {
      throw new ServiceError(`Your plan allows ${limits.concurrentInvestigations} investigation(s) at a time. Wait for one to finish or cancel it.`, "limit");
    }
    const { rows } = await q.query<{ id: string }>(
      `INSERT INTO investigations (user_id, target_input, target_kind, target_normalized, target) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [user.id, classified.target.input, classified.target.kind, classified.target.normalized, JSON.stringify(classified.target)],
    );
    const id = rows[0].id;
    await enqueue(q, { type: "investigation", investigationId: id });
    await audit(q, { userId: user.id, action: "investigation.create", entityType: "investigation", entityId: id, ip, data: { target: classified.target.normalized } });
    return id;
  });
}

export async function listInvestigations(user: SessionUser, opts: { limit?: number; status?: InvestigationStatus; query?: string } = {}) {
  return asUser({ id: user.id, role: user.role }, async (q) => {
    const params: unknown[] = [user.id];
    let where = "user_id = $1";
    if (opts.status) {
      params.push(opts.status);
      where += ` AND status = $${params.length}`;
    }
    if (opts.query) {
      params.push(`%${opts.query.replace(/[%_]/g, "\\$&")}%`);
      where += ` AND target_normalized ILIKE $${params.length}`;
    }
    params.push(Math.min(opts.limit ?? 50, 200));
    const { rows } = await q.query<InvestigationRow>(`SELECT ${LIST_COLUMNS} FROM investigations WHERE ${where} ORDER BY created_at DESC LIMIT $${params.length}`, params);
    return rows;
  });
}

export async function getInvestigation(user: SessionUser, id: string): Promise<InvestigationRow | null> {
  if (!isUuid(id)) return null;
  return asUser({ id: user.id, role: user.role }, async (q) => {
    const { rows } = await q.query<InvestigationRow>(`SELECT ${LIST_COLUMNS} FROM investigations WHERE id = $1`, [id]);
    return rows[0] ?? null;
  });
}

export interface StepRow {
  seq: number;
  module: string;
  stage: string;
  status: "running" | "completed" | "failed" | "skipped";
  message: string | null;
  detail: unknown;
  started_at: string;
  finished_at: string | null;
}

export async function getSteps(user: SessionUser, id: string, afterSeq = 0): Promise<StepRow[]> {
  if (!isUuid(id)) return [];
  return asUser({ id: user.id, role: user.role }, async (q) => {
    const { rows } = await q.query<StepRow>(
      "SELECT seq, module, stage, status, message, detail, started_at, finished_at FROM investigation_steps WHERE investigation_id=$1 AND seq > $2 ORDER BY seq",
      [id, afterSeq],
    );
    return rows;
  });
}

/** Steps whose status changed after creation (running → done) need re-sending; return all non-activity steps too. */
export async function getStageSteps(user: SessionUser, id: string): Promise<StepRow[]> {
  if (!isUuid(id)) return [];
  return asUser({ id: user.id, role: user.role }, async (q) => {
    const { rows } = await q.query<StepRow>(
      "SELECT seq, module, stage, status, message, detail, started_at, finished_at FROM investigation_steps WHERE investigation_id=$1 AND stage <> 'activity' ORDER BY seq",
      [id],
    );
    return rows;
  });
}

export async function cancelInvestigation(user: SessionUser, id: string, ip?: string | null) {
  if (!isUuid(id)) throw new ServiceError("Not found.", "not_found");
  await asUser({ id: user.id, role: user.role }, async (q) => {
    const { rows } = await q.query<{ status: string }>(
      `UPDATE investigations SET cancel_requested = true,
              status = CASE WHEN status = 'queued' THEN 'cancelled' ELSE status END,
              completed_at = CASE WHEN status = 'queued' THEN now() ELSE completed_at END
        WHERE id = $1 AND user_id = $2 AND status IN ('queued','running') RETURNING status`,
      [id, user.id],
    );
    if (!rows.length) throw new ServiceError("This investigation is not running.", "conflict");
    await audit(q, { userId: user.id, action: "investigation.cancel", entityType: "investigation", entityId: id, ip });
  });
  // Jobs table is not writable by app users; the worker-side update runs as system.
  await asSystem((q) => cancelJobsFor(q, id));
}

export async function deleteInvestigation(user: SessionUser, id: string, ip?: string | null) {
  if (!isUuid(id)) throw new ServiceError("Not found.", "not_found");
  await asUser({ id: user.id, role: user.role }, async (q) => {
    const { rows } = await q.query("DELETE FROM investigations WHERE id=$1 AND user_id=$2 AND status NOT IN ('queued','running') RETURNING id", [id, user.id]);
    if (!rows.length) throw new ServiceError("Investigation not found or still running.", "conflict");
    await audit(q, { userId: user.id, action: "investigation.delete", entityType: "investigation", entityId: id, ip });
  });
}

export interface ReportBundle {
  investigation: InvestigationRow;
  result: InvestigationResult | null;
  score: ScoreResult | null;
  findings: {
    id: string;
    module: string;
    category: string;
    title: string;
    severity: string;
    status: string;
    confidence: string;
    explanation: string;
    recommendation: string | null;
    evidence_ids: string[];
    scam_indicator: boolean;
    created_at: string;
  }[];
  evidence: { id: string; module: string; kind: string; title: string; source_name: string; source_url: string | null; excerpt: string | null; captured_at: string }[];
  steps: StepRow[];
  report: { share_token: string | null; summary: string | null; generated_at: string; version: number } | null;
}

async function loadBundle(q: import("@/lib/db/client").Queryable, id: string): Promise<ReportBundle | null> {
  const { rows } = await q.query<InvestigationRow & { result: InvestigationResult | null }>(`SELECT ${LIST_COLUMNS}, result FROM investigations WHERE id=$1`, [id]);
  const inv = rows[0];
  if (!inv) return null;
  const [findings, evidence, steps, score, report] = await Promise.all([
    q.query<ReportBundle["findings"][number]>(
      `SELECT id, module, category, title, severity, status, confidence, explanation, recommendation, evidence_ids, scam_indicator, created_at FROM findings WHERE investigation_id=$1
       ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 WHEN 'info' THEN 4 ELSE 5 END, confidence DESC`,
      [id],
    ),
    q.query<ReportBundle["evidence"][number]>("SELECT id, module, kind, title, source_name, source_url, excerpt, captured_at FROM evidence WHERE investigation_id=$1 ORDER BY captured_at", [id]),
    q.query<StepRow>("SELECT seq, module, stage, status, message, detail, started_at, finished_at FROM investigation_steps WHERE investigation_id=$1 ORDER BY seq", [id]),
    q.query<{ breakdown: ScoreResult }>("SELECT breakdown FROM scores WHERE investigation_id=$1", [id]),
    q.query<NonNullable<ReportBundle["report"]>>("SELECT share_token, summary, generated_at, version FROM reports WHERE investigation_id=$1", [id]),
  ]);
  const { result, ...investigation } = inv;
  return { investigation, result, score: score.rows[0]?.breakdown ?? null, findings: findings.rows, evidence: evidence.rows, steps: steps.rows, report: report.rows[0] ?? null };
}

export async function getReportBundle(user: SessionUser, id: string): Promise<ReportBundle | null> {
  if (!isUuid(id)) return null;
  return asUser({ id: user.id, role: user.role }, (q) => loadBundle(q, id));
}

/** Public, read-only access through a share token (token compared in SQL; no enumeration). */
export async function getSharedReport(id: string, token: string): Promise<ReportBundle | null> {
  if (!isUuid(id) || !/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  return asSystem(async (q) => {
    const { rows } = await q.query("SELECT 1 FROM reports WHERE investigation_id=$1 AND share_token=$2", [id, token]);
    return rows.length ? loadBundle(q, id) : null;
  });
}

export async function setReportSharing(user: SessionUser, id: string, enabled: boolean): Promise<string | null> {
  if (!isUuid(id)) throw new ServiceError("Not found.", "not_found");
  const token = enabled ? randomBytes(24).toString("base64url") : null;
  return asUser({ id: user.id, role: user.role }, async (q) => {
    const { rows } = await q.query<{ share_token: string | null }>(
      "UPDATE reports SET share_token=$3 WHERE investigation_id=$1 AND user_id=$2 RETURNING share_token",
      [id, user.id, token],
    );
    if (!rows.length) throw new ServiceError("Report not found.", "not_found");
    await audit(q, { userId: user.id, action: enabled ? "report.share" : "report.unshare", entityType: "investigation", entityId: id });
    return rows[0].share_token;
  });
}

export async function usageSummary(user: SessionUser) {
  return asUser({ id: user.id, role: user.role }, async (q) => {
    const limits = (await getPlanLimits(q))[user.plan];
    const { rows } = await q.query<{ month: number; active: number; total: number }>(
      `SELECT count(*) FILTER (WHERE created_at >= date_trunc('month', now()))::int AS month,
              count(*) FILTER (WHERE status IN ('queued','running'))::int AS active, count(*)::int AS total
         FROM investigations WHERE user_id=$1`,
      [user.id],
    );
    return { limits, ...rows[0] };
  });
}
