"use client";

import { useState } from "react";

import type { TokenInfo } from "@/lib/token-info";

/** Footer token card on the public site. */
export function TokenBar({ info, name }: { info: TokenInfo; name: string }) {
  const [copied, setCopied] = useState(false);
  const copyCa = async () => {
    try {
      await navigator.clipboard.writeText(info.address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* the address stays selectable */
    }
  };
  return (
    <div className="token glass">
      <b>{info.symbol || `$${name.toUpperCase()}`}</b>
      {info.address ? <code>{info.address}</code> : <span className="soon">Contract address coming soon, on {info.chain}</span>}
      {info.address && <button type="button" className="btn glass ghost" onClick={copyCa}>{copied ? "Copied" : "Copy CA"}</button>}
      {info.address && info.buyUrl && <a className="btn glass" href={info.buyUrl} target="_blank" rel="noopener noreferrer">Buy</a>}
    </div>
  );
}
