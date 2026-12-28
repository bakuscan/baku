/**
 * Background worker. Runs in its own process (`npm run worker`) or inline in
 * the web server when WORKER_MODE=inline (default for the embedded database,
 * which only one process can open).
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { getPlanLimits } from "@/lib/config/limits";
import type { PlanId } from "@/lib/config/plans";
import { dataDir } from "@/lib/db/client";
import { asSystem } from "@/lib/db/context";
import { errorMessage } from "@/lib/modules/base";

import { claimJob, completeJob, enqueue, failJob, recoverStaleJobs, type Job } from "./queue";

export interface WorkerOptions {
  concurrency?: number;
  pollMs?: number;
  schedulerIntervalMs?: number;
}

const KEY = Symbol.for("webaudit.worker");
type G = typeof globalThis & { [KEY]?: { stop: () => Promise<void> } };

async function runJob(job: Job) {
  if (job.type === "investigation" && job.investigation_id) {
    const { runInvestigation } = await import("@/lib/investigation/engine");
    await runInvestigation(job.investigation_id);
  } else if (job.type === "monitor" && job.watchlist_id) {
    const { runMonitor } = await import("@/lib/monitoring/monitor");
    await runMonitor(job.watchlist_id);
  } else {
    throw new Error(`Malformed job ${job.id}`);
  }
}

/** Enqueue monitor checks for watchlist items that are due. */
export async function scheduleMonitors(): Promise<number> {
  return asSystem(async (q) => {
    const { rows } = await q.query<{ id: string }>(
      `SELECT w.id FROM watchlists w
        WHERE (w.last_checked_at IS NULL OR w.last_checked_at < now() - (w.interval_hours || ' hours')::interval)
          AND NOT EXISTS (SELECT 1 FROM investigation_jobs j WHERE j.watchlist_id = w.id AND j.status IN ('queued','running'))
        LIMIT 100`,
    );
    for (const r of rows) await enqueue(q, { type: "monitor", watchlistId: r.id, maxAttempts: 1 });
    return rows.length;
  });
}

/** Deletes finished investigations older than their owner's plan retention, with screenshots. */
export async function purgeExpiredInvestigations(): Promise<number> {
  const removed = await asSystem(async (q) => {
    const limits = await getPlanLimits(q);
    const ids: string[] = [];
    for (const [plan, l] of Object.entries(limits) as [PlanId, (typeof limits)[PlanId]][]) {
      if (l.reportRetentionDays === null) continue;
      const { rows } = await q.query<{ id: string }>(
        `DELETE FROM investigations i
          WHERE i.status IN ('completed','failed','cancelled')
            AND i.created_at < now() - ($2 || ' days')::interval
            AND COALESCE((SELECT s.plan FROM subscriptions s WHERE s.user_id = i.user_id AND (s.current_period_end IS NULL OR s.current_period_end > now())), 'free') = $1
          RETURNING i.id`,
        [plan, String(l.reportRetentionDays)],
      );
      ids.push(...rows.map((r) => r.id));
    }
    return ids;
  });
  // Each investigation has a homepage, a mobile and one shot per crawled page: <id>.jpg, <id>-mobile.jpg, <id>-pN.jpg.
  const dir = path.join(dataDir(), "screenshots");
  const files = removed.length ? await fs.readdir(dir).catch(() => [] as string[]) : [];
  await Promise.all(files.filter((f) => removed.some((id) => f.startsWith(id))).map((f) => fs.rm(path.join(dir, f), { force: true })));
  return removed.length;
}

export function startWorker(opts: WorkerOptions = {}): { stop: () => Promise<void> } {
  const g = globalThis as G;
  if (g[KEY]) return g[KEY];
  const concurrency = opts.concurrency ?? Number(process.env.WORKER_CONCURRENCY ?? 2);
  const pollMs = opts.pollMs ?? 1500;
  const workerId = `${os.hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  const running = new Set<Promise<void>>();
  let stopped = false;

  const log = (msg: string) => console.log(`[worker ${workerId}] ${msg}`);

  const loop = async () => {
    while (!stopped) {
      try {
        while (running.size < concurrency && !stopped) {
          const job = await claimJob(workerId);
          if (!job) break;
          log(`claimed ${job.type} job ${job.id} (attempt ${job.attempts})`);
          const p = runJob(job)
            .then(() => completeJob(job.id))
            .catch(async (e) => {
              const outcome = await failJob(job, errorMessage(e));
              log(`job ${job.id} failed (${outcome}): ${errorMessage(e)}`);
            })
            .finally(() => running.delete(p));
          running.add(p);
        }
      } catch (e) {
        log(`poll error: ${errorMessage(e)}`);
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
  };

  const maintenance = async () => {
    try {
      const recovered = await recoverStaleJobs();
      if (recovered) log(`recovered ${recovered} stale jobs`);
      const scheduled = await scheduleMonitors();
      if (scheduled) log(`scheduled ${scheduled} watchlist checks`);
      const purged = await purgeExpiredInvestigations();
      if (purged) log(`purged ${purged} investigations past retention`);
    } catch (e) {
      log(`maintenance error: ${errorMessage(e)}`);
    }
  };
  const maintenanceTimer = setInterval(maintenance, opts.schedulerIntervalMs ?? 5 * 60_000);
  void maintenance();
  void loop();
  const bot = import("@/lib/community/bot").then((m) => (stopped ? null : m.startBot(log)));
  log(`started (concurrency ${concurrency})`);

  const handle = {
    async stop() {
      stopped = true;
      clearInterval(maintenanceTimer);
      await (await bot)?.stop();
      await Promise.allSettled([...running]);
      delete g[KEY];
    },
  };
  g[KEY] = handle;
  return handle;
}
