import "server-only";

import { connection } from "next/server";

import { asSystem } from "@/lib/db/context";

import { resolveIntegrationStates, type IntegrationState, type LiveHealth } from "./registry";

/**
 * Integration states for the current runtime environment. Reads env at
 * request time (not build time) and exposes only variable *names*, never values.
 */
export async function getIntegrationStates(): Promise<IntegrationState[]> {
  await connection();
  const live = await asSystem((q) => q.query<LiveHealth>("SELECT id, status, last_checked_at, latency_ms, last_error FROM api_integrations"))
    .then((r) => r.rows)
    .catch(() => [] as LiveHealth[]);
  return resolveIntegrationStates(process.env, live);
}
