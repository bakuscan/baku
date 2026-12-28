"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { ApiKeyError, createApiKey, revokeApiKey } from "@/lib/auth/api-keys";
import { clientIp, requireUser } from "@/lib/auth/server";
import { asSystem, asUser, isUuid } from "@/lib/db/context";
import { createClaim } from "@/lib/payments/claims";
import { PaymentError, assertPayable, confirmPayment, createQuote, type Quote } from "@/lib/payments/service";
import {
  ServiceError,
  cancelInvestigation,
  createInvestigation,
  deleteInvestigation,
  setReportSharing,
} from "@/lib/investigation/service";
import { DEFAULT_PREFS, type MonitorPrefs } from "@/lib/monitoring/monitor";
import { addToWatchlist, checkNow, markAlertsRead, removeFromWatchlist, updateWatchlist } from "@/lib/monitoring/service";
import { limiter } from "@/lib/security/rate-limit";

export interface ActionState {
  error?: string;
  ok?: string;
}

function fail(e: unknown): ActionState {
  if (e instanceof ServiceError) return { error: e.message };
  console.error(e);
  return { error: "Something went wrong. Please try again." };
}

// ---------------------------------------------------------------- investigations

export async function startInvestigationAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const input = String(form.get("target") ?? "");
  const user = await requireUser(`/scan?target=${encodeURIComponent(input)}`);
  const rl = limiter("investigations:create", 20, 60 * 60_000).hit(user.id);
  if (!rl.allowed) return { error: "You're starting investigations too quickly. Try again shortly." };
  let id: string;
  try {
    id = await createInvestigation(user, input, await clientIp());
  } catch (e) {
    return fail(e);
  }
  redirect(`/scan/${id}`);
}

