/**
 * Pure HTML extraction for reconnaissance. Treats page content strictly as
 * data: nothing extracted here is ever executed or interpreted as an
 * instruction.
 */
import * as cheerio from "cheerio";

import { detectAddress } from "@/lib/chains/address";

export interface ContractReference {
  address: string;
  chainHint: string | null;
  /** Where it was found: explorer link (strong) or page text (weaker). */
  source: "explorer-link" | "dex-link" | "text";
  context: string;
}

export type ClaimType = "partnership" | "investor" | "listing" | "audit" | "metric" | "team" | "product";

export interface ExtractedClaim {
  type: ClaimType;
  text: string;
}

export interface PageExtract {
  url: string;
  title: string | null;
  description: string | null;
  canonical: string | null;
  lang: string | null;
  ogTitle: string | null;
  ogImage: string | null;
  h1: string[];
  textLength: number;
  text: string;
  internalLinks: string[];
  externalLinks: string[];
  socials: {
    x: string[];
    github: { owner: string; repo?: string }[];
    telegram: string[];
    discord: string[];
    medium: string[];
  };
  docs: string[];
  whitepapers: string[];
  auditLinks: string[];
  contracts: ContractReference[];
  claims: ExtractedClaim[];
  images: { src: string; alt: string | null }[];
  forms: { action: string | null; method: string; inputs: number; hasPassword: boolean; labelledInputs: number }[];
  buttons: { text: string; hasName: boolean }[];
  metaRobots: string | null;
}

const EXPLORERS: [RegExp, string][] = [
  [/(^|\.)etherscan\.io$/, "ethereum"],
  [/(^|\.)basescan\.org$/, "base"],
  [/(^|\.)bscscan\.com$/, "bsc"],
  [/(^|\.)arbiscan\.io$/, "arbitrum"],
  [/^optimistic\.etherscan\.io$/, "optimism"],
  [/(^|\.)polygonscan\.com$/, "polygon"],
  [/(^|\.)snowtrace\.io$/, "avalanche"],
  [/^robinhoodchain\.blockscout\.com$/, "robinhood"],
  [/^explorer\.inkonchain\.com$/, "ink"],
  [/(^|\.)solscan\.io$/, "solana"],
  [/(^|\.)solana\.fm$/, "solana"],
  [/(^|\.)explorer\.solana\.com$/, "solana"],
  [/(^|\.)pump\.fun$/, "solana"],
];

const DEX_SITES = /(^|\.)(dexscreener\.com|dextools\.io|geckoterminal\.com|birdeye\.so|app\.uniswap\.org|pancakeswap\.finance|raydium\.io|jup\.ag)$/;

export const AUDITOR_DOMAINS = [
  "certik.com", "skynet.certik.com", "hacken.io", "openzeppelin.com", "trailofbits.com", "consensys.io", "consensys.net",
  "quantstamp.com", "peckshield.com", "slowmist.com", "zellic.io", "spearbit.com", "code4rena.com", "sherlock.xyz",
  "cyfrin.io", "halborn.com", "ottersec.io", "osec.io", "chainsecurity.com", "solidproof.io", "interfi.network",
  "techrate.org", "auditrate.tech", "coinsult.net", "cantina.xyz", "blocksec.com", "veridise.com", "runtimeverification.com",
];

const CLAIM_PATTERNS: [ClaimType, RegExp][] = [
  ["audit", /\b(audited by|audit(ed)? (completed|passed)|security audit|smart contract audit|kyc(ed)? by)\b/i],
  ["investor", /\b(backed by|investors? include|raised \$?\d|funded by|seed round|series [a-c]\b|strategic round)/i],
  ["partnership", /\b(partner(ed|ship)? with|in partnership with|official partner|collaborat(ion|ing) with|integrated (with|by))\b/i],
  ["listing", /\b(listed on|listing on|now (live|trading) on|available on)\s+[A-Z]/i],
  ["metric", /\b\d[\d,.]*\s?[kKmMbB]?\+?\s+(users|holders|wallets|transactions|downloads|members|customers|tvl)\b/i],
  ["team", /\b(years of experience|ex-(google|meta|facebook|amazon|microsoft|apple|binance|coinbase)|former (google|meta|binance|coinbase)|doxx?ed team)\b/i],
  ["product", /\b(mainnet (is )?(live|launch)|testnet (is )?live|app is live|v\d (is )?live|launched)\b/i],
];

