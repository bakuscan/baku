import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth/users";
import { createApiKey, getUserByApiKey } from "@/lib/auth/api-keys";
import type { Database } from "@/lib/db/client";
import type { HttpClient } from "@/lib/http/client";

import { freshDb, insertUser } from "../../../tests/db";
import {
  PaymentError,
  assertPayable,
  confirmPayment as confirmTxs,
  createQuote,
  recordBurn,
  treasuryStats,
} from "./service";
import {
  BURN_ADDRESS,
  ZERO_ADDRESS,
  encodeBurn,
  encodeTransfer,
  formatTokenAmount,
  parseDecimal,
  sumTransfers,
  tokenAmountForUsd,
  tokenPaymentConfig,
} from "./token";

/** Most cases batch both halves in one transaction. */
const confirmPayment = (u: SessionUser, quoteId: string, tx: string, client: HttpClient) =>
  confirmTxs(u, quoteId, { burn: tx, pay: tx }, client);

const TOKEN = "0x1111111111111111111111111111111111111111";
const TREASURY = "0x2222222222222222222222222222222222222222";
const WALLET = "0x00000000000000000000000000000000000000aa";
const TRANSFER =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const pad = (a: string) =>
  "0x" + a.toLowerCase().replace(/^0x/, "").padStart(64, "0");

const ENV = {
  BAKU_CHAIN: "base",
  BAKU_TOKEN_ADDRESS: TOKEN,
  BAKU_TREASURY_ADDRESS: TREASURY,
  BAKU_BURN_BPS: "5000",
};

describe("token payment helpers", () => {
  it("reads the config only when chain, token and treasury are valid", () => {
    expect(tokenPaymentConfig({})).toBeNull();
    expect(tokenPaymentConfig({ ...ENV, BAKU_CHAIN: "solana" })).toBeNull();
    expect(
      tokenPaymentConfig({ ...ENV, BAKU_TOKEN_ADDRESS: "0x12" }),
    ).toBeNull();
    expect(tokenPaymentConfig(ENV)).toMatchObject({
      chainId: "base",
      evmChainId: 8453,
      burnBps: 5000,
    });
    expect(
      tokenPaymentConfig({ ...ENV, BAKU_CHAIN: "robinhood" }),
    ).toMatchObject({ chainId: "robinhood", evmChainId: 4663 });
    expect(
      tokenPaymentConfig({ ...ENV, BAKU_BURN_BPS: "20000" })?.burnBps,
    ).toBe(5000);
    // Burning everything would leave nothing to pay with.
    expect(tokenPaymentConfig({ ...ENV, BAKU_BURN_BPS: "10000" })?.burnBps).toBe(5000);
  });

  it("prices USD in raw units exactly, rounding up", () => {
    expect(parseDecimal("0.00012")).toEqual([BigInt(12), BigInt(100000)]);
    expect(parseDecimal("-1")).toBeNull();
    // $29 at $0.5 = 58 tokens with 18 decimals.
    expect(tokenAmountForUsd(29, "0.5", 18)).toBe(
      BigInt(58) * BigInt(10) ** BigInt(18),
    );
    // $29 at $3 = 9.666… tokens, rounded up in the last unit.
    expect(tokenAmountForUsd(29, "3", 2)).toBe(BigInt(967));
    expect(tokenAmountForUsd(29, "0.000000001234", 9)).toBe(
      BigInt("23500810372771474879"),
    );
    expect(formatTokenAmount(BigInt(967), 2)).toBe("9.67");
    expect(formatTokenAmount(BigInt("23500810372771474879"), 9)).toBe(
      "23,500,810,372.77",
    );
  });

  it("encodes ERC-20 transfer calldata", () => {
    expect(encodeTransfer(TREASURY, BigInt(255))).toBe(
      "0xa9059cbb" + pad(TREASURY).slice(2) + "ff".padStart(64, "0"),
    );
  });

  it("encodes ERC-20 burn calldata", () => {
    expect(encodeBurn(BigInt(255))).toBe("0x42966c68" + "ff".padStart(64, "0"));
  });

  it("sums only matching token transfers", () => {
    const t = (token: string, from: string, to: string, value: number) => ({
      token,
      from,
      to,
      value: BigInt(value),
    });
    expect(
      sumTransfers(
        [
          t(TOKEN, WALLET, TREASURY, 5),
          t(TOKEN, WALLET, TREASURY.toUpperCase().replace("0X", "0x"), 2),
          t(TREASURY, WALLET, TREASURY, 9),
          t(TOKEN, TREASURY, WALLET, 9),
        ],
        TOKEN,
        WALLET,
        TREASURY,
      ),
    ).toBe(BigInt(7));
  });
});

