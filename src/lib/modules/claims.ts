/**
 * Project claim verification. The project's own pages never count as
 * independent verification. Each claim ends in one of:
 * verified · partially_verified · unverified · contradicted · insufficient_evidence.
 */
import { z } from "zod";

import { wrapUntrusted } from "@/lib/ai/llm";
import { AUDITOR_DOMAINS, registrableDomain, type ClaimType } from "@/lib/recon/extract";

import { ResultBuilder, clampScore, daysSince, errorMessage, skipped, type ModuleContext } from "./base";

export type ClaimStatus = "verified" | "partially_verified" | "unverified" | "contradicted" | "insufficient_evidence";

export interface CheckedClaim {
  type: ClaimType;
  text: string;
  entity?: string | null;
  status: ClaimStatus;
  reasoning: string;
  sourceUrl?: string;
}

const STATUS_SCORE: Record<ClaimStatus, number | null> = {
  verified: 100,
  partially_verified: 65,
  unverified: 35,
  contradicted: 0,
  insufficient_evidence: null,
};

const DEX_NAMES: Record<string, string[]> = {
  uniswap: ["uniswap"], pancakeswap: ["pancakeswap"], sushiswap: ["sushiswap"], raydium: ["raydium"], orca: ["orca"],
  meteora: ["meteora"], aerodrome: ["aerodrome"], camelot: ["camelot"], traderjoe: ["traderjoe", "trader joe"], quickswap: ["quickswap"],
  cetus: ["cetus"], stonfi: ["ston.fi", "stonfi"], dedust: ["dedust"], velodrome: ["velodrome"], pumpswap: ["pumpswap"], pumpfun: ["pump.fun", "pumpfun"],
};
const CEX_RE = /\b(binance|coinbase|okx|kraken|bybit|kucoin|gate\.?io|mexc|bitget|htx|huobi|crypto\.com|bitfinex|upbit|bitmart|lbank)\b/i;

const LlmClaims = z.object({
  claims: z
    .array(
      z.object({
        type: z.enum(["partnership", "investor", "listing", "audit", "metric", "team", "product"]),
        text: z.string().max(300),
        entity: z.string().max(80).nullable(),
      }),
    )
    .max(25),
});