function absolute(href: string, base: string): string | null {
  try {
    const u = new URL(href, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    return u.href;
  } catch {
    return null;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function registrableDomain(hostOrUrl: string): string {
  const host = hostOrUrl.includes("://") ? hostOf(hostOrUrl) : hostOrUrl.toLowerCase().replace(/^www\./, "");
  const parts = host.split(".");
  // Good-enough eTLD+1 for common cases (handles co.uk-style two-part suffixes).
  if (parts.length > 2 && /^(co|com|org|net|gov|ac|edu)$/.test(parts[parts.length - 2]) && parts[parts.length - 1].length === 2) {
    return parts.slice(-3).join(".");
  }
  return parts.slice(-2).join(".");
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12 && s.length <= 300);
}

const SOL_CONTEXT = /\b(CA|contract|mint|token address|address)\b\s*[:：]?\s*$/i;

export function extractPage(html: string, pageUrl: string): PageExtract {
  const $ = cheerio.load(html);
  $("script, style, noscript, template, svg").remove();
  const baseHost = registrableDomain(pageUrl);

  const meta = (sel: string) => $(sel).attr("content")?.trim() || null;
  const text = $("body").text().replace(/\s+/g, " ").trim();

  const internal = new Set<string>();
  const external = new Set<string>();
  const socials: PageExtract["socials"] = { x: [], github: [], telegram: [], discord: [], medium: [] };
  const docs = new Set<string>();
  const whitepapers = new Set<string>();
  const audits = new Set<string>();
  const contracts = new Map<string, ContractReference>();

  const addContract = (ref: ContractReference) => {
    const key = ref.address.toLowerCase();
    const prev = contracts.get(key);
    // Prefer explorer-attributed references (they carry a chain hint).
    if (!prev || (prev.source === "text" && ref.source !== "text")) contracts.set(key, ref);
  };

  $("a[href]").each((_, el) => {
    const raw = $(el).attr("href") ?? "";
    const href = absolute(raw, pageUrl);
    if (!href) return;
    const label = $(el).text().replace(/\s+/g, " ").trim();
    const host = hostOf(href);
    const u = new URL(href);
    const segs = u.pathname.split("/").filter(Boolean);

    if (registrableDomain(host) === baseHost) internal.add(href);
    else external.add(href);

    if (host === "x.com" || host === "twitter.com" || host === "mobile.twitter.com") {
      const h = segs[0];
      if (h && /^[A-Za-z0-9_]{1,15}$/.test(h) && !["intent", "share", "home", "i", "search", "hashtag"].includes(h.toLowerCase())) {
        socials.x.push(h);
      }
    } else if (host === "github.com" && segs[0] && !["sponsors", "orgs", "topics", "features"].includes(segs[0])) {
      socials.github.push({ owner: segs[0], repo: segs[1]?.replace(/\.git$/, "") });
    } else if (host === "t.me" || host === "telegram.me") {
      if (segs[0] && /^[A-Za-z0-9_]{4,32}$/.test(segs[0]) && segs[0] !== "share") socials.telegram.push(segs[0]);
    } else if (host === "discord.gg" || ((host === "discord.com" || host === "discordapp.com") && segs[0] === "invite")) {
      const code = host === "discord.gg" ? segs[0] : segs[1];
      if (code && /^[A-Za-z0-9-]{2,32}$/.test(code)) socials.discord.push(code);
    } else if (host === "medium.com" || host.endsWith(".medium.com")) {
      socials.medium.push(href);
    }

    if (/\b(docs?|documentation|gitbook|developers?)\b/i.test(label) || /^docs\.|gitbook\.io$/.test(host) || /\/docs(\/|$)/.test(u.pathname)) {
      docs.add(href);
    }
    if (/\b(white\s?paper|lite\s?paper)\b/i.test(label) || /whitepaper|litepaper/i.test(u.pathname)) whitepapers.add(href);
    if (AUDITOR_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`)) || (/\baudit\b/i.test(label) && /\.pdf$/i.test(u.pathname))) {
      audits.add(href);
    }

    const explorer = EXPLORERS.find(([re]) => re.test(host));
    if (explorer || DEX_SITES.test(host)) {
      for (const seg of segs) {
        const m = detectAddress(seg);
        if (m.length) {
          const chainHint =
            explorer?.[1] ??
            (DEX_SITES.test(host) && segs[0] ? dexChainSegment(segs[0]) : null);
          addContract({ address: m[0].normalized, chainHint, source: explorer ? "explorer-link" : "dex-link", context: label.slice(0, 120) || href });
        }
      }
    }
  });

  // Addresses in visible text. EVM is unambiguous; base58 needs a nearby keyword.
  for (const m of text.matchAll(/0x[a-fA-F0-9]{40}\b/g)) {
    const found = detectAddress(m[0]);
    if (found.length) addContract({ address: found[0].normalized, chainHint: null, source: "text", context: text.slice(Math.max(0, m.index! - 60), m.index! + 50) });
  }
  for (const m of text.matchAll(/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g)) {
    const before = text.slice(Math.max(0, m.index! - 30), m.index!);
    if (!SOL_CONTEXT.test(before)) continue;
    const found = detectAddress(m[0]);
    if (found.some((f) => f.family === "solana")) {
      addContract({ address: m[0], chainHint: "solana", source: "text", context: before + m[0] });
    }
  }

  const claims: ExtractedClaim[] = [];
  const seen = new Set<string>();
  for (const s of sentences(text)) {
    for (const [type, re] of CLAIM_PATTERNS) {
      if (re.test(s) && !seen.has(s)) {
        seen.add(s);
        claims.push({ type, text: s });
        break;
      }
    }
    if (claims.length >= 40) break;
  }

  const forms = $("form")
    .map((_, f) => {
      const inputs = $(f).find("input:not([type=hidden]), textarea, select");
      let labelled = 0;
      inputs.each((__, i) => {
        const id = $(i).attr("id");
        if ($(i).attr("aria-label") || $(i).attr("aria-labelledby") || $(i).closest("label").length || (id && $(`label[for="${id}"]`).length)) labelled++;
      });
      return {
        action: $(f).attr("action") ?? null,
        method: ($(f).attr("method") ?? "get").toLowerCase(),
        inputs: inputs.length,
        hasPassword: $(f).find("input[type=password]").length > 0,
        labelledInputs: labelled,
      };
    })
    .get();

  return {
    url: pageUrl,
    title: $("title").first().text().trim() || null,
    description: meta('meta[name="description"]'),
    canonical: $('link[rel="canonical"]').attr("href") ?? null,
    lang: $("html").attr("lang") ?? null,
    ogTitle: meta('meta[property="og:title"]'),
    ogImage: meta('meta[property="og:image"]'),
    h1: $("h1")
      .map((_, h) => $(h).text().replace(/\s+/g, " ").trim())
      .get()
      .filter(Boolean)
      .slice(0, 5),
    textLength: text.length,
    text: text.slice(0, 20_000),
    internalLinks: [...internal].slice(0, 300),
    externalLinks: [...external].slice(0, 300),
    socials: {
      x: [...new Set(socials.x.map((h) => h.toLowerCase()))],
      github: dedupeBy(socials.github, (g) => `${g.owner.toLowerCase()}/${g.repo?.toLowerCase() ?? ""}`),
      telegram: [...new Set(socials.telegram)],
      discord: [...new Set(socials.discord)],
      medium: [...new Set(socials.medium)],
    },
    docs: [...docs].slice(0, 10),
    whitepapers: [...whitepapers].slice(0, 5),
    auditLinks: [...audits].slice(0, 10),
    contracts: [...contracts.values()].slice(0, 20),
    claims,
    images: $("img")
      .map((_, i) => ({ src: $(i).attr("src") ?? "", alt: $(i).attr("alt") ?? null }))
      .get()
      .slice(0, 200),
    forms,
    buttons: $("button, [role=button]")
      .map((_, b) => {
        const t = $(b).text().replace(/\s+/g, " ").trim();
        return { text: t.slice(0, 60), hasName: Boolean(t || $(b).attr("aria-label") || $(b).attr("title")) };
      })
      .get()
      .slice(0, 100),
    metaRobots: meta('meta[name="robots"]'),
  };
}

function dexChainSegment(seg: string): string | null {
  const map: Record<string, string> = {
    ethereum: "ethereum", eth: "ethereum", base: "base", bsc: "bsc", arbitrum: "arbitrum", optimism: "optimism",
    polygon: "polygon", polygon_pos: "polygon", avalanche: "avalanche", avax: "avalanche", robinhood: "robinhood", ink: "ink", solana: "solana",
  };
  return map[seg.toLowerCase()] ?? null;
}

function dedupeBy<T>(items: T[], key: (t: T) => string): T[] {
  const m = new Map<string, T>();
  for (const i of items) if (!m.has(key(i))) m.set(key(i), i);
  return [...m.values()];
}
