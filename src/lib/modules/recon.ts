/**
 * Steps 2-3: initial reconnaissance and auto-discovery.
 * Builds the identity graph from the submitted target. Confidence reflects
 * where a link was observed: the project's own website > token profile
 * (self-submitted) on DEX aggregators > social bios.
 */
import { findEvmDeployments } from "@/lib/chains/adapters";
import { getChain } from "@/lib/chains/registry";
import type { TokenRef } from "@/lib/investigation/types";
import { chainFromDexScreener, dexSearch, dexTokenPairs, gtTokenInfo, pairsForToken, type DexPair } from "@/lib/providers/market";
import { github } from "@/lib/providers/github";
import { MissingCredentialsError, xApi, xUserLinks } from "@/lib/providers/social";
import { extractPage, registrableDomain } from "@/lib/recon/extract";
import { checkUrl } from "@/lib/security/url-guard";

import { GraphBuilder, ResultBuilder, errorMessage, type ModuleContext } from "./base";

const id = GraphBuilder.nodeId;

export async function fetchHomepage(ctx: ModuleContext, url: string) {
  const r = await ctx.http.getText(url, { provider: "website", acceptStatus: () => true, retries: 1, maxBytes: 3 * 1024 * 1024 });
  const extract = extractPage(r.text, r.url);
  return { extract, status: r.status, headers: r.headers, finalUrl: r.url, redirectChain: r.redirectChain };
}

