import type { Queryable } from "@/lib/db/client";

import { PLANS, type PlanDefinition, type PlanId } from "./plans";

export type PlanLimits = PlanDefinition["limits"];

/** Plan limits, with admin overrides from system_settings('plan_limits'). */
export async function getPlanLimits(q: Queryable): Promise<Record<PlanId, PlanLimits>> {
  const base = Object.fromEntries(PLANS.map((p) => [p.id, { ...p.limits }])) as Record<PlanId, PlanLimits>;
  const { rows } = await q.query<{ value: Partial<Record<PlanId, Partial<PlanLimits>>> }>("SELECT value FROM system_settings WHERE key='plan_limits'");
  const overrides = rows[0]?.value ?? {};
  for (const id of Object.keys(base) as PlanId[]) Object.assign(base[id], overrides[id] ?? {});
  return base;
}
