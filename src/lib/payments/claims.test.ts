import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth/users";
import type { Database } from "@/lib/db/client";
import type { HttpClient } from "@/lib/http/client";

import { freshDb, insertUser } from "../../../tests/db";
import {
  claimConfig,
  claimPeriod,
  createClaim,
  listClaims,
  pendingClaims,
  rawAmount,
  recordClaimPayout,
} from "./claims";

const TOKEN = "0x1111111111111111111111111111111111111111";
const TREASURY = "0x2222222222222222222222222222222222222222";
const ALICE = "0x00000000000000000000000000000000000000aa";
const BOB = "0x00000000000000000000000000000000000000bb";
const TRANSFER =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const pad = (a: string) =>
  "0x" + a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const hash = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const E18 = BigInt(10) ** BigInt(18);

const ENV = {
  BAKU_CHAIN: "base",
  BAKU_TOKEN_ADDRESS: TOKEN,
  BAKU_TREASURY_ADDRESS: TREASURY,
  BAKU_CLAIM_AMOUNT: "100",
};

type Log = { token: string; from: string; to: string; value: bigint };

/** A chain with an 18-decimals token and the given mined transactions. */
function fakeChain(txs: Map<string, { status: "0x1" | "0x0"; logs: Log[] }>): HttpClient {
  return {
    async getJson() {
      throw new Error("unused");
    },
    async postJson<T>(_url: string, body: unknown) {
      const { method, params } = body as { method: string; params: unknown[] };
      if (method === "eth_call") return { result: "0x12" } as T;
      if (method === "eth_getTransactionReceipt") {
        const tx = txs.get(String(params[0]));
        if (!tx) return { result: null } as T;
        return {
          result: {
            status: tx.status,
            blockNumber: "0x10",
            logs: tx.logs.map((l) => ({
              address: l.token,
              topics: [TRANSFER, pad(l.from), pad(l.to)],
              data: "0x" + l.value.toString(16),
            })),
          },
        } as T;
      }
      if (method === "eth_getBlockByNumber")
        return { result: { timestamp: "0x" + Math.floor(Date.now() / 1000).toString(16) } } as T;
      throw new Error(`unexpected RPC ${method}`);
    },
    async getText() {
      throw new Error("unused");
    },
    requestCount: 0,
    health: new Map(),
  };
}

let db: Database;
let alice: SessionUser;
let bob: SessionUser;
let free: SessionUser;
let admin: SessionUser;
const saved = { ...process.env };

async function walletUser(email: string, wallet: string, plan: SessionUser["plan"], role: "user" | "admin" = "user") {
  const id = await insertUser(db, email, role);
  await db.query("UPDATE users SET wallet_address=$2 WHERE id=$1", [id, wallet]);
  return { id, wallet, role, displayName: null, plan } satisfies SessionUser;
}

beforeAll(async () => {
  Object.assign(process.env, ENV);
  db = await freshDb();
  alice = await walletUser("alice@example.com", ALICE, "pro");
  bob = await walletUser("bob@example.com", BOB, "enterprise");
  free = await walletUser("free@example.com", "0x00000000000000000000000000000000000000cc", "free");
  admin = await walletUser("admin@example.com", TREASURY, "free", "admin");
}, 30_000);
afterAll(async () => {
  process.env = saved;
  await db.close();
});

describe("claim helpers", () => {
  it("opens only with a configured token and a positive amount", () => {
    expect(claimConfig({ ...ENV, BAKU_CLAIM_AMOUNT: "" })).toBeNull();
    expect(claimConfig({ ...ENV, BAKU_CLAIM_AMOUNT: "0" })).toBeNull();
    expect(claimConfig({ ...ENV, BAKU_TOKEN_ADDRESS: "" })).toBeNull();
    expect(claimConfig(ENV)?.amount).toBe("100");
  });

  it("converts whole tokens and finds the UTC month", () => {
    expect(rawAmount("100", 18)).toBe(BigInt(100) * E18);
    expect(rawAmount("1.5", 2)).toBe(BigInt(150));
    expect(rawAmount("0.001", 2)).toBe(BigInt(0));
    expect(claimPeriod(new Date("2026-12-31T23:59:59Z"))).toBe("2026-12");
    expect(claimPeriod(new Date("2027-01-01T00:00:00Z"))).toBe("2027-01");
  });
});

describe("claiming $BAKU as a subscriber", () => {
  it("lets each subscriber claim once a month and keeps free users out", async () => {
    const chain = fakeChain(new Map());
    const claim = await createClaim(alice, chain);
    expect(claim).toMatchObject({ period: claimPeriod(), status: "pending", amount: (BigInt(100) * E18).toString() });
    await expect(createClaim(alice, chain)).rejects.toThrow(/claimed this month/);
    await expect(createClaim(free, chain)).rejects.toThrow(/for subscribers/);
    await createClaim(bob, chain);
    expect((await pendingClaims()).count).toBe(2);
    expect(await listClaims(alice.id)).toHaveLength(1);
  });

  it("marks claims paid only for verified treasury transfers, batch included", async () => {
    const txs = new Map<string, { status: "0x1" | "0x0"; logs: Log[] }>();
    const chain = fakeChain(txs);
    await expect(recordClaimPayout(alice, hash(1), chain)).rejects.toThrow(/Admins only/);
    await expect(recordClaimPayout(admin, hash(1), chain)).rejects.toThrow(/not mined/);

    // Too little for Bob, and not from the treasury for Alice: nothing is paid.
    txs.set(hash(1), {
      status: "0x1",
      logs: [
        { token: TOKEN, from: TREASURY, to: BOB, value: BigInt(99) * E18 },
        { token: TOKEN, from: BOB, to: ALICE, value: BigInt(100) * E18 },
      ],
    });
    await expect(recordClaimPayout(admin, hash(1), chain)).rejects.toThrow(/pending claim/);

    // One batch transaction pays both.
    txs.set(hash(2), {
      status: "0x1",
      logs: [
        { token: TOKEN, from: TREASURY, to: ALICE, value: BigInt(100) * E18 },
        { token: TOKEN, from: TREASURY, to: BOB, value: BigInt(100) * E18 },
      ],
    });
    expect(await recordClaimPayout(admin, hash(2), chain)).toBe(2);
    await expect(recordClaimPayout(admin, hash(2), chain)).rejects.toThrow(/recorded already/);
    expect((await pendingClaims()).count).toBe(0);
    expect((await listClaims(alice.id))[0]).toMatchObject({ status: "paid", tx: hash(2) });
  });

  it("stays closed while the claim amount is not set", async () => {
    delete process.env.BAKU_CLAIM_AMOUNT;
    await expect(createClaim(alice, fakeChain(new Map()))).rejects.toThrow(/not open yet/);
    process.env.BAKU_CLAIM_AMOUNT = ENV.BAKU_CLAIM_AMOUNT;
  });
});
