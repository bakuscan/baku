"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import { toast } from "sonner";

import { TOKEN } from "@/lib/token";

/** The token's contract, copied with one press, and where to buy it. */
export function TokenCard() {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(id);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(TOKEN.address);
      setCopied(true);
    } catch {
      toast.error("Could not copy. Select the address and copy it.");
    }
  };

  return (
    <div className="hm-token">
      <div className="hm-token-top">
        <p>
          <strong>{TOKEN.symbol}</strong>
          <span>on {TOKEN.chain}</span>
        </p>
        <a href={TOKEN.buyUrl} target="_blank" rel="noopener noreferrer" className="hm-btn" aria-label={`Buy ${TOKEN.symbol} on Pons`}>
          Buy
          <ArrowUpRight size={16} aria-hidden />
        </a>
      </div>
      <div className="hm-token-ca">
        <code>{TOKEN.address}</code>
        <button type="button" onClick={copy} aria-label={copied ? "Contract address copied" : "Copy contract address"} title="Copy contract address">
          {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
        </button>
      </div>
      <span className="sr-only" aria-live="polite">{copied ? "Contract address copied" : ""}</span>
    </div>
  );
}
