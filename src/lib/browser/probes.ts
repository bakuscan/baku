/**
 * Sign-in probes run inside the sandboxed audit browser:
 *
 * - Wallet: a test EIP-1193 wallet (announced via EIP-6963 and window.ethereum)
 *   is injected before the page loads. The probe clicks the site's
 *   "Connect wallet" button, picks a wallet in the modal and records what the
 *   site asks the wallet for. The test wallet has no funds and rejects every
 *   signature and transaction request, and the sandbox blocks all non-GET
 *   network traffic (except `isSetupRead`), so nothing can be signed, sent or
 *   written.
 * - Google: finds "Sign in with Google" links/buttons and opens the Google
 *   OAuth page they lead to, checking whether Google shows a sign-in screen or
 *   a configuration error (invalid_client, redirect_uri_mismatch, ...).
 * - Other sign-in methods are detected but not exercised.
 */
import path from "node:path";

import type { BrowserContext, Page } from "playwright";

import { safeFetch } from "@/lib/security/safe-fetch";

export const TEST_WALLET_ADDRESS = "0x000000000000000000000000000000000000c1a5";

export interface WalletProbe {
  /** A connect-wallet control was found on the probed page. */
  found: boolean;
  pageUrl: string | null;
  buttonLabel: string | null;
  /** Clicking it opened a wallet picker (modal with wallet names or our test wallet). */
  modalOpened: boolean;
  walletOptions: string[];
  /** The click visibly did something: a dialog, a sign-in form or another page. Missing in older reports. */
  reacted?: boolean;
  /** Login requests the sandbox itself blocked, so a failure here may be ours and not the site's. */
  blockedLogin?: string[];
  /** The site asked the injected wallet for accounts (a real connect attempt). */
  accountsRequested: boolean;
  /** After connecting, the site displayed the test wallet address. */
  connectedShown: boolean;
  /** The site asked the wallet to sign a message (e.g. Sign-In with Ethereum) or send a transaction; we rejected it. */
  signatureRequested: boolean;
  transactionRequested: boolean;
  /** JSON-RPC methods the site called on the wallet. */
  methods: string[];
  chainsRequested: string[];
  /** Screenshot index suffixes saved next to the main screenshot. */
  shots: string[];
  notes: string[];
}

export interface GoogleProbe {
  found: boolean;
  via: "link" | "button" | "script" | null;
  pageUrl: string | null;
  label: string | null;
  /** Google's OAuth URL the site sent us to (client id and redirect kept, nothing else). */
  oauthUrl: string | null;
  /** true: Google showed a sign-in screen; false: Google showed an error; null: could not be determined. */
  works: boolean | null;
  error: string | null;
  shots: string[];
}

export interface LoginMethods {
  wallet: boolean;
  google: boolean;
  emailPassword: boolean;
  others: string[];
}

/**
 * Requests that only read a login kit's public settings but are sent as POST.
 * Exact addresses with an empty body: nothing about anyone is sent and nothing is written.
 */
const SETUP_READS = new Set(["https://authproxy.turnkey.com/v1/wallet_kit_config", "https://authproxy.turnkey.com/v1/wallet_kit_client_params"]);
export const isSetupRead = (method: string, url: string, body: string | null) => method === "POST" && !body && SETUP_READS.has(url);

/** Requests that look like part of signing in, as opposed to analytics. */
const LOGIN_REQUEST_RE = /auth|login|signin|sign-in|session|wallet|privy|dynamic|turnkey|magic|clerk|siwe|nonce/i;

/** The wallet choice inside a sign-in dialog that also offers email or social accounts. */
const WALLET_STEP = ["^(continue|sign in|log in|connect) with (a |your |crypto |external )*wallet$", "^(use |connect )?(a |your |external |crypto )*wallet$"];

