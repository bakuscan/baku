/**
 * Step 6: evidence correlation. Cross-checks module outputs for consistent
 * identity and contradictions between what the project says and what the
 * data shows. Deterministic rules; no model output affects findings.
 */
import { registrableDomain } from "@/lib/recon/extract";

import { ResultBuilder, clampScore, daysSince, type ModuleContext } from "./base";
import { BURN_ADDRESSES } from "./onchain-data";

export async function correlationModule(ctx: ModuleContext) {
  const b = new ResultBuilder("correlation");
  const g = ctx.graph;
  const site = g.byType("website")[0];
  const token = g.byType("token")[0];
  const text = ctx.shared.homepage?.extract.text.toLowerCase() ?? "";
  const checks: { check: string; outcome: "consistent" | "inconsistent" | "not-applicable"; detail: string }[] = [];
  const evGraph = b.addEvidence({ key: "graph", kind: "derived", title: "Identity graph", sourceName: "Baku correlation", data: g.toJSON() });

  // ---- identity consistency
  let identityPoints = 0;
  let identityMax = 0;
  const xNode = g.byType("x")[0];
  if (site && xNode) {
    identityMax += 2;
    const both = g.hasEdge(site.id, xNode.id) && g.hasEdge(xNode.id, site.id);
    if (both) identityPoints += 2;
    else if (g.hasEdge(site.id, xNode.id) || g.hasEdge(xNode.id, site.id)) identityPoints += 1;
    checks.push({ check: "Website ↔ X account", outcome: both ? "consistent" : "inconsistent", detail: both ? "linked in both directions" : "linked in one direction only (or X profile not checked)" });
  }
  if (site && token) {
    identityMax += 2;
    const published = g.hasEdge(site.id, token.id);
    if (published) identityPoints += 2;
    checks.push({ check: "Website publishes token contract", outcome: published ? "consistent" : "inconsistent", detail: published ? "the analysed contract appears on the official website" : "the contract was found elsewhere (aggregator profile or search), not on the website" });
  }
  if (site && ctx.shared.dexWebsites?.length) {
    identityMax += 2;
    const match = ctx.shared.dexWebsites.some((w) => registrableDomain(w) === registrableDomain(site.url!));
    if (match) identityPoints += 2;
    checks.push({ check: "Token profile website matches", outcome: match ? "consistent" : "inconsistent", detail: match ? "the token's aggregator profile points to this website" : `the token profile lists ${ctx.shared.dexWebsites.join(", ")}` });
    if (!match && ctx.target.kind === "website") {
      b.addFinding({ category: "claims", title: "Token profile points to a different website", severity: "high", status: "verified", confidence: 0.75, explanation: `The token linked from ${new URL(site.url!).hostname} lists ${ctx.shared.dexWebsites.join(", ")} as its website. Either the site references someone else's token, or this site is impersonating the project.`, recommendation: "Confirm the contract address through the project's official X account before transacting.", evidenceKeys: [evGraph] });
    }
  }
  const ghOwner = g.byType("github_owner")[0] ?? g.byType("github_repo")[0];
  if (site && ghOwner) {
    identityMax += 1;
    if (g.hasEdge(site.id, ghOwner.id)) identityPoints += 1;
  }
  if (identityMax > 0) {
    b.addComponent({ id: "claims.identity_consistency", category: "claims", label: "Identity consistency across channels", score: clampScore((identityPoints / identityMax) * 100), confidence: 0.75, evidenceKeys: [evGraph], explanation: checks.map((c) => `${c.check}: ${c.outcome}`).join("; ") });
  }

  // ---- developer transparency signals
  const evDocs = b.addEvidence({ key: "docs", kind: "derived", title: "Documentation & disclosures", sourceName: "Baku correlation", data: { docs: g.byType("docs").map((d) => d.url), whitepapers: g.byType("whitepaper").map((d) => d.url) } });
  if (site) {
    const docs = g.byType("docs").length > 0;
    const wp = g.byType("whitepaper").length > 0;
    b.addComponent({ id: "developer.documentation", category: "developer_transparency", label: "Documentation", score: docs && wp ? 95 : docs || wp ? 75 : 25, confidence: 0.7, evidenceKeys: [evDocs], explanation: `${docs ? "docs" : "no docs"}, ${wp ? "whitepaper" : "no whitepaper"} linked from the website` });
    if (token) {
      b.addComponent({ id: "developer.contract_disclosure", category: "developer_transparency", label: "Contract disclosed by project", score: g.hasEdge(site.id, token.id) ? 100 : 40, confidence: 0.7, evidenceKeys: [evGraph], explanation: g.hasEdge(site.id, token.id) ? "the website publishes the contract address" : "the contract address is not published on the website" });
    }
    const team = /\b(our team|meet the team|founders?|co-founder|ceo|cto)\b/i.test(text);
    b.addComponent({ id: "developer.public_team", category: "developer_transparency", label: "Team information", score: team ? 70 : 35, weight: 0.5, confidence: 0.4, evidenceKeys: [evDocs], explanation: team ? "the website presents team information (identities not verified)" : "no team information found on the homepage" });
  }

  // ---- contradictions: statements vs data
  const contradiction = (title: string, explanation: string) =>
    b.addFinding({ category: "claims", title, severity: "high", status: "verified", confidence: 0.75, explanation, evidenceKeys: [evGraph] });

  if (/\b(liquidity|lp)\b[^.]{0,40}\b(locked|burn(ed|t))\b/i.test(text) && ctx.shared.lpLockedPct !== null && ctx.shared.lpLockedPct !== undefined) {
    const ok = ctx.shared.lpLockedPct >= 50;
    checks.push({ check: "Liquidity lock claim", outcome: ok ? "consistent" : "inconsistent", detail: `${ctx.shared.lpLockedPct.toFixed(1)}% of LP locked or burned` });
    if (!ok) contradiction("Website claims locked liquidity, but most LP tokens are not locked", `Only ${ctx.shared.lpLockedPct.toFixed(1)}% of LP tokens are locked or burned according to GoPlus.`);
  }
  if (/\b(ownership|contract)\b[^.]{0,30}\brenounced\b/i.test(text) && ctx.shared.ownerAddress) {
    const renounced = BURN_ADDRESSES.has(ctx.shared.ownerAddress);
    checks.push({ check: "Renounced ownership claim", outcome: renounced ? "consistent" : "inconsistent", detail: `owner is ${ctx.shared.ownerAddress}` });
    if (!renounced) contradiction("Website claims ownership is renounced, but the contract has an active owner", `The contract owner is ${ctx.shared.ownerAddress}.`);
  }
  if (/\b(fair launch|no team tokens|0% team|zero team allocation|no dev wallet)\b/i.test(text) && (ctx.shared.creatorPercent ?? 0) > 10) {
    checks.push({ check: "Fair launch claim", outcome: "inconsistent", detail: `deployer holds ${ctx.shared.creatorPercent!.toFixed(1)}%` });
    contradiction("Website claims a fair launch, but the deployer holds a large share", `The deployer wallet holds ${ctx.shared.creatorPercent!.toFixed(1)}% of supply.`);
  }
  const push = daysSince(ctx.shared.githubLastPush);
  if (push !== null && push > 365 && /\b(actively (building|developing)|under active development|shipping|weekly updates)\b/i.test(text)) {
    checks.push({ check: "Active development claim", outcome: "inconsistent", detail: `last push ${Math.round(push)} days ago` });
    b.addFinding({ category: "github", title: "Website claims active development, but code is stale", severity: "medium", status: "verified", confidence: 0.7, explanation: `The linked repository was last updated ${Math.round(push)} days ago.`, evidenceKeys: [evGraph] });
  }
  const age = daysSince(ctx.shared.tokenCreatedAt);
  const bigClaims = (ctx.shared.homepage?.extract.claims ?? []).filter((c) => c.type === "partnership" || c.type === "investor").length;
  if (age !== null && age < 14 && bigClaims >= 2) {
    checks.push({ check: "Token age vs. claimed backing", outcome: "inconsistent", detail: `${Math.round(age)} days old with ${bigClaims} partnership/investor claims` });
    b.addFinding({ category: "claims", title: "Brand-new token with extensive partnership or investor claims", severity: "medium", status: "heuristic", confidence: 0.55, explanation: `The token began trading ${Math.round(age)} days ago yet the site makes ${bigClaims} partnership/investor claims. Verify each with the named parties.`, evidenceKeys: [evGraph] });
  }
  if ((ctx.shared.tokenAltChains?.length ?? 0) > 0) {
    checks.push({ check: "Multi-chain presence", outcome: "not-applicable", detail: `the same address also trades on ${ctx.shared.tokenAltChains!.join(", ")}` });
  }

  const lowConfidence = g.toJSON().nodes.filter((n) => n.confidence < 0.6 && !n.isTarget);
  if (lowConfidence.length) b.addLimitation(`${lowConfidence.length} discovered accounts are only weakly linked to the project (confidence < 60%).`);

  return b.build("completed", `${checks.length} cross-checks; ${checks.filter((c) => c.outcome === "inconsistent").length} inconsistencies.`, { checks, identityScore: identityMax ? Math.round((identityPoints / identityMax) * 100) : null });
}

