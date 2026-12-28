/**
 * Standalone worker process: `npm run worker`.
 * Use with DATABASE_URL (shared Postgres). Scale by running more processes;
 * jobs are claimed with FOR UPDATE SKIP LOCKED.
 */
import { startWorker } from "@/lib/jobs/worker";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required for a standalone worker (the embedded database can only be opened by one process).");
  process.exit(1);
}

const worker = startWorker();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    console.log(`[worker] ${signal} received, finishing running jobs...`);
    await worker.stop();
    process.exit(0);
  });
}
