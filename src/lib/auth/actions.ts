"use server";

import { randomBytes } from "node:crypto";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { limiter } from "@/lib/security/rate-limit";

import { SESSION_COOKIE, clientIp, safeNextPath, setSessionCookie } from "./server";
import { AuthError, createSession, deleteSession, findOrCreateWalletUser } from "./users";
import { SIGN_IN_TTL_MS, WalletAuthError, buildSignInMessage, isEvmAddress, verifySignIn } from "./wallet";

const NONCE_COOKIE = "wa_siwe_nonce";

const signInLimiter = () => limiter("auth:wallet", 20, 15 * 60_000);

async function requestOrigin() {
  const h = await headers();
  const host = h.get("host") ?? "localhost";
  const proto = process.env.TRUST_PROXY === "true" ? (h.get("x-forwarded-proto") ?? "https") : process.env.NODE_ENV === "production" ? "https" : "http";
  return { host, uri: `${proto}://${host}` };
}

/** Prepares the message a wallet signs to sign in, bound to a one-time nonce cookie. */
export async function prepareWalletSignInAction(address: string, chainId: number): Promise<{ message?: string; error?: string }> {
  if (!isEvmAddress(address)) return { error: "Unsupported wallet address." };
  const ip = await clientIp();
  if (!signInLimiter().hit(ip ?? "unknown").allowed) return { error: "Too many sign-in attempts. Try again in a few minutes." };

  const nonce = randomBytes(16).toString("hex");
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + SIGN_IN_TTL_MS);
  (await cookies()).set(NONCE_COOKIE, nonce, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    expires: expiresAt,
  });
  const { host, uri } = await requestOrigin();
  const message = buildSignInMessage({
    domain: host,
    address,
    uri,
    chainId: Number.isSafeInteger(chainId) && chainId > 0 ? chainId : 1,
    nonce,
    issuedAt: issuedAt.toISOString(),
    expirationTime: expiresAt.toISOString(),
  });
  return { message };
}

export async function walletSignInAction(message: string, signature: string, next: string): Promise<{ error?: string }> {
  const jar = await cookies();
  const nonce = jar.get(NONCE_COOKIE)?.value;
  if (!nonce) return { error: "This sign-in request has expired. Try again." };
  jar.delete(NONCE_COOKIE); // single use

  const ip = await clientIp();
  let userId: string;
  try {
    const address = verifySignIn({
      message: String(message).slice(0, 2000),
      signature: String(signature),
      expectedDomain: (await requestOrigin()).host,
      expectedNonce: nonce,
    });
    userId = await findOrCreateWalletUser({ address, ip });
  } catch (e) {
    if (e instanceof WalletAuthError || e instanceof AuthError) return { error: e.message };
    throw e;
  }
  const session = await createSession(userId, { ip, userAgent: (await headers()).get("user-agent") });
  await setSessionCookie(session.token, session.expiresAt);
  const target = safeNextPath(next);
  redirect(target === "/" ? "/dashboard" : target);
}

export async function logoutAction() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await deleteSession(token);
  jar.delete(SESSION_COOKIE);
  redirect("/");
}
