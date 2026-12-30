"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireUser } from "@/lib/auth/server";
import { audit } from "@/lib/auth/users";
import { PLANS, type PlanId } from "@/lib/config/plans";
import { asSystem, asUser, isUuid } from "@/lib/db/context";
import { hideCommunityCall } from "@/lib/community/bot";
import { createHttpClient } from "@/lib/http/client";
import { errorMessage } from "@/lib/modules/base";
import { INTEGRATIONS } from "@/lib/integrations/registry";
import { recordClaimPayout } from "@/lib/payments/claims";
import { PaymentError, recordBurn } from "@/lib/payments/service";
import { safeFetch } from "@/lib/security/safe-fetch";

import type { ActionState } from "./actions";

async function requireAdmin() {
  const user = await requireUser("/admin");
  if (user.role !== "admin") throw new Error("Forbidden");
  return user;
}

export async function setUserPlanAction(userId: string, plan: PlanId): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!isUuid(userId) || !PLANS.some((p) => p.id === plan)) return { error: "Invalid request." };
  await asUser({ id: admin.id, role: "admin" }, async (q) => {
    await q.query(
      "INSERT INTO subscriptions (user_id, plan, provider) VALUES ($1,$2,'manual') ON CONFLICT (user_id) DO UPDATE SET plan=EXCLUDED.plan, provider='manual', status='active', current_period_end=NULL",
      [userId, plan],
    );
  });
  await asSystem((q) => audit(q, { userId: admin.id, action: "admin.set_plan", entityType: "user", entityId: userId, data: { plan } }));
  revalidatePath("/admin");
  return { ok: `Plan set to ${plan}.` };
}

export async function setUserRoleAction(userId: string, role: "user" | "admin"): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!isUuid(userId) || !["user", "admin"].includes(role)) return { error: "Invalid request." };
  if (userId === admin.id && role !== "admin") return { error: "You can't remove your own admin role." };
  await asSystem(async (q) => {
    await q.query("UPDATE users SET role=$2 WHERE id=$1", [userId, role]);
    await audit(q, { userId: admin.id, action: "admin.set_role", entityType: "user", entityId: userId, data: { role } });
  });
  revalidatePath("/admin");
  return { ok: `Role set to ${role}.` };
}

export async function setUserDisabledAction(userId: string, disabled: boolean): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!isUuid(userId) || userId === admin.id) return { error: "Invalid request." };
  await asSystem(async (q) => {
    await q.query("UPDATE users SET disabled_at = CASE WHEN $2 THEN now() ELSE NULL END WHERE id=$1", [userId, disabled]);
    if (disabled) await q.query("DELETE FROM sessions WHERE user_id=$1", [userId]);
    await audit(q, { userId: admin.id, action: disabled ? "admin.disable_user" : "admin.enable_user", entityType: "user", entityId: userId });
  });
  revalidatePath("/admin");
  return { ok: disabled ? "User disabled and signed out." : "User re-enabled." };
}

const LimitsSchema = z.record(
  z.enum(["free", "pro", "enterprise"]),
  z.object({
    investigationsPerMonth: z.number().int().min(0).nullable(),
    concurrentInvestigations: z.number().int().min(1).max(50),
    watchlistItems: z.number().int().min(0).nullable(),
    reportRetentionDays: z.number().int().min(1).nullable(),
    apiAccess: z.boolean(),
  }),
);

export async function updateLimitsAction(limits: unknown): Promise<ActionState> {
  const admin = await requireAdmin();
  const parsed = LimitsSchema.safeParse(limits);
  if (!parsed.success) return { error: "Invalid limits." };
  await asUser({ id: admin.id, role: "admin" }, async (q) => {
    await q.query(
      "INSERT INTO system_settings (key, value, updated_by) VALUES ('plan_limits', $1, $2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()",
      [JSON.stringify(parsed.data), admin.id],
    );
  });
  await asSystem((q) => audit(q, { userId: admin.id, action: "admin.update_limits", data: parsed.data }));
  revalidatePath("/admin");
  return { ok: "Usage limits updated." };
}

const TokenSchema = z.object({
  address: z.string().trim().regex(/^(0x[0-9a-fA-F]{40})?$/, "The contract address must be 0x followed by 40 hex characters."),
  buyUrl: z.string().trim().max(500).refine((u) => u === "" || /^https:\/\/[^\s]+$/.test(u), "The buy link must start with https://"),
  symbol: z.string().trim().max(20).regex(/^(\$?[A-Za-z0-9]{1,15})?$/, "The symbol can only use letters and numbers."),
  chain: z.string().trim().max(40),
});

/** The token shown on the public site (CA, buy link). Takes effect on the next page load, no redeploy. */
export async function setTokenInfoAction(input: unknown): Promise<ActionState> {
  const admin = await requireAdmin();
  const parsed = TokenSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid token settings." };
  const v = { ...parsed.data, symbol: parsed.data.symbol && !parsed.data.symbol.startsWith("$") ? `$${parsed.data.symbol}` : parsed.data.symbol };
  await asUser({ id: admin.id, role: "admin" }, async (q) => {
    await q.query(
      "INSERT INTO system_settings (key, value, updated_by) VALUES ('token', $1, $2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()",
      [JSON.stringify(v), admin.id],
    );
  });
  await asSystem((q) => audit(q, { userId: admin.id, action: "admin.update_token", data: v }));
  revalidatePath("/");
  revalidatePath("/admin");
  return { ok: v.address ? "Saved. The CA is on the website now." : "Saved. The website shows \"coming soon\"." };
}

