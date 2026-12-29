import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { toEvmChecksum } from "@/lib/chains/address";
import { createRateLimiter } from "@/lib/security/rate-limit";

import { freshDb } from "../../../tests/db";
import type { Database } from "../db/client";
import { safeNextPath } from "./server";
import { createSession, deleteSession, findOrCreateWalletUser, getUserBySessionToken, hashToken } from "./users";
import { buildSignInMessage, parseSignInMessage, personalMessageHash, recoverPersonalSigner, verifySignIn } from "./wallet";

// Hardhat's well-known test account #0.
const KEY = "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const ADDRESS = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

function personalSign(message: string, key = KEY): string {
  const sig = secp256k1.sign(personalMessageHash(message), Buffer.from(key, "hex"), { prehash: false, format: "recovered" });
  // noble: recovery‖r‖s → Ethereum: r‖s‖v
  return `0x${bytesToHex(sig.subarray(1))}${(sig[0] + 27).toString(16)}`;
}

function message(overrides: Partial<Parameters<typeof buildSignInMessage>[0]> = {}) {
  return buildSignInMessage({
    domain: "localhost:3000",
    address: ADDRESS,
    uri: "http://localhost:3000",
    chainId: 1,
    nonce: "abc123",
    issuedAt: "2026-12-20T00:00:00.000Z",
    expirationTime: "2026-12-20T00:10:00.000Z",
    ...overrides,
  });
}

const now = new Date("2026-12-20T00:05:00.000Z");

describe("wallet signatures", () => {
  it("derives the known address for the test key", () => {
    const pub = secp256k1.getPublicKey(Buffer.from(KEY, "hex"), false);
    expect(toEvmChecksum(`0x${bytesToHex(keccak_256(pub.subarray(1)).subarray(12))}`)).toBe(ADDRESS);
  });

  it("recovers the signer of a personal_sign message", () => {
    const msg = message();
    expect(recoverPersonalSigner(msg, personalSign(msg))).toBe(ADDRESS);
    expect(parseSignInMessage(msg)).toMatchObject({ domain: "localhost:3000", address: ADDRESS, chainId: 1, nonce: "abc123" });
  });

  it("verifies a valid sign-in", () => {
    const msg = message();
    expect(verifySignIn({ message: msg, signature: personalSign(msg), expectedDomain: "localhost:3000", expectedNonce: "abc123", now })).toBe(ADDRESS);
  });

  it("rejects wrong domain, nonce, expiry, signer and tampering", () => {
    const msg = message();
    const sig = personalSign(msg);
    const base = { message: msg, signature: sig, expectedDomain: "localhost:3000", expectedNonce: "abc123", now };
    expect(() => verifySignIn({ ...base, expectedDomain: "evil.example" })).toThrow(/another site/);
    expect(() => verifySignIn({ ...base, expectedNonce: "other" })).toThrow(/expired/);
    expect(() => verifySignIn({ ...base, now: new Date("2026-12-20T01:00:00.000Z") })).toThrow(/expired/);
    expect(() => verifySignIn({ ...base, signature: personalSign(msg, "11".repeat(32)) })).toThrow(/doesn't match/);
    expect(() => verifySignIn({ ...base, message: msg.replace("Chain ID: 1", "Chain ID: 2") })).toThrow(/doesn't match/);
    expect(() => verifySignIn({ ...base, message: `${msg}\nextra` })).toThrow(/Unrecognised/);
    expect(() => verifySignIn({ ...base, signature: "0x1234" })).toThrow(/Malformed/);
  });
});

let db: Database;
beforeAll(async () => {
  db = await freshDb();
  process.env.ADMIN_WALLETS = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
}, 30_000);
afterAll(async () => {
  delete process.env.ADMIN_WALLETS;
  await db.close();
});

describe("accounts and sessions", () => {
  it("creates an account on first sign-in and resolves sessions", async () => {
    const id = await findOrCreateWalletUser({ address: ADDRESS });
    expect(await findOrCreateWalletUser({ address: ADDRESS.toLowerCase() })).toBe(id);

    const { token } = await createSession(id, { ip: "1.2.3.4" });
    const stored = await db.query<{ token_hash: string }>("SELECT token_hash FROM sessions");
    expect(stored.rows[0].token_hash).toBe(hashToken(token));
    expect(stored.rows[0].token_hash).not.toBe(token);

    const user = await getUserBySessionToken(token);
    expect(user).toMatchObject({ id, wallet: ADDRESS, role: "user", plan: "free" });
    await deleteSession(token);
    expect(await getUserBySessionToken(token)).toBeNull();
  });

  it("assigns admin from ADMIN_WALLETS and blocks disabled accounts", async () => {
    const id = await findOrCreateWalletUser({ address: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" });
    const { rows } = await db.query<{ role: string }>("SELECT role FROM users WHERE id = $1", [id]);
    expect(rows[0].role).toBe("admin");
    // the list is the source of truth on every sign-in
    const saved = process.env.ADMIN_WALLETS;
    process.env.ADMIN_WALLETS = "";
    expect(await findOrCreateWalletUser({ address: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" })).toBe(id);
    expect((await db.query<{ role: string }>("SELECT role FROM users WHERE id = $1", [id])).rows[0].role).toBe("user");
    process.env.ADMIN_WALLETS = saved;
    await findOrCreateWalletUser({ address: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" });
    expect((await db.query<{ role: string }>("SELECT role FROM users WHERE id = $1", [id])).rows[0].role).toBe("admin");
    await db.query("UPDATE users SET disabled_at = now() WHERE id = $1", [id]);
    await expect(findOrCreateWalletUser({ address: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" })).rejects.toThrow(/disabled/);
    await expect(findOrCreateWalletUser({ address: "not-a-wallet" })).rejects.toThrow(/Invalid/);
  });

  it("writes audit logs", async () => {
    const { rows } = await db.query<{ action: string }>("SELECT DISTINCT action FROM audit_logs");
    expect(rows.map((r) => r.action).sort()).toEqual(["user.login", "user.register", "user.role_sync"]);
  });
});

describe("helpers", () => {
  it("only allows same-origin redirect targets", () => {
    expect(safeNextPath("/report/1")).toBe("/report/1");
    expect(safeNextPath("//evil.com")).toBe("/");
    expect(safeNextPath("/\\evil.com")).toBe("/");
    expect(safeNextPath("https://evil.com")).toBe("/");
    expect(safeNextPath(null)).toBe("/");
  });

  it("rate limits within a sliding window", () => {
    let t = 0;
    const rl = createRateLimiter(2, 1000, () => t);
    expect(rl.hit("k").allowed).toBe(true);
    expect(rl.hit("k").allowed).toBe(true);
    expect(rl.hit("k")).toMatchObject({ allowed: false, retryAfterSeconds: 1 });
    t = 1001;
    expect(rl.hit("k").allowed).toBe(true);
  });
});
