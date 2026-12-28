/** Writes the bot's reply. Every word comes from the report; nothing from the post that called it. */

export const POST_LIMIT = 280;

/** Length as X counts it: links are 23, emoji and most non-Latin characters are 2. */
export function postLength(text: string): number {
  const rest = text.replace(/https?:\/\/\S+/g, "");
  let n = ((text.match(/https?:\/\/\S+/g) ?? []).length) * 23;
  for (const ch of rest) {
    const c = ch.codePointAt(0)!;
    n += c <= 0x10ff || (c >= 0x2000 && c <= 0x200d) || (c >= 0x2010 && c <= 0x201f) || (c >= 0x2032 && c <= 0x2037) ? 1 : 2;
  }
  return n;
}

/** Contract and wallet addresses, whole or shortened (0x1f98…F984). */
const ADDRESS = /0x[0-9a-f]{3,}(?:(?:…|\.{2,3})[0-9a-f]+)?|\b[1-9A-HJ-NP-Za-km-z]{3,}…[1-9A-HJ-NP-Za-km-z]{3,}\b|\b[1-9A-HJ-NP-Za-km-z]{32,}\b/gi;

/**
 * Report text may quote a hostile site: no mentions, hashtags or live links in
 * the bot's name. Addresses and $TICKERS never appear in a reply at all, so it
 * cannot be read as a call to buy; they are in the linked report.
 */