export async function cancelInvestigationAction(id: string): Promise<ActionState> {
  const user = await requireUser();
  try {
    await cancelInvestigation(user, id, await clientIp());
    return { ok: "Cancellation requested." };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteInvestigationAction(id: string): Promise<ActionState> {
  const user = await requireUser();
  try {
    await deleteInvestigation(user, id, await clientIp());
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/history");
  redirect("/history");
}

export async function setSharingAction(id: string, enabled: boolean): Promise<ActionState & { token?: string | null }> {
  const user = await requireUser();
  try {
    const token = await setReportSharing(user, id, enabled);
    return { ok: enabled ? "Share link created." : "Sharing disabled.", token };
  } catch (e) {
    return fail(e);
  }
}

// ---------------------------------------------------------------- watchlist & alerts

export async function addToWatchlistAction(investigationId: string): Promise<ActionState> {
  const user = await requireUser();
  try {
    await addToWatchlist(user, investigationId);
    revalidatePath("/watchlist");
    return { ok: "Added to watchlist. A baseline snapshot is being taken." };
  } catch (e) {
    return fail(e);
  }
}

export async function removeFromWatchlistAction(id: string): Promise<ActionState> {
  const user = await requireUser();
  try {
    await removeFromWatchlist(user, id);
    revalidatePath("/watchlist");
    return { ok: "Removed from watchlist." };
  } catch (e) {
    return fail(e);
  }
}

const Prefs = z.object(Object.fromEntries(Object.keys(DEFAULT_PREFS).map((k) => [k, z.boolean().optional()])) as Record<keyof MonitorPrefs, z.ZodOptional<z.ZodBoolean>>);

export async function updateWatchlistAction(id: string, patch: { monitors?: Partial<MonitorPrefs>; intervalHours?: number }): Promise<ActionState> {
  const user = await requireUser();
  const parsed = z.object({ monitors: Prefs.optional(), intervalHours: z.number().int().min(1).max(168).optional() }).safeParse(patch);
  if (!parsed.success) return { error: "Invalid settings." };
  try {
    await updateWatchlist(user, id, parsed.data);
    revalidatePath("/watchlist");
    return { ok: "Monitoring settings saved." };
  } catch (e) {
    return fail(e);
  }
}

export async function checkNowAction(id: string): Promise<ActionState> {
  const user = await requireUser();
  try {
    await checkNow(user, id);
    return { ok: "Check queued. Results appear within a minute." };
  } catch (e) {
    return fail(e);
  }
}

export async function markAlertsReadAction(ids: string[] | "all"): Promise<ActionState> {
  const user = await requireUser();
  await markAlertsRead(user, ids);
  revalidatePath("/alerts");
  return { ok: "Marked as read." };
}

// ---------------------------------------------------------------- settings

export async function updateProfileAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser("/settings");
  const parsed = z.object({ displayName: z.string().trim().max(80) }).safeParse({ displayName: form.get("displayName") ?? "" });
  if (!parsed.success) return { error: "Display name must be 80 characters or fewer." };
  const prefs = Object.fromEntries(Object.keys(DEFAULT_PREFS).map((k) => [k, form.get(`pref_${k}`) === "on"]));
  await asUser({ id: user.id, role: user.role }, (q) =>
    q.query("UPDATE profiles SET display_name=$2, notification_prefs=$3 WHERE user_id=$1", [user.id, parsed.data.displayName || null, JSON.stringify({ defaultMonitors: prefs })]),
  );
  revalidatePath("/settings");
  return { ok: "Settings saved." };
}

export async function revokeOtherSessionsAction(): Promise<ActionState> {
  const user = await requireUser();
  const { cookies } = await import("next/headers");
  const { hashToken } = await import("@/lib/auth/users");
  const { SESSION_COOKIE } = await import("@/lib/auth/server");
  const current = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
  await asSystem((q) => q.query("DELETE FROM sessions WHERE user_id=$1 AND token_hash <> $2", [user.id, hashToken(current)]));
  return { ok: "Signed out of all other sessions." };
}

// ---------------------------------------------------------------- API keys (MCP)

export async function createApiKeyAction(name: string): Promise<ActionState & { key?: string }> {
  const user = await requireUser("/mcp");
  const rl = limiter("api-keys:create", 10, 60 * 60_000).hit(user.id);
  if (!rl.allowed) return { error: "Too many keys created recently. Try again later." };
  try {
    const { key } = await createApiKey(user.id, String(name ?? ""), await clientIp());
    revalidatePath("/mcp");
    return { ok: "Key created. Copy it now; it won't be shown again.", key };
  } catch (e) {
    if (e instanceof ApiKeyError) return { error: e.message };
    return fail(e);
  }
}

export async function revokeApiKeyAction(id: string): Promise<ActionState> {
  const user = await requireUser("/mcp");
  const done = await revokeApiKey(user.id, String(id), await clientIp());
  revalidatePath("/mcp");
  return done ? { ok: "Key revoked." } : { error: "Key not found." };
}

// ---------------------------------------------------------------- $BAKU payments

export async function createPaymentQuoteAction(): Promise<ActionState & { quote?: Quote }> {
  const user = await requireUser("/pricing");
  const rl = limiter("payments:quote", 30, 60 * 60_000).hit(user.id);
  if (!rl.allowed) return { error: "Too many quotes requested. Try again shortly." };
  try {
    return { quote: await createQuote(user) };
  } catch (e) {
    if (e instanceof PaymentError) return { error: e.message };
    return fail(e);
  }
}

/** Asked right before the wallet opens, so a stale page can never burn tokens for nothing. */
export async function checkQuoteAction(quoteId: string, wallet: string, resuming: boolean): Promise<ActionState> {
  const user = await requireUser("/pricing");
  if (!isUuid(String(quoteId))) return { error: "Quote not found." };
  try {
    await assertPayable(user, String(quoteId), String(wallet), resuming === true);
    return { ok: "payable" };
  } catch (e) {
    if (e instanceof PaymentError) return { error: e.message };
    return fail(e);
  }
}

export async function confirmPaymentAction(
  quoteId: string,
  burnHash: string,
  payHash: string,
): Promise<ActionState & { pending?: boolean; until?: string; failed?: "burn" | "pay"; gone?: boolean }> {
  const user = await requireUser("/pricing");
  if (!isUuid(String(quoteId))) return { error: "Quote not found." };
  const rl = limiter("payments:confirm", 120, 60 * 60_000).hit(user.id);
  if (!rl.allowed) return { error: "Too many attempts. Try again shortly." };
  try {
    const r = await confirmPayment(user, String(quoteId), { burn: String(burnHash ?? ""), pay: String(payHash ?? "") }, undefined, await clientIp());
    if (r.status === "pending") return { pending: true };
    if (r.status === "failed")
      return { failed: r.part, error: `The ${r.part === "burn" ? "burn" : "payment"} failed on-chain. Nothing left your wallet for that step; send it again.` };
    revalidatePath("/pricing");
    return { ok: "Payment confirmed. Pro is active.", until: r.until };
  } catch (e) {
    // The account signed in now never had this quote, so it can't be finished here.
    if (e instanceof PaymentError && e.message === "Quote not found.")
      return { gone: true, error: "This payment was started by another account, so it can't be finished here." };
    if (e instanceof PaymentError) return { error: e.message };
    return fail(e);
  }
}

/** Claims this month's $BAKU reward for a subscriber. */
export async function claimTokensAction(): Promise<ActionState> {
  const user = await requireUser("/claim");
  const rl = limiter("claims:create", 10, 60 * 60_000).hit(user.id);
  if (!rl.allowed) return { error: "Too many attempts. Try again shortly." };
  try {
    await createClaim(user, undefined, await clientIp());
  } catch (e) {
    if (e instanceof PaymentError) return { error: e.message };
    return fail(e);
  }
  revalidatePath("/claim");
  return { ok: "Claimed. Your $BAKU is on its way to your wallet." };
}
