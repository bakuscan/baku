"use client";

/** Wallet helpers for token transfers: getting onto the right chain and reading balances first. */
import type { Eip1193Provider } from "@/components/auth/injected-wallets";
import { CHAINS } from "@/lib/chains/registry";
import { encodeBalanceOf } from "@/lib/payments/format";

const isUnknownChain = (e: unknown) => {
  const err = e as { code?: number; message?: string; data?: { originalError?: { code?: number } } } | null;
  return (
    err?.code === 4902 ||
    err?.data?.originalError?.code === 4902 ||
    /unrecognized chain|unknown chain|not been added|add.*chain/i.test(err?.message ?? "")
  );
};

/** Switches the wallet to `evmChainId`, adding the network first when the wallet doesn't know it. */
export async function ensureChain(provider: Eip1193Provider, evmChainId: number): Promise<void> {
  const current = (await provider.request({ method: "eth_chainId" })) as string;
  if (parseInt(current, 16) === evmChainId) return;
  const chainId = `0x${evmChainId.toString(16)}`;
  const chain = CHAINS.find((c) => c.evmChainId === evmChainId);
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
  } catch (e) {
    if (!isUnknownChain(e) || !chain?.publicRpcUrl) throw e;
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId,
          chainName: chain.name,
          nativeCurrency: { name: chain.nativeSymbol, symbol: chain.nativeSymbol, decimals: 18 },
          rpcUrls: [chain.publicRpcUrl],
          blockExplorerUrls: [chain.explorer.baseUrl],
        },
      ],
    });
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
  }
}

/** The wallet's token balance and native (gas) balance, in raw units, read through the wallet's own RPC. */
export async function balances(
  provider: Eip1193Provider,
  token: string,
  owner: string,
): Promise<{ token: bigint; native: bigint }> {
  const [raw, native] = (await Promise.all([
    provider.request({ method: "eth_call", params: [{ to: token, data: encodeBalanceOf(owner) }, "latest"] }),
    provider.request({ method: "eth_getBalance", params: [owner, "latest"] }),
  ])) as [string, string];
  return { token: BigInt(raw && raw !== "0x" ? raw : "0x0"), native: BigInt(native || "0x0") };
}
