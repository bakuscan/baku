/**
 * ============================== TEST DATA ==============================
 * Mock provider responses for a fictional project ("Testcoin", testcoin.test).
 * Used ONLY by automated tests and the clearly-labelled demo seed. Nothing
 * here describes a real project, token, wallet or person.
 * ======================================================================
 */
import type { HttpClient, ProviderHealth, TextResponse } from "@/lib/http/client";
import { HttpError } from "@/lib/http/client";

export const TEST_SITE = "https://testcoin.test";
export const TEST_TOKEN = "0x1111111111111111111111111111111111111111";
export const TEST_PAIR = "0x2222222222222222222222222222222222222222";
export const TEST_CREATOR = "0x3333333333333333333333333333333333333333";
export const TEST_WHALE = "0x4444444444444444444444444444444444444444";

export const TEST_HOMEPAGE = `<!doctype html><html lang="en"><head>
<title>Testcoin — TEST DATA fixture</title>
<meta name="description" content="Fictional project used for automated tests.">
<link rel="canonical" href="${TEST_SITE}/">
<meta property="og:title" content="Testcoin">
</head><body>
<h1>Testcoin (TEST DATA)</h1>
<nav><a href="/docs">Docs</a> <a href="/whitepaper.pdf">Whitepaper</a> <a href="/team">Team</a></nav>
<p>Contract: <a href="https://etherscan.io/token/${TEST_TOKEN}">${TEST_TOKEN}</a></p>
<p>Audited by CertiK. <a href="https://skynet.certik.com/projects/testcoin">Audit report</a></p>
<p>Listed on Uniswap and trading now.</p>
<p>Join 50,000 holders in our community.</p>
<p>Liquidity is locked for 12 months. Ownership renounced.</p>
<p>We are in partnership with Example Labs.</p>
<footer>
<a href="https://x.com/testcoin_fx">X</a>
<a href="https://github.com/testcoin-fixture/core">GitHub</a>
<a href="https://t.me/testcoin_fixture">Telegram</a>
</footer></body></html>`;

const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();

type Route = [RegExp, (url: string, body?: unknown) => { status: number; json?: unknown; text?: string; headers?: Record<string, string> }];

