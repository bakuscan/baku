/**
 * $BAKU plan payments: quote -> the buyer burns a share and sends the rest to
 * the treasury -> both verified on-chain -> plan active.
 * The price follows USD: a quote fixes the token amount for QUOTE_TTL_MS at the
 * market price (DEX Screener, most liquid pair on the configured chain).
 */
import { getChain } from "@/lib/chains/registry";
import { PLANS } from "@/lib/config/plans";
import { asSystem } from "@/lib/db/context";
import { createHttpClient, type HttpClient } from "@/lib/http/client";
import { chainFromDexScreener, dexTokenPairs } from "@/lib/providers/market";
import { audit, type SessionUser } from "@/lib/auth/users";
import { safeFetch } from "@/lib/security/safe-fetch";

import {
  BURN_ADDRESS,
  LATE_GRACE_MS,
  PERIOD_DAYS,
  QUOTE_TTL_MS,
  RESUME_TTL_MS,
  ZERO_ADDRESS,
  burnShare,
  isTxHash,
  readTransfers,
  sumTransfers,
  tokenAmountForUsd,
  tokenDecimals,
  tokenPaymentConfig,
  walletBalances,
  type TokenPaymentConfig,
} from "./token";
import { TOKEN_SYMBOL, formatTokenAmount } from "./format";
import { shortAddress } from "@/lib/auth/wallet";

export class PaymentError extends Error {}

export interface Quote {
  id: string;
  plan: "pro";
  usd: number;
  /** Raw units, as a decimal string. */
  amount: string;
  decimals: number;
  priceUsd: string;
  expiresAt: string;
  chainId: string;
  evmChainId: number;
  chainName: string;
  token: string;
  treasury: string;
  burnBps: number;
  /** The two halves of `amount`, raw units: burned by the buyer, and sent to the treasury. */
  burnAmount: string;
  payAmount: string;
}

const http = () => createHttpClient({ fetcher: safeFetch, budget: 20 });

function requireConfig(): TokenPaymentConfig {
  const cfg = tokenPaymentConfig();
  if (!cfg) throw new PaymentError("$BAKU payments are not open yet.");
  return cfg;
}

/** USD price of the token from its most liquid pair on the configured chain. */
export async function tokenPriceUsd(
  client: HttpClient,
  cfg: TokenPaymentConfig,
): Promise<string> {
  const pairs = (await dexTokenPairs(client, cfg.token))
    .filter(
      (p) =>
        chainFromDexScreener(p.chainId) === cfg.chainId &&
        p.baseToken.address.toLowerCase() === cfg.token.toLowerCase() &&
        p.priceUsd,
    )
    .sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0));
  const price = pairs[0]?.priceUsd;
  if (!price || !(Number(price) > 0))
    throw new PaymentError(
      "No market price for $BAKU yet. Try again shortly.",
    );
  return price;
}

/** How a payment is split; the treasury gets the odd unit. */
function split(row: Pick<QuoteRow, "token_amount" | "burn_bps">) {
  const total = BigInt(row.token_amount);
  const burn = burnShare(total, row.burn_bps);
  return { burn, pay: total - burn };
}

function toQuote(row: QuoteRow, cfg: TokenPaymentConfig): Quote {
  const { burn, pay } = split(row);
  return {
    id: row.id,
    plan: "pro",
    usd: Number(row.usd_amount),
    amount: row.token_amount,
    decimals: row.token_decimals,
    priceUsd: row.price_usd,
    expiresAt: new Date(row.quote_expires_at).toISOString(),
    chainId: row.chain_id,
    evmChainId: cfg.evmChainId,
    chainName: getChain(row.chain_id)?.name ?? row.chain_id,
    token: row.token_address,
    treasury: row.treasury_address,
    burnBps: row.burn_bps,
    burnAmount: burn.toString(),
    payAmount: pay.toString(),
  };
}

type QuoteRow = {
  id: string;
  user_id: string;
  usd_amount: string;
  token_amount: string;
  token_decimals: number;
  price_usd: string;
  quote_expires_at: string;
  chain_id: string;
  token_address: string;
  treasury_address: string;
  burn_bps: number;
  status: "quoted" | "confirmed";
  created_at: string;
};

/**
 * Fails early, with the numbers, when the wallet can't cover the payment: wallets
 * refuse such a transfer with a vague "Unexpected error". An unreachable RPC skips the check.
 */
