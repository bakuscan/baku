/**
 * Postgres-backed job queue.
 *
 * Claims use `FOR UPDATE SKIP LOCKED`, so any number of worker processes can
 * share the table safely. Jobs stuck in `running` past the stale timeout
 * (a crashed worker) are returned to the queue. Failed jobs retry with
 * exponential backoff up to max_attempts.
 */
import type { Queryable } from "@/lib/db/client";
import { asSystem } from "@/lib/db/context";

export interface Job {
  id: string;
  type: "investigation" | "monitor";
  investigation_id: string | null;
  watchlist_id: string | null;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
}

export async function enqueue(
  q: Queryable,
  job: { type: Job["type"]; investigationId?: string; watchlistId?: string; payload?: Record<string, unknown>; runAfter?: Date; maxAttempts?: number },
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO investigation_jobs (type, investigation_id, watchlist_id, payload, run_after, max_attempts)
     VALUES ($1,$2,$3,$4,COALESCE($5, now()),$6) RETURNING id`,
    [job.type, job.investigationId ?? null, job.watchlistId ?? null, JSON.stringify(job.payload ?? {}), job.runAfter ?? null, job.maxAttempts ?? 2],
  );
  return rows[0].id;
}

export async function claimJob(workerId: string): Promise<Job | null> {
  return asSystem(async (q) => {
    const { rows } = await q.query<Job>(
      `UPDATE investigation_jobs SET status='running', locked_at=now(), locked_by=$1, attempts=attempts+1
        WHERE id = (
          SELECT id FROM investigation_jobs
           WHERE status='queued' AND run_after <= now()
           ORDER BY run_after, created_at
           FOR UPDATE SKIP LOCKED
           LIMIT 1)
        RETURNING id, type, investigation_id, watchlist_id, payload, attempts, max_attempts`,
      [workerId],
    );
    return rows[0] ?? null;
  });
}

export async function completeJob(id: string) {
  await asSystem((q) => q.query("UPDATE investigation_jobs SET status='completed', locked_at=NULL, last_error=NULL WHERE id=$1", [id]));
}

export async function failJob(job: Job, error: string): Promise<"retrying" | "failed"> {
  const retry = job.attempts < job.max_attempts;
  await asSystem((q) =>
    q.query(
      `UPDATE investigation_jobs SET status=$2, locked_at=NULL, last_error=$3,
         run_after = CASE WHEN $2 = 'queued' THEN now() + ($4 || ' seconds')::interval ELSE run_after END
       WHERE id=$1`,
      [job.id, retry ? "queued" : "failed", error.slice(0, 1000), String(30 * 2 ** job.attempts)],
    ),
  );
  return retry ? "retrying" : "failed";
}

export async function cancelJobsFor(q: Queryable, investigationId: string) {
  await q.query("UPDATE investigation_jobs SET status='cancelled', locked_at=NULL WHERE investigation_id=$1 AND status='queued'", [investigationId]);
}

/** Return jobs abandoned by crashed workers to the queue. */
export async function recoverStaleJobs(staleMinutes = 20): Promise<number> {
  return asSystem(async (q) => {
    const { rows } = await q.query<{ id: string }>(
      `UPDATE investigation_jobs SET status='queued', locked_at=NULL, locked_by=NULL, last_error='Recovered after worker timeout'
        WHERE status='running' AND locked_at < now() - ($1 || ' minutes')::interval RETURNING id`,
      [String(staleMinutes)],
    );
    return rows.length;
  });
}
