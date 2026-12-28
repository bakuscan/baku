/**
 * Sign-In with Ethereum (EIP-4361) message building and verification.
 * Framework-independent; unit tested. Wallets sign the message with
 * `personal_sign` (EIP-191), and the server recovers the signer address.
 * Smart-contract wallets (EIP-1271) are not supported: they need an RPC call.
 */
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";

import { toEvmChecksum } from "@/lib/chains/address";

export const SIGN_IN_STATEMENT = "Sign in to Baku. This request does not trigger a transaction or cost any gas.";
/** How long a prepared sign-in message stays valid. */
export const SIGN_IN_TTL_MS = 10 * 60_000;

export interface SignInFields {
  domain: string;
  address: string;
  uri: string;
  chainId: number;
  nonce: string;
  issuedAt: string;
  expirationTime: string;
}

export class WalletAuthError extends Error {}

export function isEvmAddress(value: unknown): value is string {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value);
}

export function buildSignInMessage(f: SignInFields): string {
  return [
    `${f.domain} wants you to sign in with your Ethereum account:`,
    toEvmChecksum(f.address),
    "",
    SIGN_IN_STATEMENT,
    "",
    `URI: ${f.uri}`,
    "Version: 1",
    `Chain ID: ${f.chainId}`,
    `Nonce: ${f.nonce}`,
    `Issued At: ${f.issuedAt}`,
    `Expiration Time: ${f.expirationTime}`,
  ].join("\n");
}

export function parseSignInMessage(message: string): SignInFields | null {
  const lines = message.split("\n");
  const head = /^(\S+) wants you to sign in with your Ethereum account:$/.exec(lines[0] ?? "");
  if (!head || !isEvmAddress(lines[1]) || lines[3] !== SIGN_IN_STATEMENT) return null;
  const field = (name: string) => lines.find((l) => l.startsWith(`${name}: `))?.slice(name.length + 2);
  const chainId = Number(field("Chain ID"));
  const fields = {
    domain: head[1],
    address: lines[1],
    uri: field("URI"),
    chainId,
    nonce: field("Nonce"),
    issuedAt: field("Issued At"),
    expirationTime: field("Expiration Time"),
  };
  if (!fields.uri || !Number.isSafeInteger(chainId) || chainId <= 0 || !fields.nonce || !fields.issuedAt || !fields.expirationTime) return null;
  const parsed = fields as SignInFields;
  // Only accept messages in the exact canonical form we produce.
  return buildSignInMessage(parsed) === message ? parsed : null;
}

/** EIP-191 `personal_sign` digest of a UTF-8 message. */
export function personalMessageHash(message: string): Uint8Array {
  const body = utf8ToBytes(message);
  return keccak_256(concatBytes(utf8ToBytes(`\x19Ethereum Signed Message:\n${body.length}`), body));
}

/** Address (EIP-55 checksummed) that produced a 65-byte r‖s‖v signature over `message`. */
export function recoverPersonalSigner(message: string, signature: string): string {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) throw new WalletAuthError("Malformed signature.");
  const sig = hexToBytes(signature.slice(2));
  let v = sig[64];
  if (v >= 27) v -= 27;
  if (v !== 0 && v !== 1) throw new WalletAuthError("Malformed signature.");
  // noble's "recovered" format is recovery‖r‖s.
  const recovered = concatBytes(new Uint8Array([v]), sig.subarray(0, 64));
  let publicKey: Uint8Array;
  try {
    publicKey = secp256k1.recoverPublicKey(recovered, personalMessageHash(message), { prehash: false });
  } catch {
    throw new WalletAuthError("Invalid signature.");
  }
  const uncompressed = secp256k1.Point.fromBytes(publicKey).toBytes(false);
  return toEvmChecksum(`0x${bytesToHex(keccak_256(uncompressed.subarray(1)).subarray(12))}`);
}

/** Verifies a signed sign-in message and returns the signer's checksummed address. */
export function verifySignIn(input: {
  message: string;
  signature: string;
  expectedDomain: string;
  expectedNonce: string;
  now?: Date;
}): string {
  const fields = parseSignInMessage(input.message);
  if (!fields) throw new WalletAuthError("Unrecognised sign-in message.");
  if (fields.domain !== input.expectedDomain) throw new WalletAuthError("This sign-in request was made for another site.");
  if (fields.nonce !== input.expectedNonce) throw new WalletAuthError("This sign-in request has expired. Try again.");
  const now = (input.now ?? new Date()).getTime();
  const expires = Date.parse(fields.expirationTime);
  if (!Number.isFinite(expires) || expires < now) throw new WalletAuthError("This sign-in request has expired. Try again.");
  const signer = recoverPersonalSigner(input.message, input.signature);
  if (signer.toLowerCase() !== fields.address.toLowerCase()) throw new WalletAuthError("The signature doesn't match this wallet.");
  return signer;
}

export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}
