"use client";

import { useEffect, useState, useTransition } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Circle,
  Coins,
  Flame,
  Loader2,
  Wallet,
} from "lucide-react";

import { checkQuoteAction, confirmPaymentAction, createPaymentQuoteAction } from "@/app/actions";
import {
  useInjectedWallets,
  walletErrorMessage,
  type WalletOption,
} from "@/components/auth/injected-wallets";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { balances, ensureChain } from "@/components/billing/wallet-chain";
import { shortAddress } from "@/lib/auth/wallet";
import {
  TOKEN_SYMBOL,
  encodeBurn,
  encodeTransfer,
  formatTokenAmount,
} from "@/lib/payments/format";
import type { Quote } from "@/lib/payments/service";

type Phase = "idle" | "quoting" | "quoted" | "sending" | "confirming" | "done";
type Part = "burn" | "pay";
/** Transactions already sent for a quote. */
type Sent = Partial<Record<Part, string>>;

const POLL_MS = 4000;
const POLL_LIMIT = 45; // about three minutes

/** A payment is two transactions: what was sent is kept, so closing the page halfway never costs the first one. */
const RESUME_MS = 24 * 60 * 60_000;
const storeKey = (wallet: string) => `baku-payment:${wallet.toLowerCase()}`;

function loadPayment(wallet: string): { quote: Quote; sent: Sent } | null {
  try {
    const saved = JSON.parse(localStorage.getItem(storeKey(wallet)) ?? "null") as { quote: Quote; sent: Sent; at: number } | null;
    return saved && Date.now() - saved.at < RESUME_MS ? saved : null;
  } catch {
    return null;
  }
}

function savePayment(wallet: string, payment: { quote: Quote; sent: Sent } | null) {
  try {
    if (payment) localStorage.setItem(storeKey(wallet), JSON.stringify({ ...payment, at: Date.now() }));
    else localStorage.removeItem(storeKey(wallet));
  } catch {
    // Private mode: the payment still works as long as the page stays open.
  }
}

/** The installed wallet that holds the signed-in account, else the first one, asked to connect. */
async function findSigner(wallets: WalletOption[], wallet: string) {
  const match = (list: unknown) => (list as string[]).find((a) => a.toLowerCase() === wallet.toLowerCase());
  for (const { provider } of wallets) {
    const from = match(await provider.request({ method: "eth_accounts" }).catch(() => []));
    if (from) return { provider, from };
  }
  const { provider } = wallets[0];
  const from = match(await provider.request({ method: "eth_requestAccounts" }));
  if (!from)
    throw new Error(`Switch your wallet to the account you signed in with (${shortAddress(wallet)}).`);
  return { provider, from };
}

function useCountdown(until: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  if (!until) return null;
  const left = Math.max(0, new Date(until).getTime() - now);
  return {
    expired: left === 0,
    label: `${Math.floor(left / 60_000)}:${String(Math.floor((left % 60_000) / 1000)).padStart(2, "0")}`,
  };
}