const WALLET_BUTTON_RE = /\b(connect(\s+wallet)?|connect\s+to\s+wallet|sign\s*in\s+with\s+(ethereum|wallet)|log\s*in\s+with\s+wallet|wallet\s+connect)\b/i;
/** Buttons that often open the wallet picker when the label doesn't say "connect". */
const WALLET_FALLBACK_RE = /^(get started|log\s*in|sign\s*in|sign\s*up|launch app|start|enter app|open app)$/i;
/** Web3 wallet libraries; their presence means the site offers wallet sign-in somewhere. */
const WALLET_LIB_RE = /walletconnect|web3modal|rainbowkit|connectkit|@privy-io|privy\.io|dynamic\.xyz|dynamic-labs|thirdweb|wagmi|eip6963|appkit|reown/i;
/** Headings of wallet pickers (RainbowKit, Web3Modal, ConnectKit, custom modals). */
const MODAL_TITLES = ["Connect a wallet", "Connect a Wallet", "Connect Wallet", "Connect wallet", "Select a wallet", "Select Wallet", "Choose wallet", "Choose a wallet", "Other wallets", "Log in or sign up", "Sign in with wallet"];
const WALLET_NAMES = ["MetaMask", "WalletConnect", "Coinbase", "Rainbow", "Phantom", "Trust", "Rabby", "OKX", "Ledger", "Brave", "Zerion", "Uniswap", "Backpack", "Solflare", "Browser Wallet", "Injected", "Baku Test Wallet"];
const GOOGLE_RE = /\b(sign\s*in|log\s*in|continue|sign\s*up|register)\s+with\s+google\b|\bgoogle\b/i;
const OTHER_LOGINS: [string, RegExp][] = [
  ["X / Twitter", /\b(sign\s*in|log\s*in|continue)\s+with\s+(x|twitter)\b/i],
  ["Discord", /\b(sign\s*in|log\s*in|continue)\s+with\s+discord\b/i],
  ["GitHub", /\b(sign\s*in|log\s*in|continue)\s+with\s+github\b/i],
  ["Facebook", /\b(sign\s*in|log\s*in|continue)\s+with\s+facebook\b/i],
  ["Apple", /\b(sign\s*in|log\s*in|continue)\s+with\s+apple\b/i],
  ["Telegram", /\b(log\s*in|sign\s*in)\s+with\s+telegram\b|telegram-login/i],
  ["Email link / OTP", /\b(continue|sign\s*in|log\s*in)\s+with\s+email\b|magic\s+link/i],
];
const GOOGLE_ERRORS: [RegExp, string][] = [
  [/invalid_client/i, "invalid_client: the app's Google client ID is invalid or was deleted"],
  [/deleted_client/i, "deleted_client: the app's Google client was deleted"],
  [/redirect_uri_mismatch/i, "redirect_uri_mismatch: Google rejects the app's redirect address"],
  [/unauthorized_client/i, "unauthorized_client: the app is not allowed to use this sign-in flow"],
  [/access_denied|has not completed the google verification process|app is blocked/i, "The Google app is blocked or unverified"],
  [/Error 400|Error 401|Error 403/i, "Google showed an error page"],
];

/**
 * Injected before any page script: a test wallet that connects but never signs or sends.
 * Kept as plain JavaScript source so no compiler helper ends up inside the page.
 * Many dapps only list wallets they recognise, so inside this sandbox the wallet also
 * announces itself under MetaMask's EIP-6963 identity; it still holds no funds and
 * refuses every signature and transaction.
 */
