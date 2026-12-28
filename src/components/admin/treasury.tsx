"use client";

import { useState, useTransition } from "react";
import { Flame, Loader2, Send } from "lucide-react";
import { toast } from "sonner";

import { recordBurnAction, recordClaimPayoutAction } from "@/app/admin-actions";
import {
  useInjectedWallets,
  walletErrorMessage,
} from "@/components/auth/injected-wallets";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ensureChain } from "@/components/billing/wallet-chain";
import { shortAddress } from "@/lib/auth/wallet";
import {
  TOKEN_SYMBOL,
  encodeTransfer,
  formatTokenAmount,
} from "@/lib/payments/format";

const BURN_ADDRESS = "0x000000000000000000000000000000000000dEaD";

/** Burns what is owed: sends it from the treasury wallet to the burn address, then records the verified transaction. */
export function BurnControls({
  pending,
  decimals,
  token,
  treasury,
  evmChainId,
  chainName,
}: {
  pending: string;
  decimals: number;
  token: string;
  treasury: string;
  evmChainId: number;
  chainName: string;
}) {
  const { wallets } = useInjectedWallets();
  const [hash, setHash] = useState("");
  const [busy, start] = useTransition();

  const record = async (tx: string) => {
    // The transaction may still be mining; retry for about two minutes.
    for (let i = 0; i < 30; i++) {
      const r = await recordBurnAction(tx);
      if (r.ok) return void toast.success(r.ok);
      if (!r.error?.includes("not mined"))
        return void toast.error(r.error ?? "Couldn't record the burn.");
      await new Promise((res) => setTimeout(res, 4000));
    }
    toast.error("Still not mined. Paste the hash below to record it later.");
  };

  const burn = () =>
    start(async () => {
      const provider = wallets[0]?.provider;
      if (!provider) return void toast.error("No browser wallet found.");
      try {
        const accounts = (await provider.request({
          method: "eth_requestAccounts",
        })) as string[];
        const from = accounts.find(
          (a) => a.toLowerCase() === treasury.toLowerCase(),
        );
        if (!from)
          return void toast.error(
            "Switch your wallet to the treasury account to burn from it.",
          );
        await ensureChain(provider, evmChainId);
        const tx = (await provider.request({
          method: "eth_sendTransaction",
          params: [
            {
              from,
              to: token,
              data: encodeTransfer(BURN_ADDRESS, BigInt(pending)),
              value: "0x0",
            },
          ],
        })) as string;
        await record(tx);
      } catch (e) {
        toast.error(walletErrorMessage(e));
      }
    });

  const nothing = BigInt(pending) <= BigInt(0);
  return (
    <div className="space-y-3">
      <Button onClick={burn} disabled={busy || nothing}>
        {busy ? (
          <Loader2 className="animate-spin" data-icon="inline-start" />
        ) : (
          <Flame data-icon="inline-start" />
        )}
        {nothing
          ? "Nothing to burn"
          : `Burn ${formatTokenAmount(pending, decimals)} ${TOKEN_SYMBOL}`}
      </Button>
      <p className="text-xs text-muted-foreground">
        Sends from the treasury wallet to {BURN_ADDRESS} on {chainName}. Burned
        from elsewhere? Record the transaction:
      </p>
      <div className="flex max-w-xl gap-2">
        <Input
          value={hash}
          onChange={(e) => setHash(e.target.value)}
          placeholder="0x… burn transaction hash"
          className="h-9 font-mono text-xs"
        />
        <Button
          variant="outline"
          size="sm"
          className="h-9"
          disabled={busy || !hash.trim()}
          onClick={() => start(() => record(hash.trim()))}
        >
          Record
        </Button>
      </div>
    </div>
  );
}

/** Pays one pending claim from the treasury wallet, or records a payout (single or batch) sent elsewhere. */
export function ClaimPayoutControls({
  claims,
  decimals,
  token,
  treasury,
  evmChainId,
}: {
  claims: { id: string; wallet: string; amount: string }[];
  decimals: number;
  token: string;
  treasury: string;
  evmChainId: number;
}) {
  const { wallets } = useInjectedWallets();
  const [hash, setHash] = useState("");
  const [busy, start] = useTransition();

  const record = async (tx: string) => {
    // The transaction may still be mining; retry for about two minutes.
    for (let i = 0; i < 30; i++) {
      const r = await recordClaimPayoutAction(tx);
      if (r.ok) return void toast.success(r.ok);
      if (!r.error?.includes("not mined"))
        return void toast.error(r.error ?? "Couldn't record the payout.");
      await new Promise((res) => setTimeout(res, 4000));
    }
    toast.error("Still not mined. Paste the hash below to record it later.");
  };

  const pay = (to: string, amount: string) =>
    start(async () => {
      const provider = wallets[0]?.provider;
      if (!provider) return void toast.error("No browser wallet found.");
      try {
        const accounts = (await provider.request({
          method: "eth_requestAccounts",
        })) as string[];
        const from = accounts.find(
          (a) => a.toLowerCase() === treasury.toLowerCase(),
        );
        if (!from)
          return void toast.error(
            "Switch your wallet to the treasury account to pay from it.",
          );
        await ensureChain(provider, evmChainId);
        const tx = (await provider.request({
          method: "eth_sendTransaction",
          params: [
            {
              from,
              to: token,
              data: encodeTransfer(to, BigInt(amount)),
              value: "0x0",
            },
          ],
        })) as string;
        await record(tx);
      } catch (e) {
        toast.error(walletErrorMessage(e));
      }
    });

  return (
    <div className="space-y-3">
      {claims.length > 0 && (
        <ul className="divide-y divide-border text-xs">
          {claims.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="font-mono">{shortAddress(c.wallet)}</span>
              <span className="tabular">
                {formatTokenAmount(c.amount, decimals)} {TOKEN_SYMBOL}
              </span>
              <Button size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => pay(c.wallet, c.amount)}>
                <Send data-icon="inline-start" /> Pay
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        Paid several at once (e.g. a batch airdrop from the treasury)? Record the transaction and every claim it covers is marked paid:
      </p>
      <div className="flex max-w-xl gap-2">
        <Input
          value={hash}
          onChange={(e) => setHash(e.target.value)}
          placeholder="0x… payout transaction hash"
          className="h-9 font-mono text-xs"
        />
        <Button
          variant="outline"
          size="sm"
          className="h-9"
          disabled={busy || !hash.trim()}
          onClick={() => start(() => record(hash.trim()))}
        >
          {busy && <Loader2 className="animate-spin" data-icon="inline-start" />}
          Record
        </Button>
      </div>
    </div>
  );
}
