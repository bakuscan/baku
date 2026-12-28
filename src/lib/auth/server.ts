import "server-only";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { getUserBySessionToken, type SessionUser } from "./users";

export const SESSION_COOKIE = "wa_session";

/** Current user for this request, or null. Reads cookies: call inside <Suspense>. */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    return await getUserBySessionToken(token);
  } catch (e) {
    console.error("[auth] session lookup failed", e);
    return null;
  }
});

export async function requireUser(next = "/"): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);
  return user;
}

export async function clientIp(): Promise<string | null> {
  const h = await headers();
  // Only trust forwarding headers when explicitly behind a proxy.
  if (process.env.TRUST_PROXY === "true") {
    const fwd = h.get("x-forwarded-for")?.split(",")[0]?.trim();
    if (fwd) return fwd.slice(0, 64);
  }
  return h.get("x-real-ip")?.slice(0, 64) ?? null;
}

export async function setSessionCookie(token: string, expiresAt: Date) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export function safeNextPath(next: unknown): string {
  // Only same-origin relative paths; blocks //evil.com and /\evil.com.
  if (typeof next !== "string" || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/";
  return next;
}
