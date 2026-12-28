/** Pure helpers shared by the server and the payment dialog in the browser. */

export const TOKEN_SYMBOL = "$BAKU";

/** Raw units -> a readable amount, trimmed to `digits` decimals. */
export function formatTokenAmount(
  raw: bigint | string,
  decimals: number,
  digits = 2,
): string {
  const v = BigInt(raw);
  const base = BigInt(10) ** BigInt(decimals);
  const whole = (v / base).toLocaleString("en-US");
  if (digits === 0 || decimals === 0) return whole;
  const frac = (v % base)
    .toString()
    .padStart(decimals, "0")
    .slice(0, digits)
    .replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

/** Calldata for ERC-20 transfer(to, amount). */
export function encodeTransfer(to: string, amount: bigint): string {
  return (
    "0xa9059cbb" +
    to.toLowerCase().replace(/^0x/, "").padStart(64, "0") +
    amount.toString(16).padStart(64, "0")
  );
}

/** Calldata for ERC-20 burn(amount): destroys the caller's own tokens and lowers the total supply. */
export function encodeBurn(amount: bigint): string {
  return "0x42966c68" + amount.toString(16).padStart(64, "0");
}

/** Calldata for ERC-20 balanceOf(owner). */
export function encodeBalanceOf(owner: string): string {
  return "0x70a08231" + owner.toLowerCase().replace(/^0x/, "").padStart(64, "0");
}
