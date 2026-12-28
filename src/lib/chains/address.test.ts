import { describe, expect, it } from "vitest";

import {
  base58Decode,
  detectAddress,
  isEvmChecksumMismatch,
  toEvmChecksum,
  validateEvmAddress,
  validateSolanaAddress,
} from "./address";
import { CHAINS, getChain } from "./registry";

const USDC_ETH = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const USDC_SOL = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

describe("EVM addresses", () => {
  it("computes EIP-55 checksums", () => {
    expect(toEvmChecksum(USDC_ETH.toLowerCase())).toBe(USDC_ETH);
    // Vectors from EIP-55
    expect(toEvmChecksum("0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed")).toBe("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed");
    expect(toEvmChecksum("0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359")).toBe("0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359");
  });

  it("accepts lowercase and valid checksums, rejects bad checksums", () => {
    expect(validateEvmAddress(USDC_ETH.toLowerCase())?.normalized).toBe(USDC_ETH);
    expect(validateEvmAddress(USDC_ETH)).not.toBeNull();
    const broken = USDC_ETH.replace("A0b8", "a0B8");
    expect(validateEvmAddress(broken)).toBeNull();
    expect(isEvmChecksumMismatch(broken)).toBe(true);
    expect(validateEvmAddress("0x1234")).toBeNull();
  });
});

describe("Solana addresses", () => {
  it("decodes base58 to 32 bytes", () => {
    expect(base58Decode(USDC_SOL)?.length).toBe(32);
    expect(validateSolanaAddress(USDC_SOL)).not.toBeNull();
    expect(validateSolanaAddress("11111111111111111111111111111111")).not.toBeNull();
  });

  it("rejects invalid base58", () => {
    expect(validateSolanaAddress("0OIl" + "1".repeat(30))).toBeNull();
    expect(validateSolanaAddress("abc")).toBeNull();
  });
});

describe("detectAddress", () => {
  it("routes formats to families", () => {
    expect(detectAddress(USDC_ETH).map((m) => m.family)).toEqual(["evm"]);
    expect(detectAddress(USDC_SOL).map((m) => m.family)).toEqual(["solana"]);
    // Only EVM and Solana are supported: Move and TON formats are not addresses here.
    expect(detectAddress("0x2::sui::SUI")).toEqual([]);
    expect(detectAddress("0x" + "a".repeat(64))).toEqual([]);
    expect(detectAddress("hello")).toEqual([]);
  });
});

describe("chain registry", () => {
  it("has unique ids and valid explorer URLs", () => {
    const ids = CHAINS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of CHAINS) {
      expect(c.explorer.address("x")).toMatch(/^https:\/\//);
      expect(c.rpcEnvVar).toMatch(/^RPC_URL_[A-Z]+$/);
    }
    expect(getChain("base")?.evmChainId).toBe(8453);
    expect(new Set(CHAINS.map((c) => c.family))).toEqual(new Set(["evm", "solana"]));
  });
});

describe("Ink", () => {
  it("is registered as an EVM chain with its own market ids", () => {
    const ink = getChain("ink");
    expect(ink).toMatchObject({ family: "evm", evmChainId: 57073, providerIds: { dexscreener: "ink", geckoterminal: "ink" } });
    expect(ink?.providerIds.goplus).toBeUndefined();
  });
});
