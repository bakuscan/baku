/**
 * $BAKU rewards for subscribers: claim -> pending -> paid from the treasury.
 * Anyone on an active paid plan claims BAKU_CLAIM_AMOUNT once per calendar
 * month (UTC) to the wallet they signed in with. Admins send the tokens and the
 * payout transaction is verified on-chain before claims are marked paid.
 */
import { asSystem } from "@/lib/db/context";
import { createHttpClient, type HttpClient } from "@/lib/http/client";
import { audit, type SessionUser } from "@/lib/auth/users";
import { toEvmChecksum } from "@/lib/chains/address";
import { safeFetch } from "@/lib/security/safe-fetch";

import { PaymentError } from "./service";
import {
  isTxHash,
  parseDecimal,
  readTransfers,
  sumTransfers,
  tokenDecimals,
  tokenPaymentConfig,
  type TokenPaymentConfig,
} from "./token";

export interface ClaimConfig extends TokenPaymentConfig {
  /** Whole tokens per subscriber per month, as a plain decimal string. */
  amount: string;
}

/** Claims open once the token is configured and BAKU_CLAIM_AMOUNT is a positive number. */
export function claimConfig(
  env: Record<string, string | undefined> = process.env,
): ClaimConfig | null {
  const cfg = tokenPaymentConfig(env);
  const amount = env.BAKU_CLAIM_AMOUNT?.trim() ?? "";
  if (!cfg || !parseDecimal(amount)) return null;
  return { ...cfg, amount };
}

/** Whole tokens -> raw units. Fractions beyond the token's decimals are dropped. */
export function rawAmount(whole: string, decimals: number): bigint {
  const [num, den] = parseDecimal(whole) ?? [BigInt(0), BigInt(1)];
  return (num * BigInt(10) ** BigInt(decimals)) / den;
}

/** The claim period for a moment: its calendar month in UTC, 'YYYY-MM'. */
export const claimPeriod = (at: Date = new Date()) => at.toISOString().slice(0, 7);

export const isSubscriber = (user: SessionUser) =>
  user.plan === "pro" || user.plan === "enterprise";

const isWallet = (v: string) => /^0x[0-9a-fA-F]{40}$/.test(v);

const http = () => createHttpClient({ fetcher: safeFetch, budget: 20 });

export interface Claim {
  id: string;
  period: string;
  amount: string;
  decimals: number;
  wallet: string;
  status: "pending" | "paid";
  tx: string | null;
  createdAt: string;
  paidAt: string | null;
}

type ClaimRow = {
  id: string;
  user_id: string;
  period: string;
  wallet_address: string;
  token_amount: string;
  token_decimals: number;
  status: "pending" | "paid";
  payout_tx_hash: string | null;
  created_at: string;
  paid_at: string | null;
};

const toClaim = (r: ClaimRow): Claim => ({
  id: r.id,
  period: r.period,
  amount: r.token_amount,
  decimals: r.token_decimals,
  wallet: toEvmChecksum(r.wallet_address),
  status: r.status,
  tx: r.payout_tx_hash,
  createdAt: new Date(r.created_at).toISOString(),
  paidAt: r.paid_at ? new Date(r.paid_at).toISOString() : null,
});

/** The caller's claims, newest first. */
export async function listClaims(userId: string): Promise<Claim[]> {
  return asSystem(async (q) => {
    const { rows } = await q.query<ClaimRow>(
      "SELECT * FROM token_claims WHERE user_id=$1 ORDER BY period DESC LIMIT 24",
      [userId],
    );
    return rows.map(toClaim);
  });
}

