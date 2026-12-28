"use client";

import { useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { AlertCircle, Loader2, Wallet } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { prepareWalletSignInAction, walletSignInAction } from "@/lib/auth/actions";

import { useInjectedWallets, walletErrorMessage, type WalletOption } from "./injected-wallets";

export function WalletConnect() {
  const next = useSearchParams().get("next") ?? "/";
  const { wallets, ready } = useInjectedWallets();
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const connect = (wallet: WalletOption) => {
    setError(null);
    setActiveId(wallet.id);
    start(async () => {
      try {
        const accounts = (await wallet.provider.request({ method: "eth_requestAccounts" })) as string[];
        const address = accounts?.[0];
        if (!address) throw new Error("No account selected.");
        const chainHex = (await wallet.provider.request({ method: "eth_chainId" }).catch(() => "0x1")) as string;
        const prepared = await prepareWalletSignInAction(address, parseInt(chainHex, 16));
        if (!prepared.message) {
          setError(prepared.error ?? "Couldn't start sign-in.");
          return;
        }
        const signature = (await wallet.provider.request({ method: "personal_sign", params: [prepared.message, address] })) as string;
        const result = await walletSignInAction(prepared.message, signature, next);
        // On success the action redirects; we only get here on failure.
        if (result?.error) setError(result.error);
      } catch (e) {
        setError(walletErrorMessage(e));
      }
    });
  };

  return (
    <Card className="gap-6 overflow-visible">
      <CardHeader>
        <CardTitle>
          <h1 className="mb-1 text-4xl font-bold tracking-tight">Connect wallet</h1>
        </CardTitle>
        <CardDescription>Connect an EVM wallet and sign a message to continue. Signing is free and sends no transaction.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!ready ? (
          <div className="flex items-center justify-center py-6 text-sm text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin" /> Looking for wallets…
          </div>
        ) : wallets.length === 0 ? (
          <Alert>
            <Wallet />
            <AlertDescription>
              No browser wallet found. Install a wallet extension such as{" "}
              <a href="https://metamask.io/download/" target="_blank" rel="noreferrer" className="text-primary hover:underline">
                MetaMask
              </a>{" "}
              or{" "}
              <a href="https://rabby.io/" target="_blank" rel="noreferrer" className="text-primary hover:underline">
                Rabby
              </a>
              , then reload this page.
            </AlertDescription>
          </Alert>
        ) : (
          wallets.map((w) => (
            <Button key={w.id} variant="outline" className="h-12 w-full justify-start gap-3" disabled={pending} onClick={() => connect(w)}>
              {w.icon ? (
                // eslint-disable-next-line @next/next/no-img-element -- data: URI icons supplied by the wallet
                <img src={w.icon} alt="" className="size-6 rounded" />
              ) : (
                <Wallet className="size-5" />
              )}
              <span className="flex-1 text-left">{w.name}</span>
              {pending && activeId === w.id && <Loader2 className="animate-spin" />}
            </Button>
          ))
        )}
        {error && (
          <Alert variant="destructive" role="alert">
            <AlertCircle />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <p className="pt-2 text-xs text-muted-foreground">Your wallet address is your account. No email or password needed.</p>
      </CardContent>
    </Card>
  );
}