async function checkFunds(
  client: HttpClient,
  cfg: TokenPaymentConfig,
  wallet: string,
  amount: bigint,
  decimals: number,
) {
  const have = await walletBalances(client, cfg.chainId, cfg.token, wallet).catch(() => null);
  if (!have) return;
  const chain = cfg.chainName;
  if (have.token < amount)
    throw new PaymentError(
      `Your wallet ${shortAddress(wallet)} holds ${formatTokenAmount(have.token, decimals)} ${TOKEN_SYMBOL} on ${chain}. One month of Pro is ${formatTokenAmount(amount, decimals)} ${TOKEN_SYMBOL} right now.`,
    );
  if (have.native === BigInt(0))
    throw new PaymentError(
      `Your wallet ${shortAddress(wallet)} has no ETH on ${chain} to pay the network fee. Add a little ETH there, then try again.`,
    );
}

/** Fixes a price for one month of Pro. */
export async function createQuote(
  user: SessionUser,
  client: HttpClient = http(),
): Promise<Quote> {
  const cfg = requireConfig();
  const plan = PLANS.find((p) => p.id === "pro")!;
  if (user.plan === "enterprise")
    throw new PaymentError("Your account is on Enterprise already.");
  if (user.wallet.toLowerCase() === cfg.treasury.toLowerCase())
    throw new PaymentError(
      "This is the treasury wallet, so a payment would only send tokens to itself. Pay from another wallet.",
    );
  const [price, decimals] = await Promise.all([
    tokenPriceUsd(client, cfg),
    tokenDecimals(client, cfg.chainId, cfg.token),
  ]);
  const amount = tokenAmountForUsd(plan.priceMonthlyUsd!, price, decimals);
  if (!amount || amount <= BigInt(0))
    throw new PaymentError("Couldn't price the plan in $BAKU.");
  await checkFunds(client, cfg, user.wallet, amount, decimals);
  const row = await asSystem(async (q) => {
    const { rows } = await q.query<QuoteRow>(
      `INSERT INTO token_payments (user_id, plan, period_days, usd_amount, token_amount, token_decimals, price_usd, chain_id, token_address, treasury_address, burn_bps, quote_expires_at)
       VALUES ($1,'pro',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [
        user.id,
        PERIOD_DAYS,
        plan.priceMonthlyUsd,
        amount.toString(),
        decimals,
        price,
        cfg.chainId,
        cfg.token,
        cfg.treasury,
        cfg.burnBps,
        new Date(Date.now() + QUOTE_TTL_MS),
      ],
    );
    return rows[0];
  });
  return toQuote(row, cfg);
}

/**
 * The last check before a wallet sends anything: the quote belongs to the account
 * signed in right now, on the wallet the page is about to use, and can still be paid.
 */
export async function assertPayable(
  user: SessionUser,
  quoteId: string,
  wallet: string,
  resuming: boolean,
): Promise<void> {
  const cfg = requireConfig();
  if (user.wallet.toLowerCase() !== wallet.toLowerCase())
    throw new PaymentError(
      `You are signed in with ${shortAddress(user.wallet)} now. Reload the page before paying.`,
    );
  const { rows } = await asSystem((q) =>
    q.query<QuoteRow>("SELECT * FROM token_payments WHERE id=$1 AND user_id=$2", [quoteId, user.id]),
  );
  const quote = rows[0];
  if (!quote) throw new PaymentError("This price belongs to another account. Get a new price.");
  if (quote.status === "confirmed") throw new PaymentError("This quote is paid already.");
  if (
    [cfg.treasury, quote.treasury_address].some((t) => t.toLowerCase() === user.wallet.toLowerCase())
  )
    throw new PaymentError("This is the treasury wallet. Pay from another wallet.");
  const until = resuming
    ? new Date(quote.created_at).getTime() + RESUME_TTL_MS
    : new Date(quote.quote_expires_at).getTime();
  if (Date.now() > until) throw new PaymentError("This price has expired. Get a new price.");
}

export type ConfirmResult =
  | { status: "confirmed"; until: string }
  | { status: "pending" }
  /** One of the two transactions failed on-chain and has to be sent again. */
  | { status: "failed"; part: "burn" | "pay" };

/** The two transactions of a payment. They may be the same one when a wallet batches them. */
export interface PaymentTxs {
  burn?: string;
  pay: string;
}

/**
 * Verifies that a quote is paid in full: the buyer's own wallet burned its share
 * and sent the rest to the treasury. The burn (or the payment, when nothing is
 * burned) has to be mined while the quote was valid, plus a short grace; the other half may follow
 * within RESUME_TTL_MS. Every transaction counts for one quote only.
 */
export async function confirmPayment(
  user: SessionUser,
  quoteId: string,
  txs: PaymentTxs,
  client: HttpClient = http(),
  ip?: string | null,
): Promise<ConfirmResult> {
  requireConfig();
  const quote = await asSystem(async (q) => {
    const { rows } = await q.query<QuoteRow>(
      "SELECT * FROM token_payments WHERE id=$1 AND user_id=$2",
      [quoteId, user.id],
    );
    return rows[0];
  });
  if (!quote) throw new PaymentError("Quote not found.");
  if (quote.status === "confirmed")
    throw new PaymentError("This quote is paid already.");
  const { burn, pay } = split(quote);
  const burns = burn > BigInt(0);
  const payHash = txs.pay.trim().toLowerCase();
  const burnHash = burns ? (txs.burn ?? "").trim().toLowerCase() : "";
  if (!isTxHash(payHash) || (burns && !isTxHash(burnHash)))
    throw new PaymentError("That doesn't look like a transaction hash.");
  const used = await asSystem((q) =>
    q.query(
      "SELECT 1 FROM token_payments WHERE tx_hash=$1 UNION ALL SELECT 1 FROM token_burns WHERE tx_hash=$2",
      [payHash, burnHash],
    ),
  );
  if (used.rows.length)
    throw new PaymentError("This transaction has paid for a plan already.");

  const created = new Date(quote.created_at).getTime();
  const expires = new Date(quote.quote_expires_at).getTime();
  // The dialog stops offering an expired quote, but a wallet prompt can sit open for a while:
  // without some grace a late confirmation would burn tokens and buy nothing.
  const grace = expires + LATE_GRACE_MS;
  const minedBy = (at: Date | null, limit: number) =>
    at !== null && at.getTime() >= created - 60_000 && at.getTime() <= limit;
  const late = "The transaction was not sent while this quote was valid. Get a new quote and pay again.";

  const payTx = await readTransfers(client, quote.chain_id, payHash);
  const burnTx = !burns
    ? null
    : burnHash === payHash
      ? payTx
      : await readTransfers(client, quote.chain_id, burnHash);
  if (burnTx?.status === "failed") return { status: "failed", part: "burn" };
  if (payTx.status === "failed") return { status: "failed", part: "pay" };
  if (burnTx?.status === "pending" || payTx.status === "pending")
    return { status: "pending" };

  if (burnTx) {
    if (!minedBy(burnTx.timestamp, grace)) throw new PaymentError(late);
    const burned = [ZERO_ADDRESS, BURN_ADDRESS].reduce(
      (s, to) => s + sumTransfers(burnTx.transfers, quote.token_address, user.wallet, to),
      BigInt(0),
    );
    if (burned < burn)
      throw new PaymentError(
        burned > BigInt(0)
          ? "Less was burned than this payment needs."
          : "This transaction doesn't burn $BAKU from your wallet.",
      );
  }
  if (!minedBy(payTx.timestamp, burns ? created + RESUME_TTL_MS : grace))
    throw new PaymentError(late);
  const paid = sumTransfers(
    payTx.transfers,
    quote.token_address,
    user.wallet,
    quote.treasury_address,
  );
  if (paid < pay)
    throw new PaymentError(
      paid > BigInt(0)
        ? "The transfer is smaller than the quoted amount."
        : "This transaction doesn't send $BAKU from your wallet to the treasury.",
    );

  const until = await asSystem(async (q) => {
    const { rows: updated } = await q.query(
      "UPDATE token_payments SET status='confirmed', tx_hash=$2, confirmed_at=now() WHERE id=$1 AND status='quoted' RETURNING id",
      [quote.id, payHash],
    );
    if (!updated.length) throw new PaymentError("This quote is paid already.");
    if (burns) {
      const { rows: burnedRows } = await q.query(
        "INSERT INTO token_burns (tx_hash, chain_id, token_address, token_amount, recorded_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tx_hash) DO NOTHING RETURNING id",
        [burnHash, quote.chain_id, quote.token_address, burn.toString(), user.id],
      );
      if (!burnedRows.length)
        throw new PaymentError("This transaction has paid for a plan already.");
    }
    // Extends an active paid period, otherwise starts a new one now.
    const { rows } = await q.query<{ current_period_end: string }>(
      `INSERT INTO subscriptions (user_id, plan, status, provider, provider_ref, current_period_end)
       VALUES ($1,'pro','active','baku',$2, now() + make_interval(days => $3))
       ON CONFLICT (user_id) DO UPDATE SET plan='pro', status='active', provider='baku', provider_ref=EXCLUDED.provider_ref,
         current_period_end = GREATEST(COALESCE(CASE WHEN subscriptions.plan='pro' THEN subscriptions.current_period_end END, now()), now()) + make_interval(days => $3),
         updated_at=now()
       RETURNING current_period_end`,
      [user.id, payHash, PERIOD_DAYS],
    );
    await audit(q, {
      userId: user.id,
      action: "payment.confirm",
      entityType: "token_payment",
      entityId: quote.id,
      ip,
      data: { txHash: payHash, burnTxHash: burnHash || null, amount: quote.token_amount },
    });
    return rows[0].current_period_end;
  });
  return { status: "confirmed", until: new Date(until).toISOString() };
}

// ---------------------------------------------------------------- treasury (admin)

export interface TreasuryStats {
  config: TokenPaymentConfig | null;
  decimals: number | null;
  payments: number;
  received: string;
  /** What burn_bps of each payment adds up to; buyers burn it themselves as they pay. */
  burnOwed: string;
  burned: string;
  recent: {
    id: string;
    wallet: string | null;
    amount: string;
    usd: string;
    tx: string;
    at: string;
  }[];
  burns: { tx: string; amount: string; at: string }[];
}

export async function treasuryStats(): Promise<TreasuryStats> {
  const config = tokenPaymentConfig();
  return asSystem(async (q) => {
    const { rows: pays } = await q.query<{
      token_amount: string;
      burn_bps: number;
      token_decimals: number;
    }>(
      "SELECT token_amount, burn_bps, token_decimals FROM token_payments WHERE status='confirmed'",
    );
    const { rows: burnRows } = await q.query<{
      tx_hash: string;
      token_amount: string;
      created_at: string;
    }>(
      "SELECT tx_hash, token_amount, created_at FROM token_burns ORDER BY created_at DESC",
    );
    const { rows: recent } = await q.query<{
      id: string;
      wallet: string | null;
      token_amount: string;
      usd_amount: string;
      tx_hash: string;
      confirmed_at: string;
    }>(
      `SELECT p.id, u.wallet_address AS wallet, p.token_amount, p.usd_amount, p.tx_hash, p.confirmed_at
         FROM token_payments p JOIN users u ON u.id = p.user_id
        WHERE p.status='confirmed' ORDER BY p.confirmed_at DESC LIMIT 10`,
    );
    const received = pays.reduce(
      (s, p) => s + BigInt(p.token_amount),
      BigInt(0),
    );
    const owed = pays.reduce(
      (s, p) => s + burnShare(BigInt(p.token_amount), p.burn_bps),
      BigInt(0),
    );
    const burned = burnRows.reduce(
      (s, b) => s + BigInt(b.token_amount),
      BigInt(0),
    );
    return {
      config,
      decimals: pays[0]?.token_decimals ?? null,
      payments: pays.length,
      received: received.toString(),
      burnOwed: owed.toString(),
      burned: burned.toString(),
      recent: recent.map((r) => ({
        id: r.id,
        wallet: r.wallet,
        amount: r.token_amount,
        usd: r.usd_amount,
        tx: r.tx_hash,
        at: r.confirmed_at,
      })),
      burns: burnRows
        .slice(0, 10)
        .map((b) => ({
          tx: b.tx_hash,
          amount: b.token_amount,
          at: b.created_at,
        })),
    };
  });
}

/** Records a burn after checking it moved the token from the treasury to the burn address. */
export async function recordBurn(
  admin: SessionUser,
  txHashRaw: string,
  client: HttpClient = http(),
  ip?: string | null,
): Promise<string> {
  if (admin.role !== "admin") throw new PaymentError("Admins only.");
  const txHash = txHashRaw.trim().toLowerCase();
  if (!isTxHash(txHash))
    throw new PaymentError("That doesn't look like a transaction hash.");
  const cfg = requireConfig();
  const tx = await readTransfers(client, cfg.chainId, txHash);
  if (tx.status === "pending")
    throw new PaymentError(
      "The burn transaction is not mined yet. Try again in a minute.",
    );
  if (tx.status === "failed")
    throw new PaymentError("The burn transaction failed on-chain.");
  const amount = sumTransfers(
    tx.transfers,
    cfg.token,
    cfg.treasury,
    BURN_ADDRESS,
  );
  if (amount <= BigInt(0))
    throw new PaymentError(
      "This transaction doesn't send $BAKU from the treasury to the burn address.",
    );
  await asSystem(async (q) => {
    const { rows: inserted } = await q.query(
      "INSERT INTO token_burns (tx_hash, chain_id, token_address, token_amount, recorded_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tx_hash) DO NOTHING RETURNING id",
      [txHash, cfg.chainId, cfg.token, amount.toString(), admin.id],
    );
    if (!inserted.length)
      throw new PaymentError("This burn is recorded already.");
    await audit(q, {
      userId: admin.id,
      action: "token.burn",
      entityType: "token_burn",
      entityId: txHash,
      ip,
      data: { amount: amount.toString() },
    });
  });
  return amount.toString();
}

/** The caller's paid period, for the pricing page. */
export async function paidUntil(userId: string): Promise<string | null> {
  return asSystem(async (q) => {
    const { rows } = await q.query<{ current_period_end: string | null }>(
      "SELECT current_period_end FROM subscriptions WHERE user_id=$1 AND provider='baku' AND status='active'",
      [userId],
    );
    return rows[0]?.current_period_end
      ? new Date(rows[0].current_period_end).toISOString()
      : null;
  });
}