function walletInitScript(address: string): string {
  return `(() => {
  const address = ${JSON.stringify(address)};
  const record = { calls: [] };
  window.__baku = record;
  const listeners = {};
  const emit = (event, value) => (listeners[event] || []).forEach((fn) => { try { fn(value); } catch (e) {} });
  const provider = {
    isMetaMask: true,
    isBakuTestWallet: true,
    selectedAddress: null,
    chainId: "0x1",
    request: async ({ method, params }) => {
      record.calls.push({ method, params });
      switch (method) {
        case "eth_requestAccounts":
        case "wallet_requestPermissions":
          provider.selectedAddress = address;
          emit("accountsChanged", [address]);
          emit("connect", { chainId: "0x1" });
          return method === "eth_requestAccounts" ? [address] : [{ parentCapability: "eth_accounts" }];
        case "eth_accounts":
          return provider.selectedAddress ? [address] : [];
        case "wallet_getPermissions":
          return provider.selectedAddress ? [{ parentCapability: "eth_accounts" }] : [];
        case "eth_chainId":
          return "0x1";
        case "net_version":
          return "1";
        case "eth_blockNumber":
          return "0x1";
        case "eth_getBalance":
          return "0x0";
        default: {
          const err = new Error("Rejected by the Baku test wallet");
          err.code = 4001;
          throw err;
        }
      }
    },
    on: (event, fn) => { (listeners[event] = listeners[event] || []).push(fn); return provider; },
    removeListener: (event, fn) => { listeners[event] = (listeners[event] || []).filter((f) => f !== fn); return provider; },
    enable: () => provider.request({ method: "eth_requestAccounts" }),
  };
  window.ethereum = provider;
  const icon = "data:image/svg+xml;base64," + btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#14ffec"/></svg>');
  const wallets = [
    { uuid: "6b3c6e4e-0000-4000-8000-00000000c1a5", name: "Baku Test Wallet", icon, rdns: "app.baku.testwallet" },
    { uuid: "6b3c6e4e-0000-4000-8000-00000000c1a6", name: "MetaMask", icon, rdns: "io.metamask" },
  ];
  const announce = () => wallets.forEach((info) => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) })));
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
})();`;
}

async function settle(page: Page, ms = 1_500) {
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
  await page.waitForTimeout(ms);
}

/**
 * Finds an element whose own text matches one of `patterns` and that a person
 * would actually see: inside the viewport, not transparent and not covered.
 * (Many sites keep their wallet modal in the DOM off-screen before it opens.)
 */
async function findOnScreen(page: Page, patterns: string[]): Promise<{ text: string; x: number; y: number } | null> {
  return page
    .evaluate((sources) => {
      const res = sources.map((s) => new RegExp(s, "i"));
      // Wallet pickers such as AppKit draw inside shadow roots, so walk through those too.
      const els: HTMLElement[] = [];
      const roots: ParentNode[] = [document.body];
      for (let i = 0; i < roots.length; i++)
        for (const el of Array.from(roots[i].querySelectorAll("*")) as HTMLElement[]) {
          els.push(el);
          if (el.shadowRoot) roots.push(el.shadowRoot);
        }
      for (const re of res) {
        for (const el of els) {
          const own = Array.from(el.childNodes)
            .filter((n) => n.nodeType === Node.TEXT_NODE)
            .map((n) => n.textContent ?? "")
            .join(" ")
            .replace(/\s+/g, " ")
            .trim();
          if (!own || own.length > 60 || !re.test(own)) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) continue;
          let o: HTMLElement | null = el;
          let hidden = false;
          while (o) {
            const cs = getComputedStyle(o);
            if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) < 0.1) {
              hidden = true;
              break;
            }
            o = o.assignedSlot ?? o.parentElement ?? ((o.getRootNode() as ShadowRoot).host as HTMLElement | undefined) ?? null;
          }
          if (hidden) continue;
          const x = r.left + r.width / 2;
          const y = r.top + r.height / 2;
          let top = document.elementFromPoint(x, y);
          while (top?.shadowRoot) {
            const inner: Element | null = top.shadowRoot.elementFromPoint(x, y);
            if (!inner || inner === top) break;
            top = inner;
          }
          let above: Node | null = el;
          while (above && above !== top) above = (above as Element).assignedSlot ?? above.parentNode ?? (above as ShadowRoot).host ?? null;
          if (top && (above || el.contains(top))) return { text: own, x, y };
        }
      }
      return null;
    }, patterns)
    .catch(() => null);
}