export async function retryInvestigationAction(investigationId: string): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!isUuid(investigationId)) return { error: "Invalid request." };
  await asSystem(async (q) => {
    await q.query("DELETE FROM investigation_steps WHERE investigation_id=$1", [investigationId]);
    await q.query("DELETE FROM evidence WHERE investigation_id=$1", [investigationId]);
    await q.query("DELETE FROM findings WHERE investigation_id=$1", [investigationId]);
    await q.query("UPDATE investigations SET status='queued', progress=0, error=NULL, cancel_requested=false, completed_at=NULL WHERE id=$1", [investigationId]);
    await q.query("INSERT INTO investigation_jobs (type, investigation_id) VALUES ('investigation', $1)", [investigationId]);
    await audit(q, { userId: admin.id, action: "admin.retry_investigation", entityType: "investigation", entityId: investigationId });
  });
  revalidatePath("/admin");
  return { ok: "Investigation re-queued." };
}

/** Live health checks against lightweight public endpoints of each keyless provider. */
const PROBES: Record<string, { url: string; headers?: () => Record<string, string> }> = {
  dexscreener: { url: "https://api.dexscreener.com/latest/dex/search?q=WETH" },
  geckoterminal: { url: "https://api.geckoterminal.com/api/v2/networks?page=1", headers: () => ({ accept: "application/json;version=20230302" }) },
  goplus: { url: "https://api.gopluslabs.io/api/v1/supported_chains" },
  github: { url: "https://api.github.com/rate_limit", headers: (): Record<string, string> => (process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) },
  x: { url: "https://api.x.com/2/users/by/username/X", headers: (): Record<string, string> => (process.env.X_BEARER_TOKEN ? { authorization: `Bearer ${process.env.X_BEARER_TOKEN}` } : {}) },
  osv: { url: "https://api.osv.dev/v1/vulns/GHSA-vh95-rmgr-6w4m" },
};

/** Hides a call from the Community panel. */
export async function hideCommunityCallAction(id: string): Promise<ActionState> {
  await requireAdmin();
  await hideCommunityCall(String(id));
  revalidatePath("/dashboard");
  return { ok: "Hidden from Community." };
}

export async function runHealthChecksAction(): Promise<ActionState> {
  await requireAdmin();
  const http = createHttpClient({ fetcher: safeFetch, budget: 50 });
  const results = await Promise.all(
    Object.entries(PROBES).map(async ([id, probe]) => {
      const def = INTEGRATIONS.find((i) => i.id === id);
      if (def && def.requiredEnv.some((k) => !process.env[k])) return { id, status: "missing_credentials", ms: null, error: null };
      const t = Date.now();
      try {
        const r = await http.getText(probe.url, { provider: id, headers: probe.headers?.(), retries: 0, acceptStatus: () => true, timeoutMs: 10_000, maxBytes: 64 * 1024 });
        const status = r.status === 429 ? "rate_limited" : r.status === 401 || r.status === 403 ? "error" : r.status < 400 ? "connected" : "unavailable";
        return { id, status, ms: Date.now() - t, error: r.status < 400 ? null : `HTTP ${r.status}` };
      } catch (e) {
        return { id, status: "unavailable", ms: Date.now() - t, error: errorMessage(e) };
      }
    }),
  );
  await asSystem(async (q) => {
    for (const r of results) {
      await q.query(
        `INSERT INTO api_integrations (id, status, last_checked_at, latency_ms, last_error) VALUES ($1,$2,now(),$3,$4)
         ON CONFLICT (id) DO UPDATE SET status=EXCLUDED.status, last_checked_at=now(), latency_ms=EXCLUDED.latency_ms, last_error=EXCLUDED.last_error`,
        [r.id, r.status, r.ms, r.error],
      );
    }
  });
  revalidatePath("/admin");
  revalidatePath("/settings");
  return { ok: `Checked ${results.length} providers.` };
}

/** Records a $BAKU burn from the treasury after verifying it on-chain. */
export async function recordBurnAction(txHash: string): Promise<ActionState> {
  const admin = await requireAdmin();
  try {
    await recordBurn(admin, String(txHash ?? ""));
  } catch (e) {
    if (e instanceof PaymentError) return { error: e.message };
    return { error: errorMessage(e) };
  }
  revalidatePath("/admin");
  return { ok: "Burn recorded." };
}

/** Marks pending $BAKU claims paid by a verified payout transaction from the treasury. */
export async function recordClaimPayoutAction(txHash: string): Promise<ActionState> {
  const admin = await requireAdmin();
  let paid: number;
  try {
    paid = await recordClaimPayout(admin, String(txHash ?? ""));
  } catch (e) {
    if (e instanceof PaymentError) return { error: e.message };
    return { error: errorMessage(e) };
  }
  revalidatePath("/admin");
  revalidatePath("/claim");
  return { ok: `${paid} ${paid === 1 ? "claim" : "claims"} marked paid.` };
}
