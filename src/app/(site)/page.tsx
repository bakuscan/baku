import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { Landing } from "@/components/site/landing";
import { HeroCaBar, TokenBar } from "@/components/site/token-bar";
import { BRAND } from "@/lib/brand";
import { TOKEN } from "@/lib/token";
import { getTokenInfo } from "@/lib/token-info";

export const metadata: Metadata = {
  title: { absolute: `${BRAND.name}: ${BRAND.tagline}` },
  description: "Paste a site, contract, GitHub repo, X handle or $TICKER. The scan opens it, tests it and scores the evidence, with a link to the proof for every finding.",
};

/** The token card reads the admin panel's settings on every request, so a new CA shows without a redeploy. */
async function LiveTokenBar() {
  await connection();
  return <TokenBar info={await getTokenInfo()} name={BRAND.name} />;
}

async function LiveHeroCaBar() {
  await connection();
  return <HeroCaBar info={await getTokenInfo()} name={BRAND.name} />;
}

export default function HomePage() {
  return (
    <Landing
      heroTokenSlot={
        <Suspense fallback={<HeroCaBar info={{ ...TOKEN }} name={BRAND.name} />}>
          <LiveHeroCaBar />
        </Suspense>
      }
      tokenSlot={
        <Suspense fallback={<TokenBar info={{ ...TOKEN }} name={BRAND.name} />}>
          <LiveTokenBar />
        </Suspense>
      }
    />
  );
}