export async function claimsModule(ctx: ModuleContext) {
  const home = ctx.shared.homepage;
  if (!home) return skipped("claims", "No official website content was available to extract claims from.");
  const b = new ResultBuilder("claims");
  b.addLimitation("Claims are taken from the project's homepage. Partnership, investor and team claims usually need confirmation from the named party's own channels, which this automated check cannot always reach.");

  // ---- extract claims (LLM when configured, otherwise pattern-based)
  let extracted: { type: ClaimType; text: string; entity?: string | null }[] = home.extract.claims;
  let method = "pattern matching";
  if (ctx.llm) {
    try {
      await ctx.log("Extracting project claims with AI");
      const out = await ctx.llm.json({
        system: "You extract verifiable factual claims a crypto/web project makes about itself. Return only claims literally stated in the content. Do not judge them.",
        prompt: `Extract up to 25 claims about partnerships, investors, exchange listings, audits, user/holder metrics, team credentials and product launches.\n\n${wrapUntrusted(home.finalUrl, home.extract.text)}`,
        schema: LlmClaims,
        maxTokens: 3000,
        signal: ctx.signal,
      });
      const text = home.extract.text.toLowerCase();
      // Keep only claims whose wording actually appears on the page (guards against fabrication).
      const grounded = out.claims.filter((c) => {
        const probe = c.text.toLowerCase().slice(0, 40).replace(/\s+/g, " ");
        return text.includes(probe.slice(0, 25)) || (c.entity ? text.includes(c.entity.toLowerCase()) : false);
      });
      if (grounded.length) {
        extracted = grounded;
        method = `AI extraction (${ctx.llm.model}), grounded against page text`;
      }
    } catch (e) {
      b.addLimitation(`AI claim extraction failed (${errorMessage(e)}); pattern matching was used.`);
    }
  }
  if (!extracted.length) {
    return b.build("completed", "No verifiable claims found on the homepage.", { method, claims: [] });
  }

  const evPage = b.addEvidence({ key: "claims-source", kind: "page", title: `${extracted.length} claims extracted from homepage`, sourceName: new URL(home.finalUrl).hostname, sourceUrl: home.finalUrl, excerpt: "Project's own statements (not independent evidence).", data: extracted });
  const siteDomain = registrableDomain(home.finalUrl);
  const tokenAddr = ctx.shared.token?.address.toLowerCase();

  // ---- verify audit claims against independent auditor pages
  const auditChecks = new Map<string, { status: ClaimStatus; reasoning: string; url?: string }>();
  for (const link of home.extract.auditLinks.slice(0, 2)) {
    const host = registrableDomain(link);
    if (!AUDITOR_DOMAINS.some((d) => registrableDomain(d) === host)) {
      auditChecks.set(link, { status: "unverified", reasoning: "Audit document is hosted by the project itself, not the auditor.", url: link });
      continue;
    }
    try {
      await ctx.log(`Checking audit reference on ${host}`);
      const r = await ctx.http.getText(link, { provider: "website", acceptStatus: () => true, retries: 0, maxBytes: 2 * 1024 * 1024 });
      const body = r.text.toLowerCase();
      const mentions = (tokenAddr && body.includes(tokenAddr)) || body.includes(siteDomain) || (ctx.shared.token?.symbol && body.includes(ctx.shared.token.symbol.toLowerCase()));
      auditChecks.set(link, r.status < 400 && mentions
        ? { status: "verified", reasoning: `The auditor's page (${host}) references this project's ${tokenAddr && body.includes(tokenAddr) ? "contract address" : "domain or symbol"}.`, url: link }
        : r.status < 400
          ? { status: "partially_verified", reasoning: `An auditor page exists on ${host}, but it could not be matched to this project's contract or domain automatically.`, url: link }
          : { status: "unverified", reasoning: `The linked auditor page returned HTTP ${r.status}.`, url: link });
    } catch (e) {
      auditChecks.set(link, { status: "insufficient_evidence", reasoning: `The auditor page could not be fetched (${errorMessage(e)}).`, url: link });
    }
  }

  const checked: CheckedClaim[] = extracted.map((c) => {
    const lower = c.text.toLowerCase();
    switch (c.type) {
      case "audit": {
        const best = [...auditChecks.values()].sort((a, x) => (STATUS_SCORE[x.status] ?? -1) - (STATUS_SCORE[a.status] ?? -1))[0];
        if (best) return { ...c, status: best.status, reasoning: best.reasoning, sourceUrl: best.url };
        return { ...c, status: "unverified", reasoning: "No link to a recognised auditor's report was found on the site." };
      }
      case "listing": {
        const dexIds = (ctx.shared.dexIds ?? []).map((d) => d.toLowerCase());
        const namedDex = Object.entries(DEX_NAMES).find(([, names]) => names.some((n) => lower.includes(n)));
        if (namedDex) {
          const live = dexIds.some((d) => d.includes(namedDex[0]) || namedDex[1].some((n) => d.includes(n.replace(/\W/g, ""))));
          return live
            ? { ...c, status: "verified", reasoning: `DEX Screener shows active ${namedDex[0]} pairs for the token.` }
            : { ...c, status: ctx.shared.token ? "contradicted" : "insufficient_evidence", reasoning: ctx.shared.token ? `No ${namedDex[0]} pair was found for the identified token on DEX Screener.` : "No token was identified to check listings against." };
        }
        if (CEX_RE.test(c.text)) return { ...c, status: "insufficient_evidence", reasoning: "Centralized-exchange listings need the exchange's own listing announcement; no keyless source is configured to confirm it." };
        return { ...c, status: "insufficient_evidence", reasoning: "The venue could not be identified." };
      }
      case "metric": {
        const m = /(\d[\d,.]*)\s?([kKmMbB])?\+?\s+(holders|wallets)/.exec(c.text);
        const actual = ctx.shared.holderCount;
        if (m && actual) {
          const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] ?? "").toLowerCase() as "k" | "m" | "b"] ?? 1;
          const claimed = Number(m[1].replace(/,/g, "")) * mult;
          if (claimed > actual * 2) return { ...c, status: "contradicted", reasoning: `On-chain data shows about ${actual.toLocaleString("en-US")} holders, far below the claimed ${claimed.toLocaleString("en-US")}.` };
          return { ...c, status: "verified", reasoning: `On-chain data shows about ${actual.toLocaleString("en-US")} holders, consistent with the claim.` };
        }
        return { ...c, status: "insufficient_evidence", reasoning: "User and transaction counts cannot be independently measured from public data." };
      }
      case "product": {
        const push = daysSince(ctx.shared.githubLastPush);
        if (push !== null && push < 180) return { ...c, status: "partially_verified", reasoning: `Public code was updated ${Math.round(push)} days ago, consistent with active development.` };
        if (push !== null) return { ...c, status: "unverified", reasoning: `The linked code repository has not been updated in ${Math.round(push)} days.` };
        return { ...c, status: "unverified", reasoning: "No public code or product evidence was found to confirm the launch." };
      }
      default:
        return { ...c, status: "unverified", reasoning: c.type === "team" ? "Team credentials could not be confirmed from independent sources." : "The named party's own channels were not checked; the claim comes only from the project." };
    }
  });

  const evChecks = b.addEvidence({ key: "claim-checks", kind: "derived", title: "Claim verification results", sourceName: "Baku claim checker", data: checked });
  const scored = checked.map((c) => STATUS_SCORE[c.status]).filter((s): s is number => s !== null);
  if (scored.length) {
    b.addComponent({ id: "claims.verification", category: "claims", label: "Claims independently supported", score: clampScore(scored.reduce((s, x) => s + x, 0) / scored.length), weight: 2, confidence: Math.min(0.8, 0.4 + scored.length * 0.05), evidenceKeys: [evChecks, evPage], explanation: summarize(checked) });
  }
  for (const c of checked.filter((x) => x.status === "contradicted")) {
    b.addFinding({ category: "claims", title: `Contradicted claim: "${c.text.slice(0, 90)}${c.text.length > 90 ? "…" : ""}"`, severity: "high", status: "verified", confidence: 0.75, explanation: c.reasoning, evidenceKeys: [evChecks, evPage] });
  }
  const audit = checked.find((c) => c.type === "audit");
  if (audit?.status === "verified") b.addFinding({ category: "claims", title: "Audit claim confirmed on auditor's site", severity: "positive", status: "verified", confidence: 0.8, explanation: `${audit.reasoning} An audit covers a specific code version and does not guarantee safety.`, evidenceKeys: [evChecks] });
  else if (audit?.status === "unverified") b.addFinding({ category: "claims", title: "Audit claim could not be verified", severity: "medium", status: "unverified", confidence: 0.6, explanation: audit.reasoning, recommendation: "Look for the report on the auditor's own website before relying on it.", evidenceKeys: [evChecks, evPage] });

  return b.build("completed", summarize(checked), { method, claims: checked });
}

function summarize(c: CheckedClaim[]): string {
  const count = (s: ClaimStatus) => c.filter((x) => x.status === s).length;
  return `${c.length} claims: ${count("verified")} verified, ${count("partially_verified")} partially verified, ${count("unverified")} unverified, ${count("contradicted")} contradicted, ${count("insufficient_evidence")} insufficient evidence.`;
}
