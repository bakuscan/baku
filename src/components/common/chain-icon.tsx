import { CHAINS } from "@/lib/chains/registry";
import { cn } from "@/lib/utils";

/** Network logo on its brand colour (from @web3icons/core, MIT), served from /public/chains. */
export function ChainIcon({ chain, className }: { chain: string; className?: string }) {
  const def = CHAINS.find((c) => c.id === chain || c.name === chain);
  if (!def) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- tiny static SVGs
    <img src={`/chains/${def.id}.svg`} alt="" width={24} height={24} className={cn("size-5 shrink-0 rounded-full", className)} />
  );
}
