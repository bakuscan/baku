/**
 * What a project's website says it is: name, description, category and the
 * basics a visitor would look for (docs, whitepaper, audit, team). Pure
 * keyword heuristics over the rendered text; no model involved.
 */
import type { PageExtract } from "@/lib/recon/extract";

export interface ProjectProfile {
  name: string | null;
  description: string | null;
  categories: string[];
  has: { docs: boolean; whitepaper: boolean; audit: boolean; team: boolean; contracts: number; socials: number };
  /** Marketing phrases typical of high-risk projects (guaranteed returns, 100x, ...). */
  hype: string[];
}

const CATEGORY_RULES: [string, RegExp, number][] = [
  // label, pattern, matches needed
  ["DEX / swap", /\b(swap|dex|liquidity pool|amm|exchange tokens)\b/gi, 2],
  ["Perpetuals / trading", /\b(perps?|perpetuals?|leverage|futures|margin trading)\b/gi, 2],
  ["Lending", /\b(lend|lending|borrow|borrowing|collateral|liquidation)\b/gi, 2],
  ["Staking / yield", /\b(staking|stake|yield|apy|apr|farming|vaults?)\b/gi, 2],
  ["Bridge", /\b(bridge|bridging|cross-chain)\b/gi, 2],
  ["NFT", /\b(nfts?|collectibles?|mint(ing)? your)\b/gi, 2],
  ["Launchpad / presale", /\b(presale|pre-sale|launchpad|ido|ico|token sale|whitelist sale)\b/gi, 1],
  ["Blockchain / L2", /\b(layer[- ]?2|rollup|mainnet|testnet|validators?|blockchain network)\b/gi, 2],
  ["Wallet", /\b(self-custod\w*|wallet app|seed phrase|download the wallet)\b/gi, 2],
  ["Gaming", /\b(play[- ]to[- ]earn|p2e|web3 game|gaming)\b/gi, 2],
  ["Meme coin", /\b(meme ?coin|memecoin|meme token)\b/gi, 1],
  ["DAO / governance", /\b(dao|governance|proposals?|voting power)\b/gi, 2],
  ["AI", /\b(ai agents?|artificial intelligence|ai-powered)\b/gi, 1],
  ["Payments", /\b(payments?|pay with crypto|merchants?)\b/gi, 3],
];

const HYPE_RULES: [string, RegExp][] = [
  ["Promises guaranteed returns", /\bguaranteed (returns?|profits?|income)\b/i],
  ["Advertises 100x / 1000x gains", /\b\d{3,4}x\b/i],
  ["Calls itself risk-free", /\brisk[- ]free\b/i],
  ["Countdown pressure (\"presale ends\")", /\b(presale|sale) (ends|ending) (soon|in)\b/i],
  ["Promises passive income", /\bpassive income\b/i],
  ["Claims to be the next big coin", /\bnext (bitcoin|ethereum|shiba|pepe|doge)\b/i],
];

export function projectProfile(extract: PageExtract, pageTitles: string[], pageUrls: string[]): ProjectProfile {
  const text = `${extract.title ?? ""} ${extract.description ?? ""} ${extract.h1.join(" ")} ${extract.text}`.slice(0, 60_000);
  const categories = CATEGORY_RULES.map(([label, re, need]) => ({ label, n: (text.match(re) ?? []).length, need }))
    .filter((c) => c.n >= c.need)
    .sort((a, b) => b.n - a.n)
    .slice(0, 3)
    .map((c) => c.label);
  const name =
    extract.ogTitle?.split(/[|\-–—:]/)[0].trim() ||
    extract.title?.split(/[|\-–—:]/)[0].trim() ||
    null;
  const s = extract.socials;
  return {
    name: name || null,
    description: extract.description?.trim() || null,
    categories,
    has: {
      docs: extract.docs.length > 0,
      whitepaper: extract.whitepapers.length > 0,
      audit: extract.auditLinks.length > 0,
      team: [...pageUrls, ...pageTitles].some((t) => /\b(team|about[- ]us|our team|founders?)\b/i.test(t)),
      contracts: extract.contracts.length,
      socials: s.x.length + s.github.length + s.telegram.length + s.discord.length + s.medium.length,
    },
    hype: HYPE_RULES.filter(([, re]) => re.test(text)).map(([label]) => label),
  };
}