/** Claims this month's reward for an active subscriber. */
export async function createClaim(
  user: SessionUser,
  client: HttpClient = http(),
  ip?: string | null,
): Promise<Claim> {
  const cfg = claimConfig();
  if (!cfg) throw new PaymentError("$BAKU claims are not open yet.");
  if (!isSubscriber(user))
    throw new PaymentError("Claims are for subscribers. Upgrade to Pro to claim.");
  if (!isWallet(user.wallet))
    throw new PaymentError("Sign in with a wallet to claim.");
  const period = claimPeriod();
  const claimed = await asSystem((q) =>
    q.query("SELECT 1 FROM token_claims WHERE user_id=$1 AND period=$2", [user.id, period]),
  );
  if (claimed.rows.length)
    throw new PaymentError("You've claimed this month already.");
  const decimals = await tokenDecimals(client, cfg.chainId, cfg.token);
  const amount = rawAmount(cfg.amount, decimals);
  if (amount <= BigInt(0)) throw new PaymentError("The claim amount is not set.");
  return asSystem(async (q) => {
    const { rows } = await q.query<ClaimRow>(
      `INSERT INTO token_claims (user_id, period, plan, wallet_address, token_amount, token_decimals, chain_id, token_address)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (user_id, period) DO NOTHING RETURNING *`,
      [user.id, period, user.plan, user.wallet.toLowerCase(), amount.toString(), decimals, cfg.chainId, cfg.token],
    );
    if (!rows.length) throw new PaymentError("You've claimed this month already.");
    await audit(q, {
      userId: user.id,
      action: "claim.create",
      entityType: "token_claim",
      entityId: rows[0].id,
      ip,
      data: { period, amount: amount.toString() },
    });
    return toClaim(rows[0]);
  });
}

// ---------------------------------------------------------------- payouts (admin)

export interface PendingClaims {
  count: number;
  total: string;
  decimals: number | null;
  claims: (Claim & { userId: string })[];
}

export async function pendingClaims(): Promise<PendingClaims> {
  return asSystem(async (q) => {
    const { rows } = await q.query<ClaimRow>(
      "SELECT * FROM token_claims WHERE status='pending' ORDER BY created_at",
    );
    return {
      count: rows.length,
      total: rows.reduce((s, r) => s + BigInt(r.token_amount), BigInt(0)).toString(),
      decimals: rows[0]?.token_decimals ?? null,
      claims: rows.slice(0, 50).map((r) => ({ ...toClaim(r), userId: r.user_id })),
    };
  });
}

/**
 * Marks pending claims paid by `txHash`: each claim needs a transfer of the
 * token from the treasury to its wallet. One transaction can pay many claims;
 * a wallet with several pending claims is paid oldest first while the amount lasts.
 * Returns the number of claims paid.
 */
export async function recordClaimPayout(
  admin: SessionUser,
  txHashRaw: string,
  client: HttpClient = http(),
  ip?: string | null,
): Promise<number> {
  if (admin.role !== "admin") throw new PaymentError("Admins only.");
  const txHash = txHashRaw.trim().toLowerCase();
  if (!isTxHash(txHash))
    throw new PaymentError("That doesn't look like a transaction hash.");
  const cfg = tokenPaymentConfig();
  if (!cfg) throw new PaymentError("$BAKU claims are not open yet.");
  const used = await asSystem((q) =>
    q.query("SELECT 1 FROM token_claims WHERE payout_tx_hash=$1", [txHash]),
  );
  if (used.rows.length) throw new PaymentError("This payout is recorded already.");
  const tx = await readTransfers(client, cfg.chainId, txHash);
  if (tx.status === "pending")
    throw new PaymentError("The payout transaction is not mined yet. Try again in a minute.");
  if (tx.status === "failed")
    throw new PaymentError("The payout transaction failed on-chain.");

  return asSystem(async (q) => {
    const { rows } = await q.query<ClaimRow>(
      "SELECT * FROM token_claims WHERE status='pending' AND chain_id=$1 AND lower(token_address)=lower($2) ORDER BY created_at FOR UPDATE",
      [cfg.chainId, cfg.token],
    );
    const left = new Map<string, bigint>();
    const paid: string[] = [];
    for (const r of rows) {
      if (!left.has(r.wallet_address))
        left.set(r.wallet_address, sumTransfers(tx.transfers, cfg.token, cfg.treasury, r.wallet_address));
      const amount = BigInt(r.token_amount);
      const available = left.get(r.wallet_address)!;
      if (available < amount) continue;
      left.set(r.wallet_address, available - amount);
      paid.push(r.id);
    }
    if (!paid.length)
      throw new PaymentError(
        "This transaction doesn't send $BAKU from the treasury to any wallet with a pending claim.",
      );
    await q.query(
      "UPDATE token_claims SET status='paid', payout_tx_hash=$2, paid_by=$3, paid_at=now() WHERE id = ANY($1::uuid[])",
      [paid, txHash, admin.id],
    );
    await audit(q, {
      userId: admin.id,
      action: "claim.payout",
      entityType: "token_claim",
      entityId: txHash,
      ip,
      data: { claims: paid.length },
    });
    return paid.length;
  });
}
