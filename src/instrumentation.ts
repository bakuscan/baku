import type { Instrumentation } from "next";

/**
 * Starts the background worker inside the web server when WORKER_MODE=inline
 * (the default with the embedded database, which only one process may open).
 * With DATABASE_URL set, run workers separately: `npm run worker`.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  // Open the database outside any request context (see lib/db/client.ts).
  const { captureRootContext, getDb } = await import("@/lib/db/client");
  captureRootContext();
  await getDb();
  const mode = process.env.WORKER_MODE?.trim() || (process.env.DATABASE_URL ? "external" : "inline");
  if (mode !== "inline") return;
  const { startWorker } = await import("@/lib/jobs/worker");
  startWorker();
}

export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  const message = err instanceof Error ? err.message : String(err);
  const digest = typeof err === "object" && err !== null && "digest" in err ? String(err.digest) : undefined;
  console.error(JSON.stringify({ level: "error", source: "request", message, digest, path: request.path, method: request.method, route: context.routePath }));
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { asSystem } = await import("@/lib/db/context");
    await asSystem((q) =>
      q.query("INSERT INTO error_logs (source, message, context) VALUES ('request', $1, $2)", [
        message.slice(0, 2000),
        JSON.stringify({ digest, path: request.path, method: request.method, route: context.routePath, kind: context.routeType }),
      ]),
    );
  } catch {
    // never let error reporting throw
  }
};