function normalizeSite(url: string): string | null {
  const check = checkUrl(/^https?:\/\//i.test(url) ? url : `https://${url}`);
  if (!check.ok) return null;
  return `${check.url.protocol}//${check.url.host}${check.url.pathname === "/" ? "" : check.url.pathname}`;
}

export async function recon(ctx: ModuleContext) {
  const b = new ResultBuilder("recon");
  const { target, graph } = ctx;
  const candidates: { label: string; chainId: string; address: string; liquidityUsd: number | null; url?: string }[] = [];

  // ------------------------------------------------ entry point
  let websiteToFetch: { url: string; confidence: number; via: string; fromNode?: string } | null = null;
  let tokenCandidate: (TokenRef & { confidence: number; via: string }) | null = null;

  switch (target.kind) {
    case "website": {
      websiteToFetch = { url: target.url!, confidence: 1, via: "submitted target" };
      break;
    }
    case "x_profile":
    case "x_post": {
      const handle = target.x!.handle;
      const xNode = graph.upsert({ key: handle, type: "x", label: `@${handle}`, url: `https://x.com/${handle}`, confidence: 1, isTarget: true });
      try {
        await ctx.log(`Fetching X profile @${handle}`);
        const user = await xApi.user(ctx.http, handle);
        if (user) {
          ctx.shared.xProfileLinks = xUserLinks(user);
          b.addEvidence({ key: `x-${handle}`, kind: "social", title: `X profile @${user.username}`, sourceName: "X API", sourceUrl: `https://x.com/${user.username}`, excerpt: user.description?.slice(0, 280), data: { public_metrics: user.public_metrics, created_at: user.created_at } });
          const site = ctx.shared.xProfileLinks.map(normalizeSite).find(Boolean);
          if (site) websiteToFetch = { url: site, confidence: 0.6, via: "link in X profile", fromNode: xNode };
        }
      } catch (e) {
        if (e instanceof MissingCredentialsError) b.addLimitation("X API credentials are not configured, so the profile's linked website could not be discovered.");
        else b.addLimitation(`X profile lookup failed: ${errorMessage(e)}`);
      }
      break;
    }
    case "github_repo":
    case "github_owner": {
      const { owner, repo } = target.github!;
      const ghNode = repo
        ? graph.upsert({ key: `${owner}/${repo}`, type: "github_repo", label: `${owner}/${repo}`, url: `https://github.com/${owner}/${repo}`, confidence: 1, isTarget: true })
        : graph.upsert({ key: owner, type: "github_owner", label: owner, url: `https://github.com/${owner}`, confidence: 1, isTarget: true });
      try {
        await ctx.log(`Fetching GitHub ${repo ? "repository" : "profile"}`);
        const [o, r] = await Promise.all([github.owner(ctx.http, owner), repo ? github.repo(ctx.http, owner, repo) : Promise.resolve(null)]);
        if (repo && !r) b.addLimitation(`Repository ${owner}/${repo} was not found or is private.`);
        if (repo) graph.upsert({ key: owner, type: "github_owner", label: owner, url: `https://github.com/${owner}`, confidence: 0.95 });
        const site = normalizeSite(r?.homepage || o?.blog || "");
        if (site) websiteToFetch = { url: site, confidence: 0.6, via: r?.homepage ? "repository homepage field" : "GitHub profile website", fromNode: ghNode };
        if (o?.twitter_username) {
          const x = graph.upsert({ key: o.twitter_username, type: "x", label: `@${o.twitter_username}`, url: `https://x.com/${o.twitter_username}`, confidence: 0.6 });
          graph.link({ from: ghNode, to: x, relation: "lists X account", source: "GitHub profile", confidence: 0.6 });
        }
      } catch (e) {
        b.addLimitation(`GitHub lookup failed: ${errorMessage(e)}`);
      }
      break;
    }
    case "contract_address": {
      const resolved = await resolveContract(ctx, b, target.address!.candidates[0].normalized, target.address!.families);
      if (resolved) tokenCandidate = { ...resolved, confidence: 1, via: "submitted target" };
      else b.addLimitation("The address could not be matched to a token on any supported chain.");
      break;
    }
    case "token_symbol":
    case "project_name": {
      const query = target.kind === "token_symbol" ? target.normalized.slice(1) : target.normalized;
      await ctx.log(`Searching DEX listings for "${query}"`);
      try {
        const pairs = await dexSearch(ctx.http, query);
        const matches = pairs.filter((p) =>
          target.kind === "token_symbol"
            ? p.baseToken.symbol.toUpperCase() === query.toUpperCase()
            : p.baseToken.name.toLowerCase().includes(query.toLowerCase()) || p.baseToken.symbol.toLowerCase() === query.toLowerCase(),
        );
        const byToken = new Map<string, DexPair>();
        for (const p of matches.sort((a, c) => (c.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))) {
          const k = `${p.chainId}:${p.baseToken.address.toLowerCase()}`;
          if (!byToken.has(k)) byToken.set(k, p);
        }
        for (const p of [...byToken.values()].slice(0, 6)) {
          candidates.push({ label: `${p.baseToken.name} (${p.baseToken.symbol})`, chainId: chainFromDexScreener(p.chainId)!, address: p.baseToken.address, liquidityUsd: p.liquidity?.usd ?? null, url: p.url });
        }
        const ev = b.addEvidence({ key: "dex-search", kind: "api", title: `DEX search for "${query}"`, sourceName: "DEX Screener", sourceUrl: `https://dexscreener.com/search?q=${encodeURIComponent(query)}`, data: candidates });
        if (candidates.length) {
          const top = candidates[0];
          const chain = getChain(top.chainId)!;
          tokenCandidate = { chainId: chain.id, family: chain.family, address: top.address, confidence: candidates.length > 1 ? 0.5 : 0.7, via: "highest-liquidity DEX match" };
          if (candidates.length > 1) {
            b.addFinding({
              category: "claims",
              title: `${candidates.length} tokens match "${query}"`,
              severity: "info",
              status: "verified",
              confidence: 0.9,
              explanation: `Names and symbols are not unique. The investigation used the highest-liquidity match (${top.label} on ${chain.name}). Verify this is the intended project, or re-run with the contract address.`,
              evidenceKeys: [ev],
            });
          }
        } else {
          b.addLimitation(`No DEX-listed token matched "${query}". Without a website or contract address the project could not be resolved.`);
        }
      } catch (e) {
        b.addLimitation(`DEX search failed: ${errorMessage(e)}`);
      }
      break;
    }
  }

  // ------------------------------------------------ token → discover website/socials
  if (tokenCandidate && !ctx.shared.token) {
    await attachToken(ctx, b, tokenCandidate);
    if (!websiteToFetch && ctx.shared.dexWebsites?.length) {
      const site = normalizeSite(ctx.shared.dexWebsites[0]);
      if (site) websiteToFetch = { url: site, confidence: 0.65, via: "token profile (self-submitted)", fromNode: id("token", `${tokenCandidate.chainId}:${tokenCandidate.address}`) };
    }
  }

  // ------------------------------------------------ website reconnaissance
  if (websiteToFetch) {
    await ctx.log(`Opening ${websiteToFetch.url}`);
    try {
      const home = await fetchHomepage(ctx, websiteToFetch.url);
      ctx.shared.homepage = home;
      ctx.shared.website = home.finalUrl;
      const siteNode = graph.upsert({
        key: registrableDomain(home.finalUrl),
        type: "website",
        label: new URL(home.finalUrl).hostname,
        url: home.finalUrl,
        confidence: websiteToFetch.confidence,
        isTarget: target.kind === "website",
      });
      if (websiteToFetch.fromNode) graph.link({ from: websiteToFetch.fromNode, to: siteNode, relation: "links to website", source: websiteToFetch.via, confidence: websiteToFetch.confidence });
      const ev = b.addEvidence({
        key: "homepage",
        kind: "page",
        title: home.extract.title ?? new URL(home.finalUrl).hostname,
        sourceName: new URL(home.finalUrl).hostname,
        sourceUrl: home.finalUrl,
        excerpt: home.extract.description ?? home.extract.text.slice(0, 280),
        data: { status: home.status, links: home.extract.internalLinks.length + home.extract.externalLinks.length, socials: home.extract.socials, contracts: home.extract.contracts },
      });
      void ev;
      linkSocialsFromSite(ctx, siteNode, home.extract);
      if (home.extract.textLength < 300) b.addLimitation("The homepage has very little static text (it may be rendered with JavaScript); links found by the browser audit are added later.");

      // Contracts published on the official website.
      if (!ctx.shared.token && home.extract.contracts.length) {
        const ref = [...home.extract.contracts].sort((a, c) => rank(c.source) - rank(a.source))[0];
        const families = ref.chainHint ? [getChain(ref.chainHint)!.family] : (await import("@/lib/chains/address")).detectAddress(ref.address).map((m) => m.family);
        const resolved = await resolveContract(ctx, b, ref.address, families, ref.chainHint ?? undefined);
        if (resolved) {
          await attachToken(ctx, b, { ...resolved, confidence: ref.source === "text" ? 0.75 : 0.85, via: `published on official website (${ref.source})` });
          graph.link({ from: siteNode, to: id("token", `${resolved.chainId}:${resolved.address}`), relation: "publishes contract", source: "official website", confidence: 0.85 });
        }
        if (home.extract.contracts.length > 1) b.addLimitation(`The website references ${home.extract.contracts.length} addresses; the investigation analysed the most strongly attributed one.`);
      } else if (ctx.shared.token) {
        const t = ctx.shared.token;
        const tokenNode = id("token", `${t.chainId}:${t.address}`);
        if (home.extract.contracts.some((c) => c.address.toLowerCase() === t.address.toLowerCase())) {
          graph.link({ from: siteNode, to: tokenNode, relation: "publishes contract", source: "official website", confidence: 0.9 });
        }
      }
    } catch (e) {
      b.addLimitation(`Website could not be fetched: ${errorMessage(e)}`);
    }
  }

  const g = graph.toJSON();
  const summary = `Identity graph: ${g.nodes.length} nodes, ${g.edges.length} links${ctx.shared.token ? `; token on ${getChain(ctx.shared.token.chainId)?.name}` : ""}${ctx.shared.website ? `; website ${new URL(ctx.shared.website).hostname}` : ""}.`;
  return { result: b.build(g.nodes.length > 0 ? "completed" : "partial", summary, { candidates, nodes: g.nodes.length }), candidates };
}

const rank = (s: string) => (s === "explorer-link" ? 3 : s === "dex-link" ? 2 : 1);

function linkSocialsFromSite(ctx: ModuleContext, siteNode: string, ex: ReturnType<typeof extractPage>) {
  const { graph } = ctx;
  for (const h of ex.socials.x.slice(0, 3)) {
    const n = graph.upsert({ key: h, type: "x", label: `@${h}`, url: `https://x.com/${h}`, confidence: 0.8 });
    graph.link({ from: siteNode, to: n, relation: "links to X account", source: "official website", confidence: 0.8 });
  }
  for (const g of ex.socials.github.slice(0, 4)) {
    const n = g.repo
      ? graph.upsert({ key: `${g.owner}/${g.repo}`, type: "github_repo", label: `${g.owner}/${g.repo}`, url: `https://github.com/${g.owner}/${g.repo}`, confidence: 0.8 })
      : graph.upsert({ key: g.owner, type: "github_owner", label: g.owner, url: `https://github.com/${g.owner}`, confidence: 0.8 });
    graph.link({ from: siteNode, to: n, relation: "links to GitHub", source: "official website", confidence: 0.8 });
  }
  for (const t of ex.socials.telegram.slice(0, 3)) {
    const n = graph.upsert({ key: t, type: "telegram", label: `t.me/${t}`, url: `https://t.me/${t}`, confidence: 0.75 });
    graph.link({ from: siteNode, to: n, relation: "links to Telegram", source: "official website", confidence: 0.75 });
  }
  for (const d of ex.socials.discord.slice(0, 2)) {
    const n = graph.upsert({ key: d, type: "discord", label: `discord.gg/${d}`, url: `https://discord.gg/${d}`, confidence: 0.75 });
    graph.link({ from: siteNode, to: n, relation: "links to Discord", source: "official website", confidence: 0.75 });
  }
  for (const u of ex.docs.slice(0, 2)) {
    const n = graph.upsert({ key: u, type: "docs", label: "Documentation", url: u, confidence: 0.8 });
    graph.link({ from: siteNode, to: n, relation: "links to docs", source: "official website", confidence: 0.8 });
  }
  for (const u of ex.whitepapers.slice(0, 2)) {
    const n = graph.upsert({ key: u, type: "whitepaper", label: "Whitepaper", url: u, confidence: 0.8 });
    graph.link({ from: siteNode, to: n, relation: "links to whitepaper", source: "official website", confidence: 0.8 });
  }
}

/** Determine which chain an address lives on. */
async function resolveContract(
  ctx: ModuleContext,
  b: ResultBuilder,
  address: string,
  families: string[],
  chainHint?: string,
): Promise<TokenRef | null> {
  await ctx.log("Identifying blockchain network");
  if (families.includes("evm") || families.includes("solana")) {
    try {
      // Only pairs on a supported chain (EVM or Solana) count.
      const pairs = pairsForToken(await dexTokenPairs(ctx.http, address), address).filter((p) => chainFromDexScreener(p.chainId));
      if (pairs.length) {
        const byChain = [...new Set(pairs.map((p) => chainFromDexScreener(p.chainId)!))];
        const chainId = chainHint && byChain.includes(chainHint) ? chainHint : byChain[0];
        if (byChain.length > 1) ctx.shared.tokenAltChains = byChain.filter((c) => c !== chainId);
        const p = pairs.find((x) => chainFromDexScreener(x.chainId) === chainId)!;
        return { chainId, family: getChain(chainId)!.family, address: p.baseToken.address, name: p.baseToken.name, symbol: p.baseToken.symbol };
      }
    } catch (e) {
      b.addLimitation(`DEX lookup failed: ${errorMessage(e)}`);
    }
  }
  if (chainHint && getChain(chainHint)) return { chainId: chainHint, family: getChain(chainHint)!.family, address };
  if (families.includes("evm")) {
    const chains = await findEvmDeployments(ctx.http, address);
    if (chains.length) {
      if (chains.length > 1) ctx.shared.tokenAltChains = chains.slice(1);
      return { chainId: chains[0], family: "evm", address };
    }
  }
  if (families.length === 1 && families[0] !== "evm") {
    const chainId = families[0];
    if (getChain(chainId)) return { chainId, family: getChain(chainId)!.family, address };
  }
  return null;
}

async function attachToken(ctx: ModuleContext, b: ResultBuilder, t: TokenRef & { confidence: number; via: string }) {
  const chain = getChain(t.chainId)!;
  ctx.shared.token = { chainId: t.chainId, family: t.family, address: t.address, name: t.name, symbol: t.symbol };
  const tokenNode = ctx.graph.upsert({
    key: `${t.chainId}:${t.address}`,
    type: "token",
    label: t.symbol ? `$${t.symbol} on ${chain.name}` : `Token on ${chain.name}`,
    url: chain.explorer.token(t.address),
    chainId: t.chainId,
    family: t.family,
    address: t.address,
    confidence: t.confidence,
    isTarget: ctx.target.kind === "contract_address",
  });
  await ctx.log(`Token identified on ${chain.name}`);

  // Token profile links (self-submitted by the token team on aggregators).
  try {
    const pairs = pairsForToken(await dexTokenPairs(ctx.http, t.address), t.address);
    const info = pairs.find((p) => p.info)?.info;
    ctx.shared.dexIds = [...new Set(pairs.map((p) => p.dexId))];
    ctx.shared.dexWebsites = (info?.websites ?? []).map((w) => w.url);
    for (const s of info?.socials ?? []) {
      const url = s.url;
      const xm = /(?:^|\/\/|\.)(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_])/i.exec(url);
      const tg = /(?:^|\/\/)t\.me\/([A-Za-z0-9_]{4,32})(?![A-Za-z0-9_])/i.exec(url);
      const dc = /discord\.(?:gg|com\/invite)\/([A-Za-z0-9-]{2,32})(?![A-Za-z0-9-])/i.exec(url);
      if (xm) {
        const n = ctx.graph.upsert({ key: xm[1], type: "x", label: `@${xm[1]}`, url: `https://x.com/${xm[1]}`, confidence: 0.65 });
        ctx.graph.link({ from: tokenNode, to: n, relation: "token profile lists X", source: "DEX Screener token profile", confidence: 0.65 });
      } else if (tg) {
        const n = ctx.graph.upsert({ key: tg[1], type: "telegram", label: `t.me/${tg[1]}`, url: `https://t.me/${tg[1]}`, confidence: 0.6 });
        ctx.graph.link({ from: tokenNode, to: n, relation: "token profile lists Telegram", source: "DEX Screener token profile", confidence: 0.6 });
      } else if (dc) {
        const n = ctx.graph.upsert({ key: dc[1], type: "discord", label: `discord.gg/${dc[1]}`, url: `https://discord.gg/${dc[1]}`, confidence: 0.6 });
        ctx.graph.link({ from: tokenNode, to: n, relation: "token profile lists Discord", source: "DEX Screener token profile", confidence: 0.6 });
      }
    }
    if (info) {
      b.addEvidence({ key: "dex-token-profile", kind: "api", title: "Token profile on DEX Screener", sourceName: "DEX Screener", sourceUrl: pairs[0]?.url, excerpt: "Websites and socials submitted by the token team (not independently verified).", data: info });
    }
  } catch (e) {
    b.addLimitation(`Token profile lookup failed: ${errorMessage(e)}`);
  }
  if (!ctx.shared.dexWebsites?.length && chain.providerIds.geckoterminal) {
    try {
      const gt = await gtTokenInfo(ctx.http, chain.providerIds.geckoterminal, t.address);
      if (gt) {
        ctx.shared.dexWebsites = gt.websites;
        if (gt.holders?.count) ctx.shared.holderCount = gt.holders.count;
        if (gt.twitterHandle) {
          const n = ctx.graph.upsert({ key: gt.twitterHandle, type: "x", label: `@${gt.twitterHandle}`, url: `https://x.com/${gt.twitterHandle}`, confidence: 0.6 });
          ctx.graph.link({ from: tokenNode, to: n, relation: "token profile lists X", source: "GeckoTerminal token info", confidence: 0.6 });
        }
        if (gt.telegramHandle) {
          const n = ctx.graph.upsert({ key: gt.telegramHandle, type: "telegram", label: `t.me/${gt.telegramHandle}`, url: `https://t.me/${gt.telegramHandle}`, confidence: 0.55 });
          ctx.graph.link({ from: tokenNode, to: n, relation: "token profile lists Telegram", source: "GeckoTerminal token info", confidence: 0.55 });
        }
      }
    } catch {
      // GeckoTerminal is a secondary source; DEX Screener absence is already noted.
    }
  }
}
