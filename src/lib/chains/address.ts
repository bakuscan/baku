/**
 * Chain-family address validation and normalisation.
 *
 * Each family has its own rules. We never assume an EVM-style address on a
 * non-EVM chain. Baku supports EVM chains and Solana.
 */
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

import type { ChainFamily } from "./types";

export type AddressKind = "account" | "token-type";

export interface AddressMatch {
  family: ChainFamily;
  normalized: string;
  kind: AddressKind;
  /** Human-readable notes, e.g. checksum status. */
  notes: string[];
}

// ---------------------------------------------------------------- EVM

export function toEvmChecksum(address: string): string {
  const lower = address.toLowerCase().replace(/^0x/, "");
  const hash = bytesToHex(keccak_256(utf8ToBytes(lower)));
  let out = "0x";
  for (let i = 0; i < lower.length; i++) {
    out += parseInt(hash[i], 16) >= 8 ? lower[i].toUpperCase() : lower[i];
  }
  return out;
}

export function validateEvmAddress(input: string): AddressMatch | null {
  if (!/^0x[0-9a-fA-F]{40}$/.test(input)) return null;
  const body = input.slice(2);
  const mixed = body !== body.toLowerCase() && body !== body.toUpperCase();
  const checksummed = toEvmChecksum(input);
  if (mixed && checksummed !== input) return null; // bad EIP-55 checksum => likely typo
  return {
    family: "evm",
    normalized: checksummed,
    kind: "account",
    notes: mixed ? ["EIP-55 checksum valid"] : ["No checksum present (all one case)"],
  };
}

// ---------------------------------------------------------------- Solana

const B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58Decode(input: string): Uint8Array | null {
  if (!input) return null;
  let value = BigInt(0);
  for (const ch of input) {
    const idx = B58_ALPHABET.indexOf(ch);
    if (idx === -1) return null;
    value = value * BigInt(58) + BigInt(idx);
  }
  const bytes: number[] = [];
  while (value > BigInt(0)) {
    bytes.unshift(Number(value & BigInt(0xff)));
    value >>= BigInt(8);
  }
  for (const ch of input) {
    if (ch !== "1") break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

export function validateSolanaAddress(input: string): AddressMatch | null {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(input)) return null;
  const decoded = base58Decode(input);
  if (!decoded || decoded.length !== 32) return null;
  return { family: "solana", normalized: input, kind: "account", notes: [] };
}

// ---------------------------------------------------------------- dispatcher

/** Returns every chain family the input could be an address for. */
export function detectAddress(input: string): AddressMatch[] {
  const s = input.trim();
  const matches: AddressMatch[] = [];
  const evm = validateEvmAddress(s);
  if (evm) matches.push(evm);
  const sol = validateSolanaAddress(s);
  if (sol) matches.push(sol);
  return matches;
}

/** True if the input has the shape of an EVM address but a broken checksum. */
export function isEvmChecksumMismatch(input: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(input) && validateEvmAddress(input) === null;
}