export const TEST_ROUTES: Route[] = [
  [/^https:\/\/testcoin\.test\/?$/, () => ({ status: 200, text: TEST_HOMEPAGE, headers: { "content-type": "text/html", "strict-transport-security": "max-age=31536000", "x-content-type-options": "nosniff" } })],
  [/^https:\/\/testcoin\.test\/(docs|team)$/, () => ({ status: 200, text: "<html><body>ok</body></html>" })],
  [/^https:\/\/testcoin\.test\/whitepaper\.pdf$/, () => ({ status: 404, text: "not found" })],
  [/^http:\/\/testcoin\.test\//, () => ({ status: 200, text: "" })],
  [/api\.dexscreener\.com\/latest\/dex\/tokens\/0x1111/i, () => ({
    status: 200,
    json: {
      pairs: [{
        chainId: "ethereum", dexId: "uniswap", url: `https://dexscreener.com/ethereum/${TEST_PAIR}`, pairAddress: TEST_PAIR,
        baseToken: { address: TEST_TOKEN, name: "Testcoin", symbol: "TEST" }, quoteToken: { address: "0xc02a", name: "Wrapped Ether", symbol: "WETH" },
        priceUsd: "0.0123", txns: { h24: { buys: 120, sells: 90 } }, volume: { h24: 54000 }, priceChange: { h24: -3.2 },
        liquidity: { usd: 180000 }, fdv: 12300000, marketCap: 9000000, pairCreatedAt: Date.now() - 200 * 86_400_000,
        info: { websites: [{ label: "Website", url: TEST_SITE }], socials: [{ type: "twitter", url: "https://x.com/testcoin_fx" }] },
      }],
    },
  })],
  [/api\.dexscreener\.com\/latest\/dex\/tokens\//, () => ({ status: 200, json: { pairs: [] } })],
  [/api\.gopluslabs\.io\/api\/v1\/token_security\/1/, () => ({
    status: 200,
    json: {
      code: 1,
      result: {
        [TEST_TOKEN]: {
          is_open_source: "1", is_proxy: "0", is_mintable: "1", owner_address: TEST_CREATOR, can_take_back_ownership: "0",
          owner_change_balance: "0", hidden_owner: "0", selfdestruct: "0", external_call: "0", buy_tax: "0.01", sell_tax: "0.02",
          cannot_buy: "0", cannot_sell_all: "0", slippage_modifiable: "0", is_honeypot: "0", transfer_pausable: "0", is_blacklisted: "1",
          holder_count: "4200", total_supply: "1000000000", creator_address: TEST_CREATOR, creator_percent: "0.18",
          holders: [
            { address: TEST_PAIR, tag: "UniswapV2", is_contract: 1, percent: "0.12", is_locked: 0 },
            { address: TEST_CREATOR, tag: "", is_contract: 0, percent: "0.18", is_locked: 0 },
            { address: TEST_WHALE, tag: "", is_contract: 0, percent: "0.09", is_locked: 0 },
            { address: "0x000000000000000000000000000000000000dead", tag: "Null Address", is_contract: 0, percent: "0.05", is_locked: 0 },
            ...Array.from({ length: 6 }, (_, i) => ({ address: `0x55555555555555555555555555555555555555${i}0`, tag: "", is_contract: 0, percent: "0.02", is_locked: 0 })),
          ],
          lp_holders: [{ address: "0x6666666666666666666666666666666666666666", tag: "", is_contract: 0, percent: "0.95", is_locked: 0 }],
        },
      },
    },
  })],
  [/api\.honeypot\.is\/v2\/IsHoneypot/, () => ({ status: 200, json: { simulationSuccess: true, honeypotResult: { isHoneypot: false }, simulationResult: { buyTax: 1, sellTax: 2, transferTax: 0 }, summary: { risk: "low", riskLevel: 1 } } })],
  [/api\.github\.com\/users\/testcoin-fixture$/, () => ({ status: 200, json: { login: "testcoin-fixture", type: "Organization", name: "Testcoin", blog: TEST_SITE, bio: null, twitter_username: null, public_repos: 3, followers: 40, created_at: iso(400), html_url: "https://github.com/testcoin-fixture" } })],
  [/api\.github\.com\/repos\/testcoin-fixture\/core$/, () => ({ status: 200, json: { full_name: "testcoin-fixture/core", name: "core", owner: { login: "testcoin-fixture" }, html_url: "https://github.com/testcoin-fixture/core", description: "TEST DATA", homepage: TEST_SITE, fork: false, archived: false, stargazers_count: 12, forks_count: 3, watchers_count: 12, open_issues_count: 2, default_branch: "main", license: { spdx_id: "MIT" }, created_at: iso(380), pushed_at: iso(3), updated_at: iso(3), language: "Solidity", size: 900 } })],
  [/api\.github\.com\/orgs\/testcoin-fixture\/repos/, () => ({ status: 200, json: [] })],
  [/api\.github\.com\/repos\/testcoin-fixture\/core\/commits/, () => ({ status: 200, json: Array.from({ length: 30 }, (_, i) => ({ sha: `abc${i}def0000000`, commit: { author: { name: i % 3 ? "dev-a" : "dev-b", date: iso(i * 4) }, committer: { date: iso(i * 4) }, message: `commit ${i}` }, author: { login: i % 3 ? "dev-a" : "dev-b" } })) })],
  [/api\.github\.com\/repos\/testcoin-fixture\/core\/contributors/, () => ({ status: 200, json: [{ login: "dev-a", contributions: 20, type: "User" }, { login: "dev-b", contributions: 10, type: "User" }] })],
  [/api\.github\.com\/repos\/testcoin-fixture\/core\/releases/, () => ({ status: 200, json: [{ tag_name: "v1.2.0", published_at: iso(20), prerelease: false, draft: false }] })],
  [/api\.github\.com\/repos\/testcoin-fixture\/core\/pulls/, () => ({ status: 200, json: [{ state: "closed", merged_at: iso(5), created_at: iso(6) }] })],
  [/api\.github\.com\/repos\/testcoin-fixture\/core\/contents\/$/, () => ({ status: 200, json: [{ name: "test", type: "dir", path: "test" }, { name: "foundry.toml", type: "file", path: "foundry.toml" }, { name: "README.md", type: "file", path: "README.md" }] })],
  [/api\.github\.com\/repos\/testcoin-fixture\/core\/actions\/workflows/, () => ({ status: 200, json: { total_count: 1, workflows: [{ name: "CI", state: "active" }] } })],
  [/api\.github\.com\/repos\/testcoin-fixture\/core\/languages/, () => ({ status: 200, json: { Solidity: 9000 } })],
  [/api\.github\.com\/repos\/testcoin-fixture\/core\/readme/, () => ({ status: 200, json: { content: Buffer.from("# Testcoin\n" + "TEST DATA ".repeat(200)).toString("base64"), encoding: "base64" } })],
  [/api\.github\.com\/search\/issues/, () => ({ status: 200, json: { total_count: 18 } })],
  [/^https:\/\/t\.me\/testcoin_fixture$/, () => ({ status: 200, text: '<div class="tgme_page_title">Testcoin (TEST DATA)</div><div class="tgme_page_extra">2 400 members, 130 online</div>' })],
  [/skynet\.certik\.com\/projects\/testcoin/, () => ({ status: 200, text: `<html><body>Testcoin audit. Contract ${TEST_TOKEN}</body></html>` })],
];

/** HttpClient that serves TEST_ROUTES and 404s everything else. Never touches the network. */
export function mockHttp(routes: Route[] = TEST_ROUTES): HttpClient & { calls: string[] } {
  const calls: string[] = [];
  const health = new Map<string, ProviderHealth>();
  const handle = (url: string, provider: string, body?: unknown) => {
    calls.push(url);
    const route = routes.find(([re]) => re.test(url));
    const res = route ? route[1](url, body) : { status: 404, text: "not found (test fixture)" };
    const h = health.get(provider) ?? { ok: 0, rateLimited: 0, errors: 0, unauthorized: 0, totalMs: 0 };
    if (res.status < 400) h.ok++;
    else h.errors++;
    health.set(provider, h);
    return res;
  };
  return {
    calls,
    health,
    get requestCount() {
      return calls.length;
    },
    async getJson<T>(url: string, o: { provider: string }) {
      const r = handle(url, o.provider);
      if (r.status >= 400) throw new HttpError(`${o.provider}: HTTP ${r.status}`, r.status, o.provider);
      return (r.json ?? JSON.parse(r.text ?? "null")) as T;
    },
    async postJson<T>(url: string, body: unknown, o: { provider: string }) {
      const r = handle(url, o.provider, body);
      if (r.status >= 400) throw new HttpError(`${o.provider}: HTTP ${r.status}`, r.status, o.provider);
      return (r.json ?? {}) as T;
    },
    async getText(url: string, o: { provider: string; acceptStatus?: (s: number) => boolean }): Promise<TextResponse> {
      const r = handle(url, o.provider);
      if (o.acceptStatus && !o.acceptStatus(r.status)) throw new HttpError(`${o.provider}: HTTP ${r.status}`, r.status, o.provider);
      return { status: r.status, url, headers: r.headers ?? {}, text: r.text ?? JSON.stringify(r.json ?? ""), redirectChain: [], durationMs: 1, truncated: false };
    },
  };
}