/** One month of Pro, paid in $BAKU from the wallet the user signed in with: one share is burned, the rest goes to the treasury. */
export function PayWithToken({
  wallet,
  label,
}: {
  wallet: string;
  label: string;
}) {
  const { wallets } = useInjectedWallets();
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent>({});
  const [sending, setSending] = useState<Part>("burn");
  const [until, setUntil] = useState<string | null>(null);
  const [, start] = useTransition();
  const countdown = useCountdown(
    phase === "quoted" && !sent.burn && !sent.pay ? (quote?.expiresAt ?? null) : null,
  );

  const getQuote = () => {
    // Nothing of an earlier price may stay payable while, or after, a new one is refused.
    setError(null);
    setQuote(null);
    setSent({});
    setPhase("quoting");
    start(async () => {
      const r = await createPaymentQuoteAction();
      if (r.quote) {
        setQuote(r.quote);
        setSent({});
        setPhase("quoted");
      } else {
        setError(r.error ?? "Couldn't get a quote.");
        setPhase("idle");
      }
    });
  };

  /** Remembers what was sent for this quote, on the page and across reloads. */
  const keep = (q: Quote, next: Sent) => {
    setSent(next);
    savePayment(wallet, { quote: q, sent: next });
  };

  // Polls until both transactions are mined and verified.
  const confirm = async (q: Quote, hashes: Sent) => {
    setError(null);
    setPhase("confirming");
    for (let i = 0; i < POLL_LIMIT; i++) {
      const r = await confirmPaymentAction(q.id, hashes.burn ?? "", hashes.pay ?? "");
      if (r.until) {
        savePayment(wallet, null);
        setUntil(r.until);
        setPhase("done");
        return;
      }
      if (r.failed) keep(q, { ...hashes, [r.failed]: undefined });
      if (r.gone) {
        savePayment(wallet, null);
        setQuote(null);
        setSent({});
        setError(r.error ?? null);
        setPhase("idle");
        return;
      }
      if (r.error) {
        setError(r.error);
        setPhase("quoted");
        return;
      }
      await new Promise((res) => setTimeout(res, POLL_MS));
    }
    setError(
      "The network is taking long to confirm. Your payment is saved here; press Check payment again in a minute.",
    );
    setPhase("quoted");
  };

  const pay = () => {
    if (!quote) return;
    if (!wallets.length && !sent.pay) {
      setError("No browser wallet found. Open this page in the browser with the wallet you signed in with.");
      return;
    }
    setError(null);
    setSending(sent.burn || !burns ? "pay" : "burn");
    setPhase("sending");
    start(async () => {
      let done = sent;
      try {
        if (!done.pay) {
          const { provider, from } = await findSigner(wallets, wallet);
          await ensureChain(provider, quote.evmChainId).catch((e: unknown) => {
            if ((e as { code?: number })?.code === 4001) throw e;
            throw new Error(`Switch your wallet to ${quote.chainName}, then try again.`);
          });
          // Check funds first: wallets reject a transfer that would fail with an unhelpful "Unexpected error".
          const have = await balances(provider, quote.token, from);
          const need = done.burn || !burns ? BigInt(quote.payAmount) : BigInt(quote.amount);
          // Right after a burn the wallet's node may lag behind, so only the first step is checked.
          if (!done.burn && have.token < need)
            throw new Error(
              `This wallet holds ${formatTokenAmount(have.token, quote.decimals)} ${TOKEN_SYMBOL} on ${quote.chainName}, and this payment needs ${formatTokenAmount(need, quote.decimals)}.`,
            );
          if (have.native === BigInt(0))
            throw new Error(`You need a little ETH on ${quote.chainName} to pay the network fee.`);
          const check = await checkQuoteAction(quote.id, from, Boolean(done.burn));
          if (check.error || !check.ok) throw new Error(check.error ?? "Couldn't check this price. Try again.");
          const send = (data: string) =>
            provider.request({
              method: "eth_sendTransaction",
              params: [{ from, to: quote.token, data, value: "0x0" }],
            }) as Promise<string>;
          if (burns && !done.burn) {
            done = { ...done, burn: await send(encodeBurn(BigInt(quote.burnAmount))) };
            keep(quote, done);
          }
          setSending("pay");
          done = { ...done, pay: await send(encodeTransfer(quote.treasury, BigInt(quote.payAmount))) };
          keep(quote, done);
        }
        await confirm(quote, done);
      } catch (e) {
        const reason =
          e instanceof Error && !(e as { code?: number }).code ? e.message : walletErrorMessage(e);
        setError(done.burn && !done.pay ? `${reason} The burn went through and is saved. Send the second half within 24 hours to finish.` : reason);
        setPhase("quoted");
      }
    });
  };

  const burns = quote ? BigInt(quote.burnAmount) > BigInt(0) : false;
  const started = Boolean(sent.burn || sent.pay);
  const amount = quote ? formatTokenAmount(quote.amount, quote.decimals) : null;
  const busy =
    phase === "quoting" || phase === "sending" || phase === "confirming";

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (busy) return;
        setOpen(o);
        if (!o || phase === "done") return;
        const saved = loadPayment(wallet);
        if (saved) {
          setError(null);
          setQuote(saved.quote);
          setSent(saved.sent);
          setPhase("quoted");
        } else getQuote();
      }}
    >
      <DialogTrigger asChild>
        <Button className="w-full">
          <Coins data-icon="inline-start" /> {label}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Pay with {TOKEN_SYMBOL}</DialogTitle>
          <DialogDescription>
            One month of Pro, paid from {shortAddress(wallet)}.
          </DialogDescription>
        </DialogHeader>

        {phase === "done" ? (
          <div className="flex flex-col items-center gap-2 py-4 text-center">
            <CheckCircle2 className="size-10 text-success" />
            <div className="text-lg font-semibold">Pro is active</div>
            <p className="text-sm text-muted-foreground">
              Paid until{" "}
              {until
                ? new Date(until).toLocaleDateString("en-US", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })
                : "—"}
              .
            </p>
            <Button className="mt-2" onClick={() => setOpen(false)}>
              Done
            </Button>
          </div>
        ) : phase === "quoting" || !quote ? (
          <div className="flex flex-col items-center justify-center gap-4 py-8 text-center text-sm text-muted-foreground">
            {phase === "quoting" ? (
              <span className="flex items-center gap-2">
                <Loader2 className="size-4 animate-spin" /> Getting the current
                price…
              </span>
            ) : (
              <>
                {error && (
                  <span role="alert" className="text-critical">
                    {error}
                  </span>
                )}
                <Button variant="outline" onClick={getQuote}>
                  Get a new price
                </Button>
              </>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-muted/30 p-4 text-center">
              <div className="text-3xl font-semibold tabular">{amount}</div>
              <div className="text-sm text-muted-foreground">
                {TOKEN_SYMBOL} ≈ ${quote.usd} on {quote.chainName}
              </div>
              <div className="mt-2 text-xs text-muted-foreground tabular">
                {started
                  ? "Price locked for this payment"
                  : countdown?.expired
                  ? "Quote expired"
                  : `Price held for ${countdown?.label ?? "15:00"}`}
              </div>
            </div>

            <ol className="space-y-2 text-sm">
              {(burns ? (["burn", "pay"] as const) : (["pay"] as const)).map((part) => (
                <li key={part} className="flex items-center gap-3">
                  {sent[part] ? (
                    <CheckCircle2 className="size-5 shrink-0 text-success" aria-label="Sent" />
                  ) : phase === "sending" && sending === part ? (
                    <Loader2 className="size-5 shrink-0 animate-spin text-primary" aria-label="Waiting for your wallet" />
                  ) : part === "burn" ? (
                    <Flame className="size-5 shrink-0 text-primary" aria-hidden />
                  ) : (
                    <Circle className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                  )}
                  <span className="flex-1">
                    {part === "burn"
                      ? `Burn ${quote.burnBps / 100}%, gone for good`
                      : `${100 - quote.burnBps / 100}% to the treasury, ${shortAddress(quote.treasury)}`}
                  </span>
                  <span className="tabular text-muted-foreground">
                    {formatTokenAmount(part === "burn" ? quote.burnAmount : quote.payAmount, quote.decimals, 0)}
                  </span>
                </li>
              ))}
            </ol>
            {burns && !started && (
              <p className="text-xs text-muted-foreground">Your wallet asks twice: once to burn, once to pay.</p>
            )}

            {error && (
              <Alert variant="destructive" role="alert">
                <AlertCircle />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            {countdown?.expired && phase === "quoted" ? (
              <Button className="w-full" size="lg" onClick={getQuote}>
                Get a new price
              </Button>
            ) : (
              <Button
                className="w-full"
                size="lg"
                disabled={busy}
                onClick={pay}
              >
                {busy ? (
                  <Loader2 className="animate-spin" data-icon="inline-start" />
                ) : (
                  <Wallet data-icon="inline-start" />
                )}
                {phase === "sending"
                  ? sending === "burn"
                    ? "Confirm the burn in your wallet…"
                    : "Confirm the payment in your wallet…"
                  : phase === "confirming"
                    ? "Waiting for the network…"
                    : sent.pay
                      ? "Check payment"
                      : sent.burn
                        ? "Send the second half"
                        : `Pay ${amount} ${TOKEN_SYMBOL}`}
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
