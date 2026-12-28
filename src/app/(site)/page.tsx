import type { Metadata } from "next";

import { Landing } from "@/components/site/landing";
import { BRAND } from "@/lib/brand";

export const metadata: Metadata = {
  title: { absolute: `${BRAND.name}: ${BRAND.tagline}` },
  description: "Paste a site, contract, GitHub repo, X handle or $TICKER. The scan opens it, tests it and scores the evidence, with a link to the proof for every finding.",
};

export default function HomePage() {
  return <Landing />;
}