async function findButton(page: Page, re: RegExp) {
  const handles = await page.$$("button:visible, [role=button]:visible, a:visible");
  for (const h of handles.slice(0, 150)) {
    const label = ((await h.innerText().catch(() => "")) || (await h.getAttribute("aria-label").catch(() => "")) || "").replace(/\s+/g, " ").trim();
    if (label && label.length < 60 && re.test(label)) return { handle: h, label };
  }
  return null;
}

/** Sign-in methods implied by button labels the audit already saw (complements detectLogins). */
export function loginsFromLabels(labels: string[]): LoginMethods {
  const t = labels.filter((l) => l && l.length < 60);
  // Sign-in screens often label buttons with just the provider name ("Google", "Apple").
  const bare = (name: string) => t.some((l) => l.trim().toLowerCase() === name.toLowerCase());
  return {
    wallet: t.some((l) => WALLET_BUTTON_RE.test(l)),
    google: t.some((l) => GOOGLE_RE.test(l) && /sign|log|continue|register/i.test(l)) || bare("Google"),
    emailPassword: false,
    others: OTHER_LOGINS.filter(([name, re]) => t.some((l) => re.test(l)) || bare(name.split(" ")[0])).map(([n]) => n),
  };
}

/** Detects which sign-in methods a page offers, without clicking anything. */
export async function detectLogins(page: Page): Promise<LoginMethods> {
  return page
    .evaluate(
      ({ walletSrc, libSrc, googleSrc, others }) => {
        const texts = Array.from(document.querySelectorAll("button, [role=button], a"))
          .map((el) => (el.textContent ?? el.getAttribute("aria-label") ?? "").replace(/\s+/g, " ").trim())
          .filter((t) => t && t.length < 60);
        const html = document.documentElement.innerHTML.slice(0, 400_000);
        const walletRe = new RegExp(walletSrc, "i");
        const googleRe = new RegExp(googleSrc, "i");
        const scripts = Array.from(document.scripts).map((s) => s.src).join(" ");
        return {
          wallet: texts.some((t) => walletRe.test(t)) || new RegExp(libSrc, "i").test(`${scripts} ${html.slice(0, 200_000)}`),
          google:
            texts.some((t) => googleRe.test(t) && /sign|log|continue|register/i.test(t)) ||
            /accounts\.google\.com\/(o\/oauth2|gsi)/i.test(html),
          emailPassword: Boolean(document.querySelector("input[type=password]")),
          others: others.filter(([, src]) => texts.some((t) => new RegExp(src, "i").test(t)) || new RegExp(src, "i").test(html)).map(([name]) => name),
        };
      },
      { walletSrc: WALLET_BUTTON_RE.source, libSrc: WALLET_LIB_RE.source, googleSrc: GOOGLE_RE.source, others: OTHER_LOGINS.map(([n, r]) => [n, r.source] as [string, string]) },
    )
    .catch(() => ({ wallet: false, google: false, emailPassword: false, others: [] }));
}

