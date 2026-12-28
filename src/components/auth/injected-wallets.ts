"use client";

/** Browser wallets found through EIP-6963 (or a legacy window.ethereum), shared by sign-in and payments. */
import { useEffect, useState } from "react";

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

export interface WalletOption {
  id: string;
  name: string;
  icon?: string;
  provider: Eip1193Provider;
}

/** EIP-6963 provider announcement (one per installed wallet extension). */
interface AnnounceEvent extends Event {
  detail: {
    info: { uuid: string; name: string; icon: string; rdns: string };
    provider: Eip1193Provider;
  };
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
  }
}

export function useInjectedWallets() {
  const [wallets, setWallets] = useState<WalletOption[]>([]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const found = new Map<string, WalletOption>();
    const publish = () => setWallets([...found.values()]);
    const onAnnounce = (e: Event) => {
      const { info, provider } = (e as AnnounceEvent).detail;
      found.set(info.rdns || info.uuid, {
        id: info.rdns || info.uuid,
        name: info.name,
        icon: info.icon,
        provider,
      });
      publish();
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    // Older wallets only inject window.ethereum.
    const timer = setTimeout(() => {
      if (found.size === 0 && window.ethereum) {
        found.set("injected", {
          id: "injected",
          name: "Browser wallet",
          provider: window.ethereum,
        });
        publish();
      }
      setReady(true);
    }, 400);
    return () => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      clearTimeout(timer);
    };
  }, []);
  return { wallets, ready };
}

export function walletErrorMessage(e: unknown): string {
  const err = e as { code?: number; message?: string } | null;
  if (err?.code === 4001) return "Request rejected in your wallet.";
  if (err?.code === -32002)
    return "Your wallet already has a pending request. Open it to continue.";
  return err?.message
    ? `Wallet error: ${err.message}`
    : "Couldn't connect to your wallet.";
}