// ---------------------------------------------------------------- end to end against a fake chain

interface FakeTx {
  status: "0x1" | "0x0";
  time: number;
  logs: { token: string; from: string; to: string; value: bigint }[];
}

function fakeChain(price: string, txs: Map<string, FakeTx>, held = BigInt(10) ** BigInt(30)): HttpClient {
  return {
    async getJson<T>(url: string) {
      if (url.includes("dexscreener")) {
        return {
          pairs: [
            {
              chainId: "base",
              dexId: "uniswap",
              pairAddress: "0xp",
              baseToken: { address: TOKEN, name: "Baku", symbol: "BAKU" },
              quoteToken: { address: "0xq", name: "WETH", symbol: "WETH" },
              priceUsd: price,
              liquidity: { usd: 1000 },
            },
          ],
        } as T;
      }
      throw new Error(`unexpected GET ${url}`);
    },
    async postJson<T>(_url: string, body: unknown) {
      const { method, params } = body as { method: string; params: unknown[] };
      if (method === "eth_call") {
        const data = (params[0] as { data: string }).data;
        if (data.startsWith("0x70a08231")) return { result: "0x" + held.toString(16) } as T; // balanceOf
        return { result: "0x12" } as T; // 18 decimals
      }
      if (method === "eth_getBalance") return { result: "0xde0b6b3a7640000" } as T; // 1 ETH
      if (method === "eth_getTransactionReceipt") {
        const tx = txs.get(String(params[0]));
        if (!tx) return { result: null } as T;
        return {
          result: {
            status: tx.status,
            blockNumber: "0x" + (16 + [...txs.keys()].indexOf(String(params[0]))).toString(16),
            logs: tx.logs.map((l) => ({
              address: l.token,
              topics: [TRANSFER, pad(l.from), pad(l.to)],
              data: "0x" + l.value.toString(16),
            })),
          },
        } as T;
      }
      if (method === "eth_getBlockByNumber") {
        const tx = [...txs.values()][Number(params[0]) - 16];
        return {
          result: {
            timestamp:
              "0x" + Math.floor((tx?.time ?? Date.now()) / 1000).toString(16),
          },
        } as T;
      }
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
let user: SessionUser;
let admin: SessionUser;
const saved = { ...process.env };
beforeAll(async () => {
  Object.assign(process.env, ENV);
  db = await freshDb();
  const id = await insertUser(db, "payer@example.com");
  await db.query("UPDATE users SET wallet_address=$2 WHERE id=$1", [
    id,
    WALLET,
  ]);
  user = { id, wallet: WALLET, role: "user", displayName: null, plan: "free" };
  const adminId = await insertUser(db, "admin@example.com", "admin");
  admin = {
    id: adminId,
    wallet: TREASURY,
    role: "admin",
    displayName: null,
    plan: "free",
  };
}, 30_000);
afterEach(() => {
  for (const k of Object.keys(ENV))
    process.env[k] = (ENV as Record<string, string>)[k];
});
afterAll(async () => {
  process.env = saved;
  await db.close();
});

const HALF = (q: { amount: string }) => BigInt(q.amount) / BigInt(2);
const burnLog = (value: bigint, from = WALLET, to = ZERO_ADDRESS) => ({ token: TOKEN, from, to, value });
const payLog = (value: bigint, from = WALLET) => ({ token: TOKEN, from, to: TREASURY, value });

const hash = (n: number) => "0x" + n.toString(16).padStart(64, "0");

describe("paying for Pro in $BAKU", () => {
  it("quotes at the market price and activates Pro once the transfer is verified", async () => {
    const txs = new Map<string, FakeTx>();
    const chain = fakeChain("0.5", txs);
    const quote = await createQuote(user, chain);
    expect(quote.amount).toBe(
      (BigInt(58) * BigInt(10) ** BigInt(18)).toString(),
    );
    expect(quote.decimals).toBe(18);

    // Not mined yet.
    expect(await confirmPayment(user, quote.id, hash(1), chain)).toEqual({
      status: "pending",
    });

    // Too little, then the right amount.
    txs.set(hash(1), {
      status: "0x1",
      time: Date.now(),
      logs: [
        {
          token: TOKEN,
          from: WALLET,
          to: TREASURY,
          value: HALF(quote) - BigInt(1),
        },
        burnLog(HALF(quote)),
      ],
    });
    await expect(
      confirmPayment(user, quote.id, hash(1), chain),
    ).rejects.toThrow(/smaller than the quoted/);
    txs.clear();
    txs.set(hash(2), {
      status: "0x1",
      time: Date.now(),
      logs: [burnLog(HALF(quote)), payLog(HALF(quote))],
    });
    const done = await confirmPayment(user, quote.id, hash(2), chain);
    expect(done.status).toBe("confirmed");

    // The plan as every request sees it (same lookup as sessions).
    const { key } = await createApiKey(user.id, "test");
    expect((await getUserByApiKey(key))?.plan).toBe("pro");
    const { rows } = await db.query<{ days: number }>(
      "SELECT round(extract(epoch FROM current_period_end - now()) / 86400)::int AS days FROM subscriptions WHERE user_id=$1",
      [user.id],
    );
    expect(rows[0].days).toBe(30);

    // The same transaction cannot pay twice.
    const again = await createQuote(user, chain);
    await expect(
      confirmPayment(user, again.id, hash(2), chain),
    ).rejects.toThrow(PaymentError);
  });

  it("falls back to Free when the paid month is over", async () => {
    const { key } = await createApiKey(user.id, "expiry");
    await db.query(
      "UPDATE subscriptions SET current_period_end = now() - interval '1 day' WHERE user_id=$1",
      [user.id],
    );
    expect((await getUserByApiKey(key))?.plan).toBe("free");
    await db.query(
      "UPDATE subscriptions SET current_period_end = now() + interval '30 days' WHERE user_id=$1",
      [user.id],
    );
  });

  it("rejects transfers from another wallet, failed transactions and other users' quotes", async () => {
    const txs = new Map<string, FakeTx>();
    const chain = fakeChain("0.5", txs);
    const quote = await createQuote(user, chain);
    txs.set(hash(3), {
      status: "0x1",
      time: Date.now(),
      logs: [
        {
          token: TOKEN,
          from: "0x00000000000000000000000000000000000000bb",
          to: TREASURY,
          value: BigInt(quote.amount),
        },
        burnLog(HALF(quote)),
      ],
    });
    await expect(
      confirmPayment(user, quote.id, hash(3), chain),
    ).rejects.toThrow(/from your wallet/);
    txs.clear();
    txs.set(hash(4), { status: "0x0", time: Date.now(), logs: [] });
    expect(await confirmPayment(user, quote.id, hash(4), chain)).toEqual({ status: "failed", part: "burn" });
    await expect(
      confirmPayment(admin, quote.id, hash(4), chain),
    ).rejects.toThrow(/not found/);
  });

  it("rejects a transfer mined after the quote expired", async () => {
    const txs = new Map<string, FakeTx>();
    const chain = fakeChain("0.5", txs);
    const quote = await createQuote(user, chain);
    txs.set(hash(5), {
      status: "0x1",
      time: Date.now() + 60 * 60_000,
      logs: [burnLog(HALF(quote)), payLog(HALF(quote))],
    });
    await expect(
      confirmPayment(user, quote.id, hash(5), chain),
    ).rejects.toThrow(/while this quote was valid/);
  });

  it("splits the price in two and needs both halves", async () => {
    const txs = new Map<string, FakeTx>();
    const chain = fakeChain("0.5", txs);
    const quote = await createQuote(user, chain);
    expect(BigInt(quote.burnAmount) + BigInt(quote.payAmount)).toBe(BigInt(quote.amount));
    expect(quote.burnAmount).toBe(HALF(quote).toString());
    const now = Date.now();
    txs.set(hash(20), { status: "0x1", time: now, logs: [burnLog(HALF(quote))] });
    const both = { burn: hash(20), pay: hash(21) };

    // The second half is still on its way, then it failed.
    expect(await confirmTxs(user, quote.id, both, chain)).toEqual({ status: "pending" });
    txs.set(hash(21), { status: "0x0", time: now, logs: [] });
    expect(await confirmTxs(user, quote.id, both, chain)).toEqual({ status: "failed", part: "pay" });

    // Paying the treasury everything burns nothing; someone else's burn or a smaller one doesn't count.
    txs.set(hash(21), { status: "0x1", time: now, logs: [payLog(BigInt(quote.amount))] });
    await expect(confirmTxs(user, quote.id, { burn: hash(21), pay: hash(21) }, chain)).rejects.toThrow(/doesn't burn/);
    txs.set(hash(22), { status: "0x1", time: now, logs: [burnLog(HALF(quote), TREASURY)] });
    await expect(confirmTxs(user, quote.id, { burn: hash(22), pay: hash(21) }, chain)).rejects.toThrow(/doesn't burn/);
    txs.set(hash(23), { status: "0x1", time: now, logs: [burnLog(HALF(quote) - BigInt(1))] });
    await expect(confirmTxs(user, quote.id, { burn: hash(23), pay: hash(21) }, chain)).rejects.toThrow(/Less was burned/);
    await expect(confirmTxs(user, quote.id, { burn: "", pay: hash(21) }, chain)).rejects.toThrow(/transaction hash/);

    // The second half may come hours after the burn, not days.
    txs.set(hash(21), { status: "0x1", time: now + 26 * 3600_000, logs: [payLog(HALF(quote))] });
    await expect(confirmTxs(user, quote.id, both, chain)).rejects.toThrow(/while this quote was valid/);
    txs.set(hash(21), { status: "0x1", time: now + 5 * 3600_000, logs: [payLog(HALF(quote))] });
    expect((await confirmTxs(user, quote.id, both, chain)).status).toBe("confirmed");

    // A burn counts once, even with a new payment next to it.
    const next = await createQuote(user, chain);
    txs.set(hash(24), { status: "0x1", time: Date.now(), logs: [payLog(HALF(next))] });
    await expect(confirmTxs(user, next.id, { burn: hash(20), pay: hash(24) }, chain)).rejects.toThrow(/already/);
  });

  it("records what buyers burned, and burns sent from the treasury", async () => {
    const before = await treasuryStats();
    expect(before.payments).toBe(2);
    expect(BigInt(before.burnOwed)).toBe(BigInt(before.received) / BigInt(2));
    expect(before.burned).toBe(before.burnOwed);

    const txs = new Map<string, FakeTx>();
    const chain = fakeChain("0.5", txs);
    txs.set(hash(6), {
      status: "0x1",
      time: Date.now(),
      logs: [
        {
          token: TOKEN,
          from: TREASURY,
          to: BURN_ADDRESS,
          value: BigInt(before.burnOwed),
        },
      ],
    });
    await expect(recordBurn(user, hash(6), chain)).rejects.toThrow(
      /Admins only/,
    );
    expect(await recordBurn(admin, hash(6), chain)).toBe(before.burnOwed);
    await expect(recordBurn(admin, hash(6), chain)).rejects.toThrow(
      /recorded already/,
    );
    expect(BigInt((await treasuryStats()).burned)).toBe(BigInt(before.burned) * BigInt(2));
  });

  it("says how much is missing when the wallet can't cover the payment", async () => {
    await expect(
      createQuote(user, fakeChain("0.5", new Map(), BigInt(0))),
    ).rejects.toThrow(/holds 0 \$BAKU on Base\. One month of Pro is/);
  });

  it("won't quote a payment from the treasury wallet to itself", async () => {
    await expect(
      createQuote({ ...user, wallet: TREASURY }, fakeChain("0.5", new Map())),
    ).rejects.toThrow(/treasury wallet/);
  });

  it("lets the wallet open only for the account the quote was made for", async () => {
    const quote = await createQuote(user, fakeChain("0.5", new Map()));
    await expect(assertPayable(user, quote.id, WALLET, false)).resolves.toBeUndefined();
    // Signed in as someone else since the price was shown.
    await expect(assertPayable(admin, quote.id, WALLET, false)).rejects.toThrow(/signed in with/);
    await expect(assertPayable(admin, quote.id, TREASURY, false)).rejects.toThrow(/another account/);
    await expect(assertPayable({ ...user, wallet: TREASURY }, quote.id, TREASURY, false)).rejects.toThrow(/treasury wallet/);
    // Expired prices can only be finished, not started.
    await db.query("UPDATE token_payments SET quote_expires_at = now() - interval '1 minute' WHERE id=$1", [quote.id]);
    await expect(assertPayable(user, quote.id, WALLET, false)).rejects.toThrow(/expired/);
    await expect(assertPayable(user, quote.id, WALLET, true)).resolves.toBeUndefined();
  });

  it("stays closed while the token is not configured", async () => {
    delete process.env.BAKU_TOKEN_ADDRESS;
    await expect(
      createQuote(user, fakeChain("0.5", new Map())),
    ).rejects.toThrow(/not open yet/);
  });
});