/** Clicks "Connect wallet" with the injected test wallet and records what happens. */
export async function probeWallet(
  context: BrowserContext,
  url: string,
  shot: (page: Page, name: string) => Promise<string | null>,
): Promise<WalletProbe> {
  const result: WalletProbe = {
    found: false,
    pageUrl: url,
    buttonLabel: null,
    modalOpened: false,
    walletOptions: [],
    accountsRequested: false,
    connectedShown: false,
    signatureRequested: false,
    transactionRequested: false,
    methods: [],
    chainsRequested: [],
    shots: [],
    notes: [],
  };
  const page = await context.newPage();
  page.on("dialog", (d) => void d.dismiss().catch(() => {}));
  page.on("popup", (p) => void p.close().catch(() => {}));
  const blockedLogin = new Set<string>();
  page.on("requestfailed", (r) => {
    const u = r.url().split("?")[0];
    if (!["GET", "HEAD"].includes(r.method()) && LOGIN_REQUEST_RE.test(u) && !/^https:\/\/(pulse|cca-lite)\./.test(u) && blockedLogin.size < 10) blockedLogin.add(u.slice(0, 200));
  });
  try {
    await page.addInitScript({ content: walletInitScript(TEST_WALLET_ADDRESS) });
    await page.goto(url, { waitUntil: "load", timeout: 25_000 });
    await settle(page);
    const btn = (await findButton(page, WALLET_BUTTON_RE)) ?? (await findButton(page, WALLET_FALLBACK_RE));
    if (!btn) {
      result.notes.push("The site loads a wallet library but no connect button was found on this page.");
      return result;
    }
    result.found = true;
    result.buttonLabel = btn.label;
    const readScreen = () =>
      page
        .evaluate(() => ({
          url: location.href,
          lines: (document.body.innerText ?? "").split("\n").map((l) => l.trim()).filter(Boolean),
          dialogs: (Array.from(document.querySelectorAll("dialog[open], [role=dialog], [aria-modal=true]")) as HTMLElement[]).filter((d) => d.checkVisibility() && d.getBoundingClientRect().height > 2).length,
        }))
        .catch(() => null);
    const before = await readScreen();
    await btn.handle.click({ timeout: 5_000 }).catch(() => result.notes.push("The connect button could not be clicked."));
    await settle(page, 2_000);

    result.reacted = screenReacted(before, await readScreen());
    const escape = (t: string) => `^${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;
    const visibleNames = async () => {
      const seen: string[] = [];
      for (const n of WALLET_NAMES) if (await findOnScreen(page, [escape(n)])) seen.push(n);
      return seen;
    };
    // Many sign-in dialogs list email and social accounts first, with wallets one step further.
    const step = await findOnScreen(page, WALLET_STEP);
    if (step && result.reacted && !(await findOnScreen(page, ["^Baku Test Wallet$", "^MetaMask$"]))) {
      const signInShot = await shot(page, "wallet-signin");
      if (signInShot) result.shots.push(signInShot);
      await page.mouse.click(step.x, step.y);
      await settle(page, 2_000);
    }
    result.walletOptions = await visibleNames();
    result.modalOpened = result.walletOptions.length > 0 || Boolean(await findOnScreen(page, MODAL_TITLES.map(escape)));
    const modalShot = await shot(page, "wallet-modal");
    if (modalShot) result.shots.push(modalShot);

    // Some sites connect straight to window.ethereum; otherwise pick our wallet in the modal,
    // expanding "Other wallets"/"More" lists when it is not listed yet.
    const readCalls = () =>
      page.evaluate(() => (window as unknown as { __baku?: { calls: { method: string }[] } }).__baku?.calls.map((c) => c.method) ?? []).catch(() => [] as string[]);
    let calls = await readCalls();
    for (let round = 0; round < 3 && !calls.includes("eth_requestAccounts") && result.modalOpened; round++) {
      const option = await findOnScreen(page, ["^Baku Test Wallet$", "^MetaMask$", "^Browser wallet$", "^Injected"]);
      if (option) {
        await page.mouse.click(option.x, option.y);
        await settle(page, 2_500);
      } else {
        const more = await findOnScreen(page, ["^(other wallets|more wallets|all wallets|view all|show more|more options)$"]);
        if (!more) break;
        await page.mouse.click(more.x, more.y);
        await settle(page, 1_500);
        result.walletOptions = [...new Set([...result.walletOptions, ...(await visibleNames())])];
      }
      calls = await readCalls();
    }
    const recorded = await page
      .evaluate(() => (window as unknown as { __baku?: { calls: { method: string; params?: unknown }[] } }).__baku?.calls ?? [])
      .catch(() => [] as { method: string; params?: unknown }[]);
    calls = recorded.map((c) => c.method);
    result.methods = [...new Set(calls)];
    result.accountsRequested = calls.some((m) => m === "eth_requestAccounts" || m === "wallet_requestPermissions" || m === "enable");
    result.signatureRequested = calls.some((m) => /sign/i.test(m));
    result.transactionRequested = calls.some((m) => /sendTransaction|sendRawTransaction/i.test(m));
    result.chainsRequested = recorded
      .filter((c) => /wallet_(switch|add)EthereumChain/.test(c.method))
      .map((c) => String((c.params as { chainId?: string }[] | undefined)?.[0]?.chainId ?? "?"));
    const finalText = (await page.evaluate(() => document.body.innerText).catch(() => "")) ?? "";
    result.connectedShown = /0x0{2,}.{0,6}c1a5|c1a5/i.test(finalText);
    const connectedShot = await shot(page, "wallet-connected");
    if (connectedShot) result.shots.push(connectedShot);
    if (result.signatureRequested) result.notes.push("The site asked the wallet to sign a message after connecting; the test wallet declined.");
    if (result.transactionRequested) result.notes.push("The site asked the wallet to send a transaction right after connecting; the test wallet declined.");
  } catch (e) {
    result.notes.push(`Wallet check stopped: ${(e as Error).message.split("\n")[0].slice(0, 140)}`);
  } finally {
    result.blockedLogin = [...blockedLogin];
    await page.close().catch(() => {});
  }
  return result;
}

interface Screen {
  url: string;
  lines: string[];
  dialogs: number;
}

/** Did the click change what a person sees? Live prices and tickers alone do not count. */
export function screenReacted(before: Screen | null, after: Screen | null): boolean {
  if (!before || !after) return true; // The page went away mid-read, so something happened.
  if (after.url !== before.url || after.dialogs > before.dialogs) return true;
  const seen = new Set(before.lines);
  return after.lines.some((l) => !seen.has(l) && /wallet|sign in|log in|e-?mail|continue with/i.test(l));
}

/**
 * Reads Google's answer to an OAuth request. A valid app lands on a sign-in or
 * account chooser page; a broken one on an error page. Google reports OAuth
 * failures at /signin/oauth/error?authError=<base64 protobuf holding the reason>.
 */
export function judgeGoogleResponse(finalUrl: string, html: string, status: number): { works: boolean | null; error: string | null } {
  const errorPage = /\/oauth\/error/i.test(finalUrl);
  let reason = "";
  try {
    const raw = new URL(finalUrl).searchParams.get("authError");
    if (raw) reason = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("latin1").replace(/[^\x20-\x7e]+/g, " ").trim();
  } catch {
    reason = "";
  }
  const known = GOOGLE_ERRORS.find(([re]) => re.test(reason) || re.test(html) || re.test(finalUrl));
  if (known) return { works: false, error: known[1] };
  if (errorPage) return { works: false, error: `Google rejected the sign-in request${reason ? `: ${reason.slice(0, 120)}` : ""}` };
  if (status >= 400) return { works: false, error: `Google answered HTTP ${status}` };
  const signInPage = /\/(v3\/signin|signin\/(v2\/)?identifier|ServiceLogin|AccountChooser|signin\/oauth\/(id|consent|oauthchooseaccount))/i.test(finalUrl) || /<title>[^<]*(sign in|google accounts)/i.test(html);
  return { works: signInPage ? true : null, error: null };
}

/** Follows "Sign in with Google" to Google and checks whether Google accepts the app. */
export async function probeGoogle(
  context: BrowserContext,
  url: string,
  shot: (page: Page, name: string) => Promise<string | null>,
): Promise<GoogleProbe> {
  const result: GoogleProbe = { found: false, via: null, pageUrl: url, label: null, oauthUrl: null, works: null, error: null, shots: [] };
  const page = await context.newPage();
  page.on("dialog", (d) => void d.dismiss().catch(() => {}));
  try {
    await page.goto(url, { waitUntil: "load", timeout: 25_000 });
    await settle(page);
    // 1. A direct OAuth link.
    let oauthUrl = await page
      .evaluate(() => Array.from(document.links).map((a) => a.href).find((h) => /accounts\.google\.com\/o\/oauth2/i.test(h)) ?? null)
      .catch(() => null);
    if (oauthUrl) result.via = "link";
    // 2. A button: click it and catch the Google page (popup or same tab).
    if (!oauthUrl) {
      const btn = await findButton(page, /\b(sign\s*in|log\s*in|continue|sign\s*up)\s+with\s+google\b|^google$/i);
      if (btn) {
        result.via = "button";
        result.label = btn.label;
        // Catch the Google sign-in URL however the site opens it (popup, redirect or script).
        let seen: string | null = null;
        const onRequest = (req: import("playwright").Request) => {
          if (!seen && /accounts\.google\.com\/(o\/oauth2|signin\/oauth|v3\/signin|gsi\/select)/i.test(req.url())) seen = req.url();
        };
        context.on("request", onRequest);
        const popup = page.waitForEvent("popup", { timeout: 8_000 }).catch(() => null);
        await btn.handle.click({ timeout: 4_000 }).catch(() => {});
        const p = await popup;
        for (let i = 0; i < 10 && !seen; i++) await page.waitForTimeout(400);
        context.off("request", onRequest);
        if (seen && !p) oauthUrl = seen;
        if (p && seen && !/accounts\.google\.com/i.test(p.url())) {
          await p.close().catch(() => {});
          oauthUrl = seen;
        } else if (p) {
          await p.waitForLoadState("domcontentloaded", { timeout: 15_000 }).catch(() => {});
          if (/accounts\.google\.com/i.test(p.url())) {
            oauthUrl = p.url();
            await settle(p, 1_000);
            const s = await shot(p, "google");
            if (s) result.shots.push(s);
            const text = (await p.evaluate(() => document.body.innerText).catch(() => "")) ?? "";
            const err = GOOGLE_ERRORS.find(([re]) => re.test(text) || re.test(p.url()));
            result.works = err ? false : /sign in|choose an account|email or phone|continue to/i.test(text) ? true : null;
            result.error = err?.[1] ?? null;
          }
          await p.close().catch(() => {});
        } else {
          await settle(page, 1_500);
          if (/accounts\.google\.com/i.test(page.url())) oauthUrl = page.url();
        }
      }
    }
    // 3. Only the Google Identity Services script.
    if (!result.via) {
      const gsi = await page.evaluate(() => Boolean(document.querySelector('script[src*="accounts.google.com/gsi"], iframe[src*="accounts.google.com/gsi"], #g_id_onload, .g_id_signin'))).catch(() => false);
      if (gsi) result.via = "script";
    }
    result.found = result.via !== null;
    if (oauthUrl) {
      result.oauthUrl = oauthUrl.slice(0, 600);
      if (result.works === null) {
        // Ask Google directly (server side) and read its answer: a valid app lands on a
        // sign-in/account chooser page, a broken one on an error page.
        try {
          const res = await safeFetch(oauthUrl, { method: "GET", timeoutMs: 15_000, maxBytes: 600 * 1024, maxRedirects: 6 });
          const verdict = judgeGoogleResponse(res.finalUrl, new TextDecoder().decode(res.body), res.status);
          result.works = verdict.works;
          result.error = verdict.error;
        } catch (e) {
          result.error = `Google could not be reached: ${(e as Error).message.slice(0, 120)}`;
        }
        // Best-effort picture of what a visitor would see.
        const g = await context.newPage();
        try {
          await g.goto(oauthUrl, { waitUntil: "domcontentloaded", timeout: 15_000 });
          await settle(g, 1_500);
          const s = await shot(g, "google");
          if (s) result.shots.push(s);
        } catch {
          // The screenshot is optional; the verdict above stands.
        } finally {
          await g.close().catch(() => {});
        }
      }
    }
  } catch (e) {
    result.error = result.error ?? `Google check stopped: ${(e as Error).message.split("\n")[0].slice(0, 140)}`;
  } finally {
    await page.close().catch(() => {});
  }
  return result;
}

/** Helper for probes: saves a viewport screenshot next to the investigation's main one. */
export function probeShooter(dir: string, base: string) {
  return async (page: Page, name: string) => {
    const file = `${base}-${name}.jpg`;
    try {
      await page.screenshot({ path: path.join(dir, file), type: "jpeg", quality: 75 });
      return name;
    } catch {
      return null;
    }
  };
}
