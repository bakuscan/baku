/**
 * A test EVM wallet for Playwright: injects an EIP-1193 provider into the page
 * whose signatures are produced in Node with a throwaway private key.
 */
import { randomBytes } from "node:crypto";

import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { Page } from "@playwright/test";

import { personalMessageHash } from "../../src/lib/auth/wallet";

export async function connectTestWallet(page: Page, next = "/") {
  const key = randomBytes(32);
  const pub = secp256k1.getPublicKey(key, false);
  const address = `0x${bytesToHex(keccak_256(pub.subarray(1)).subarray(12))}`;

  await page.exposeFunction("__testWalletSign", (message: string) => {
    const sig = secp256k1.sign(personalMessageHash(message), key, { prehash: false, format: "recovered" });
    return `0x${bytesToHex(sig.subarray(1))}${(sig[0] + 27).toString(16)}`;
  });
  await page.addInitScript((addr: string) => {
    const w = window as unknown as { ethereum: unknown; __testWalletSign: (m: string) => Promise<string> };
    w.ethereum = {
      async request({ method, params }: { method: string; params?: unknown[] }) {
        if (method === "eth_requestAccounts" || method === "eth_accounts") return [addr];
        if (method === "eth_chainId") return "0x1";
        if (method === "personal_sign") return w.__testWalletSign(String(params?.[0]));
        throw new Error(`Unsupported method ${method}`);
      },
    };
  }, address);

  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByRole("button", { name: "Browser wallet" }).click();
  await page.waitForURL((url) => url.pathname === next);
  return address;
}