function plain(s: string): string {
  return s
    .replace(ADDRESS, "[address]")
    .replace(/\$(?=\d*[A-Za-z]{2})\w+/g, "the token")
    .replace(/https?:\/\//gi, "")
    .replace(/[@#$](?=\w)/g, "")
    .replace(/(?<=\w)\.(?=[A-Za-z]{2})/g, "[.]")
    .replace(/\s+/g, " ")
    .trim();
}

const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);

/** What the bot calls the target: nothing anyone can click through to a scam. */
export function safeTarget(normalized: string): string {
  const s = normalized.replace(/^https?:\/\/(www\.)?/, "").replace(/[?#].*$/, "");
  if (/^[A-Za-z0-9]{32,}$/.test(s)) return "this contract";
  if (s.startsWith("$")) return "this token";
  if (/^x\.com\//i.test(s)) return "this X account";
  if (/^github\.com\/[^/]+\/./i.test(s)) return "this repo";
  if (/^github\.com\//i.test(s)) return "this GitHub account";
  return cut(plain(s.split("/")[0]), 60);
}

/**
 * Findings as something a person would say. Titles that quote the project
 * (claims, button labels, handles) are described, never repeated.
 */
const SAID: [RegExp, string | ((m: RegExpMatchArray) => string)][] = [
  // good
  [/^All (\d+) pages checked/, "every page loads fine"],
  [/^Audit claim confirmed/, "the auditor confirms the audit"],
  [/^X profile and website link to each other/, "the site and its X account vouch for each other"],
  [/^Wallet connection/, "connecting a wallet behaves as it should"],
  [/^Google sign-in works/, "Google sign-in works"],
  // bad
  [/^Honeypot/, "you can buy but not sell"],
  [/^Asks for a transaction right after/, "it asks for a transaction the moment a wallet connects"],
  [/^Contradicted claim/, "one of its claims doesn't match what I found"],
  [/^Token profile points to a different website/, "the token points to a different website"],
  [/^Website claims active development/, "it says it's still building, but the code went quiet"],
  [/^Contract source code is not verified/, "the contract's code is hidden"],
  [/^Mint authority is not revoked/, "someone can still mint more"],
  [/^Freeze authority is active/, "someone can freeze your tokens"],
  [/^High trading tax \(([\d.]+)%\)/, (m) => `trading costs a ${Math.round(Number(m[1]))}% tax`],
  [/^(\d+) of (\d+) simulated holder sells failed/, (m) => `${m[1]} of ${m[2]} test sells failed`],
  [/^Token-2022 extensions/, "the token has risky powers built in"],
  [/^No DEX liquidity/, "there is no liquidity to trade against"],
  [/^Thin liquidity/, "the liquidity is thin for that valuation"],
  [/^Liquidity is not locked/, "the liquidity isn't locked"],
  [/^Token began trading less than a day/, "it has been trading for less than a day"],
  [/^Token began trading (\d+) days/, (m) => `it has only been trading for ${days(m[1])}`],
  [/^Top 10 holders control (\d+)%/, (m) => `ten wallets hold ${m[1]}% of the supply`],
  [/^(A contract|Single wallet) holds ([\d.]+)%/, (m) => `one ${m[1] === "A contract" ? "contract" : "wallet"} holds ${Math.round(Number(m[2]))}% of the supply`],
  [/^Deployer wallet holds ([\d.]+)%/, (m) => `the deployer holds ${Math.round(Number(m[1]))}% of the supply`],
  [/^Deployer launched (\d+) other tokens; (\d+)/, (m) => `the deployer launched ${m[1]} other tokens and ${m[2]} are nearly dead`],
  [/^Deployer sold or added ([\d.]+)%/, (m) => `the deployer moved ${Math.round(Number(m[1]))}% of the supply into pools`],
  [/^Homepage returned HTTP/, "the homepage didn't load properly"],
  [/^Website is not served over HTTPS/, "the site isn't secured with HTTPS"],
  [/^(\d+) of (\d+) pages are broken/, (m) => `${m[1]} of ${m[2]} pages are broken`],
  [/broken images or errors$/, "some pages have broken images or errors"],
  [/^Placeholder or empty content/, "some pages are empty or placeholders"],
  [/^Website uses high-pressure marketing/, "the site pushes you to hurry"],
  [/^Google sign-in is broken/, "Google sign-in is broken"],
  [/ does nothing$/, "the connect button does nothing"],
  [/^X account is (?:less than a|only 0) day/, "its X account is less than a day old"],
  [/^X account is only (\d+)/, (m) => `its X account is only ${days(m[1])} old`],
  [/^Linked X account/, "the X account it links to is gone or suspended"],
  [/^No X posts for (\d+) days/, (m) => `it hasn't posted on X for ${days(m[1])}`],
  [/^Linked GitHub account does not exist/, "the GitHub it links to doesn't exist"],
  [/^GitHub account has no public/, "its GitHub has no code of its own"],
  [/^Primary repository is archived/, "the main code repo is archived"],
  [/^No code pushed for (\d+) days/, (m) => `nobody has pushed code for ${days(m[1])}`],
  [/^(\d+) dependencies with known/, (m) => `its code uses ${m[1]} packages with known holes`],
];

const days = (n: string) => `${n} day${n === "1" ? "" : "s"}`;

/** A finding as a clause, or null when there is no safe way to say it. */
export function say(title: string): string | null {
  for (const [re, words] of SAID) {
    const m = title.match(re);
    if (m) return typeof words === "string" ? words : words(m);
  }
  return null;
}

/** The last word per verdict. In the old stories a baku pays with leaves that look like money. */
const VERDICT_LINES: Record<string, string[]> = {
  REAL: ["No leaves here.", "What you see is what is there."],
  "LIKELY REAL": ["Mostly money, maybe a leaf or two.", "The disguise check came back mostly clean."],
  "PARTLY REAL": ["Some of it is money. Some of it is leaves.", "Real in places, leaves in others."],
  "LIKELY LARP": ["Smells like leaves to me.", "I know a costume when I see one."],
  LARP: ["That's a pile of leaves.", "All costume, nobody inside."],
  SCAM: ["This one bites. I'd keep my wallet far away.", "I wouldn't let it near my wallet."],
  UNCLEAR: ["Too dark to tell yet.", "Can't call it from what I could see."],
};

export interface ReplyInput {
  target: string;
  score: number | null;
  verdict: string | null;
  /** Report findings, most serious first. */
  findings: { title: string; severity: string }[];
  /** Share of the checks that had data, 0 to 1. */
  coverage?: number | null;
  reportUrl: string | null;
  /** How many times this target has been asked about. Also keeps repeat answers from being identical, which X rejects. */
  asked: number;
  /** Picks between wordings; the same seed gives the same reply. */
  seed?: string;
}

const pick = (options: string[], seed: string) => options[[...seed].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % options.length];
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function composeReply(r: ReplyInput): string {
  const seed = r.seed ?? "";
  const name = safeTarget(r.target);
  const pages = r.findings.map((f) => /^All (\d+) pages checked/.exec(f.title)?.[1] ?? /^\d+ of (\d+) pages are broken/.exec(f.title)?.[1]).find(Boolean);
  const intro = pages ? pick([`I walked through ${pages} pages of ${name}.`, `I sniffed around ${pages} pages of ${name}.`], seed) : pick([`I sniffed around ${name}.`, `I took a good look at ${name}.`], seed);
  const said = (severities: string[], max: number) => [...new Set(r.findings.filter((f) => severities.includes(f.severity)).flatMap((f) => say(f.title) ?? []))].slice(0, max);
  const bad = said(["critical", "high", "medium"], 2);
  const good = said(["positive"], 1);
  const partial = r.coverage != null && r.coverage < 0.6 ? `I could only check ${Math.round(r.coverage * 100)}% of the story.` : "";

  const verdict = (r.verdict ?? "UNCLEAR").toUpperCase();
  const label = upper(verdict.toLowerCase()).replace(/larp/i, "LARP");
  const ending = `${r.score === null ? "No score yet, not enough evidence." : `${label}, ${Math.round(r.score)}/100.`} ${pick(VERDICT_LINES[verdict] ?? VERDICT_LINES.UNCLEAR, seed)}`;
  const tail = [r.asked > 1 && `Asked ${r.asked} times so far.`, r.reportUrl && `What I found: ${r.reportUrl}`, "Automated, not advice."].filter(Boolean).join("\n");

  const story = (g: string[], b: string[], p: string) =>
    [
      intro,
      g.length ? `${upper(g[0])}.` : "",
      b.length ? `${g.length ? "But " : ""}${g.length ? b.join(", and ") : upper(b.join(", and "))}.` : g.length || p || r.score === null ? "" : "Nothing alarming turned up.",
      p,
    ].filter(Boolean).join(" ");
  // Tell less of the story until it fits, keeping the worst finding to the end.
  const versions = [story(good, bad, partial), story(good, bad.slice(0, 1), partial), story([], bad.slice(0, 1), partial), story([], bad.slice(0, 1), ""), intro];
  const whole = versions.map((v) => [v, ending, tail].join("\n\n"));
  return whole.find((t) => postLength(t) <= POST_LIMIT) ?? whole[whole.length - 1];
}

export function composeFailure(target: string, asked = 1): string {
  return `I couldn't get a proper look at ${safeTarget(target)}. Send me the full site link or the contract and I'll try again.${asked > 1 ? ` (${asked})` : ""}`;
}
