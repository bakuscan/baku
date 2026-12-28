import "server-only";

import { getCurrentUser } from "@/lib/auth/server";
import type { SessionUser } from "@/lib/auth/users";
import { getReportBundle, getSharedReport, type ReportBundle } from "@/lib/investigation/service";

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(data, { status, headers: { "cache-control": "no-store", ...headers } });
}

/** Rejects cross-site state-changing requests (cookie-authenticated API). */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return request.headers.get("sec-fetch-site") === "same-origin";
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

export async function userOr401(): Promise<SessionUser | Response> {
  const user = await getCurrentUser();
  return user ?? json({ error: "Authentication required." }, 401);
}

/** Report access: owner session, or a valid share token (?token=). */
export async function reportFor(request: Request, id: string): Promise<ReportBundle | null> {
  const token = new URL(request.url).searchParams.get("token");
  if (token) return getSharedReport(id, token);
  const user = await getCurrentUser();
  return user ? getReportBundle(user, id) : null;
}
