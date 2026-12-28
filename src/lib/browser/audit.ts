/**
 * Sandboxed, non-destructive browser audit with Playwright.
 *
 * Isolation & safety:
 * - Every request the page makes is intercepted and re-issued through
 *   `safeFetch`, so Chromium never opens a socket itself: private IPs, cloud
 *   metadata endpoints, DNS rebinding and unsafe redirects are blocked for
 *   subresources too.
 * - Only GET/HEAD requests are allowed. Forms cannot be submitted, beacons
 *   cannot post data, and nothing can be purchased, sent or modified. The one
 *   exception is `isSetupRead`: public login settings some wallet kits read
 *   with an empty POST, without which their sign-in dialog cannot open.
 * - WebSockets, service workers, downloads, permissions and popups are blocked.
 * - Per-page request and byte budgets bound resource usage; the whole audit
 *   is cancelled via AbortSignal.
 * - Controls whose label suggests a side effect (buy, pay, connect wallet,
 *   delete, send, sign, submit...) are never clicked.
 */
import fs from "node:fs";
import path from "node:path";

import { detectLogins, isSetupRead, loginsFromLabels, probeGoogle, probeShooter, probeWallet, type GoogleProbe, type LoginMethods, type WalletProbe } from "@/lib/browser/probes";
import { registrableDomain } from "@/lib/recon/extract";
import { safeFetch } from "@/lib/security/safe-fetch";
import { UnsafeUrlError } from "@/lib/security/url-guard";

export interface ConsoleIssue {
  type: "error" | "pageerror";
  text: string;
  page: string;
}

export interface FailedRequest {
  url: string;
  reason: string;
  resourceType: string;
  page: string;
}

export interface ControlTest {
  label: string;
  kind: "button" | "link";
  outcome: "dom-changed" | "navigated" | "popup-blocked" | "no-observable-effect" | "js-error" | "skipped-destructive" | "not-clickable";
  detail?: string;
  /** Element position in page (document) pixels at the audit viewport, for replaying the test over the screenshot. */
  box?: { x: number; y: number; w: number; h: number };
}

export interface PageVisit {
  url: string;
  status: number | null;
  title: string | null;
  loadMs: number | null;
  consoleErrors: number;
  failedRequests: number;
  error?: string;
  /** Broken images on this page. */
  brokenImages?: number;
  /** Visible words on the page (rough content size). */
  words?: number;
  /** Problems that make the page look broken or unfinished, e.g. placeholder text or a soft 404. */
  issues?: string[];
  /** Screenshot index for /screenshot?page=N (0 = homepage). */
  shot?: number;
  /** Safe control clicks performed on this page (homepage controls are in BrowserAudit.controls). */
  controls?: ControlTest[];
  /** True when the page loaded and showed no problems. */
  ok?: boolean;
  /** Bot protection or access control kept the crawler out; the page is not judged. */
  blocked?: boolean;
  /** Observations that are not problems, e.g. identical content to another page. */
  notes?: string[];
  /** Visible links on the first screen, for the navigation replay. */
  linkBoxes?: LinkBox[];
}

export interface BrowserAudit {
  engine: "playwright";
  finalUrl: string;
  status: number | null;
  redirectChain: string[];
  headers: Record<string, string>;
  html: string;
  timing: { ttfbMs: number | null; domContentLoadedMs: number | null; loadMs: number | null };
  transfer: { requests: number; bytes: number; blocked: number };
  consoleIssues: ConsoleIssue[];
  failedRequests: FailedRequest[];
  httpErrors: { url: string; status: number; resourceType: string }[];
  brokenImages: string[];
  blockedNonGet: string[];
  mobile: { horizontalOverflow: boolean; viewportMeta: boolean } | null;
  a11y: {
    htmlLang: boolean;
    imagesMissingAlt: number;
    images: number;
    unnamedButtons: number;
    unlabelledInputs: number;
    h1Count: number;
    genericLinkText: number;
  } | null;
  controls: ControlTest[];
  pages: PageVisit[];
  /** Internal pages found but not visited because a crawl limit was reached. */
  pagesNotVisited: number;
  /** Unique external links seen across all visited pages. */
  externalLinks: string[];
  /** Sign-in methods offered anywhere on the site. */
  logins: LoginMethods;
  /** Result of clicking "Connect wallet" with the test wallet, when the site offers it. */
  wallet: WalletProbe | null;
  /** Result of following "Sign in with Google", when the site offers it. */
  google: GoogleProbe | null;
  screenshotPath: string | null;
  limitations: string[];
}

const DESTRUCTIVE =
  /\b(buy|purchase|pay|checkout|order|subscribe|donate|delete|remove|send|transfer|sign|connect|wallet|mint|swap|claim|approve|stake|withdraw|deposit|submit|confirm|log ?in|sign ?(in|up)|register|unsubscribe|bridge|launch app|trade)\b/i;

const MAX_REQUESTS_PER_PAGE = 250;
const MAX_BYTES_PER_PAGE = 25 * 1024 * 1024;

const FORWARD_HEADERS = ["accept", "accept-language", "range", "if-none-match", "if-modified-since"];
/** Headers a login kit's settings request needs: which app is asking, and from which site. */
const SETUP_HEADERS = ["accept", "content-type", "origin", "referer", "x-auth-proxy-config-id"];

export class BrowserUnavailableError extends Error {}

/** Desktop viewport used for the audit and its screenshot. */
export const AUDIT_VIEWPORT = { width: 1366, height: 900 } as const;

/**
 * Client-rendered sites often paint after the load event. Wait (bounded) for
 * fonts and for the page to show visible content, then let animations settle.
 */
async function settleForScreenshot(page: import("playwright").Page, maxWaitMs = 6_000, pauseMs = 900) {
  await page
    .waitForFunction(
      () => {
        const b = document.body;
        if (!b) return false;
        const visible = (b.innerText ?? "").trim().length > 20 || document.querySelectorAll("img, svg, canvas, video").length > 0;
        return visible && document.fonts.status === "loaded";
      },
      undefined,
      { timeout: maxWaitMs, polling: 250 },
    )
    .catch(() => {});
  await page.waitForTimeout(pauseMs);
}

/**
 * Console noise caused by the sandbox itself (blocked writes and WebSockets,
 * request budgets) or by network-level resource failures, which are counted
 * separately as broken resources. Not evidence of a JavaScript bug.
 */
export const SANDBOX_NOISE_RE = /ERR_BLOCKED_BY_CLIENT|Failed to fetch|NetworkError|WebSocket|Load failed|net::ERR_FAILED|status of 0|blocked|CORS|access control|Failed to load resource/i;

// Text that templates and unfinished sites leave behind.
const PLACEHOLDER_PHRASES = [
  "lorem ipsum",
  "dolor sit amet",
  "your text here",
  "your content here",
  "sample page",
  "dummy text",
  "insert text",
  "edit this page",
  "this is a placeholder",
];
// Only meaningful when the page is little more than this message.
const THIN_PAGE_PHRASES = ["coming soon", "under construction", "hello world!"];

interface PageContent {
  words: number;
  /** Images, media, form fields and buttons: a page with these is not empty even with little text. */
  widgets: number;
  placeholders: string[];
  soft404: boolean;
  textHash: string;
  links: string[];
  /** Links visible in the first screen, with their position, for replaying navigation over the screenshot. */
  linkBoxes: LinkBox[];
}

/** What the live view needs about a page while the crawl is still running. */
export interface LivePage {
  url: string;
  shot: number;
  ok?: boolean;
  actions: ControlTest[];
  links?: LinkBox[];
}

export interface LinkBox {
  href: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Inspects the rendered page for signs that it is broken, empty or unfinished. */
async function inspectContent(page: import("playwright").Page): Promise<PageContent | null> {
  return page
    .evaluate(([phrases, thinPhrases]) => {
      const text = (document.body?.innerText ?? "").replace(/\s+/g, " ").trim();
      const lower = text.toLowerCase();
      let h = 0;
      for (let i = 0; i < Math.min(lower.length, 6000); i++) h = (Math.imul(31, h) + lower.charCodeAt(i)) | 0;
      return {
        words: text ? text.split(" ").length : 0,
        widgets: document.querySelectorAll("img, video, canvas, svg, iframe, input, select, textarea, button, table").length,
        placeholders: [...phrases, ...(text.split(" ").length < 150 ? thinPhrases : [])].filter((p) => lower.includes(p)),
        soft404: /\b(404|page not found|page (?:does not|doesn't) exist|could not be found|nothing (?:was )?found here)\b/i.test(lower.slice(0, 1500)) && text.length < 4000,
        textHash: String(h),
        links: Array.from(document.links).map((a) => a.href),
        linkBoxes: Array.from(document.links)
          .map((a) => {
            const r = a.getBoundingClientRect();
            return { href: a.href, x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height) };
          })
          .filter((b) => b.w > 4 && b.h > 4 && b.y >= 0 && b.y < window.innerHeight && b.x >= 0 && b.x < window.innerWidth)
          .slice(0, 60),
      };
    }, [PLACEHOLDER_PHRASES, THIN_PAGE_PHRASES] as const)
    .catch(() => null);
}

/** Same-site URLs listed in /sitemap.xml (first file only, bounded). */
async function sitemapUrls(origin: string, signal: AbortSignal): Promise<string[]> {
  try {
    const res = await safeFetch(`${origin}/sitemap.xml`, { method: "GET", timeoutMs: 8_000, maxBytes: 512 * 1024, signal });
    if (res.status !== 200) return [];
    const xml = new TextDecoder().decode(res.body);
    return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]).slice(0, 200);
  } catch {
    return [];
  }
}

/** The URL to visit, exactly as linked but without the fragment. */
function normalizePageUrl(href: string): string | null {
  try {
    const u = new URL(href);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = "";
    return u.href;
  } catch {
    return null;
  }
}

/** Dedupe key: "/about" and "/about/" are the same page for crawling purposes. */
function pageKey(url: string): string {
  return url.length > 1 && url.endsWith("/") ? url.slice(0, -1) : url;
}

/** Concurrent tabs used to crawl internal pages. */
const CRAWL_TABS = 3;
const BOT_WALL_RE = /just a moment|checking your browser|verify you are human|attention required|access denied|cf-chl|captcha|ddos protection/i;

const NON_PAGE_RE = /\.(pdf|zip|rar|7z|png|jpe?g|gif|svg|webp|ico|mp4|webm|mp3|wav|xml|json|txt|csv|dmg|exe|apk)$/i;

export async function runBrowserAudit(
  url: string,
  opts: {
    signal: AbortSignal;
    screenshotDir: string;
    screenshotName: string;
    /** Total pages to visit including the homepage. */
    maxPages?: number;
    /** Safe controls to click on the homepage. */
    maxControls?: number;
    /** Safe controls to click on each other page. */
    maxControlsPerPage?: number;
    /** Time budget for visiting internal pages. */
    crawlBudgetMs?: number;
    /** Called as soon as each page's screenshot (and later its tests) is ready, for the live view. */
    onPage?: (page: LivePage) => void;
  },
): Promise<BrowserAudit> {
  if (process.env.WEBAUDIT_BROWSER === "off") throw new BrowserUnavailableError("browser automation is disabled (WEBAUDIT_BROWSER=off)");
  let chromium: typeof import("playwright").chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch {
    throw new BrowserUnavailableError("Playwright is not installed.");
  }

  let browser: import("playwright").Browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: ["--disable-dev-shm-usage", "--disable-extensions", "--disable-background-networking", "--disable-sync", "--no-first-run", "--mute-audio"],
      timeout: 20_000,
    });
  } catch (e) {
    throw new BrowserUnavailableError(`Chromium could not start: ${(e as Error).message.split("\n")[0]}`);
  }
  const onAbort = () => void browser.close().catch(() => {});
  opts.signal.addEventListener("abort", onAbort);

  const limitations: string[] = [];
  const consoleIssues: ConsoleIssue[] = [];
  const failedRequests: FailedRequest[] = [];
  const httpErrors: BrowserAudit["httpErrors"] = [];
  const blockedNonGet: string[] = [];
  const transfer = { requests: 0, bytes: 0, blocked: 0 };
  const perPage = new Map<string, { requests: number; bytes: number }>();
  const tabIds = new Map<object, number>();

  try {
    const context = await browser.newContext({
      serviceWorkers: "block",
      acceptDownloads: false,
      viewport: AUDIT_VIEWPORT,
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Baku/0.1",
      permissions: [],
      ignoreHTTPSErrors: false,
    });
    await context.routeWebSocket(/.*/, (ws) => ws.close({ code: 1008, reason: "Blocked by Baku sandbox" }));

    await context.route("**/*", async (route) => {
      const req = route.request();
      const reqUrl = req.url();
      let frameUrl = url;
      let tab: object | null = null;
      try {
        tab = req.frame().page();
        frameUrl = req.frame().page().url() || url;
      } catch {
        // Requests without a frame (e.g. service workers) share the default budget.
      }
      // Budgets are per tab and URL, so the mobile tab loading the same page gets its own.
      if (tab && !tabIds.has(tab)) tabIds.set(tab, tabIds.size + 1);
      const budgetKey = `${tab ? tabIds.get(tab) : 0}|${frameUrl}`;
      const budget = perPage.get(budgetKey) ?? { requests: 0, bytes: 0 };
      perPage.set(budgetKey, budget);

      if (!/^https?:/i.test(reqUrl)) return route.continue(); // data:, blob: never touch the network
      const method = req.method().toUpperCase();
      const setupRead = isSetupRead(method, reqUrl, req.postData());
      if (method !== "GET" && method !== "HEAD" && !setupRead) {
        blockedNonGet.push(`${method} ${reqUrl}`.slice(0, 300));
        transfer.blocked++;
        return route.abort("blockedbyclient");
      }
      if (budget.requests >= MAX_REQUESTS_PER_PAGE || budget.bytes >= MAX_BYTES_PER_PAGE) {
        transfer.blocked++;
        return route.abort("blockedbyclient");
      }
      budget.requests++;
      transfer.requests++;
      const headers: Record<string, string> = {};
      const incoming = req.headers();
      for (const h of setupRead ? SETUP_HEADERS : FORWARD_HEADERS) if (incoming[h]) headers[h] = incoming[h];
      try {
        const res = await safeFetch(reqUrl, {
          method: method as "GET" | "HEAD" | "POST",
          headers,
          followRedirects: false,
          timeoutMs: 15_000,
          maxBytes: Math.max(0, MAX_BYTES_PER_PAGE - budget.bytes),
          signal: opts.signal,
        });
        budget.bytes += res.body.byteLength;
        transfer.bytes += res.body.byteLength;
        const outHeaders = { ...res.headers };
        delete outHeaders["content-encoding"]; // body is already decoded
        delete outHeaders["content-length"];
        delete outHeaders["transfer-encoding"];
        await route.fulfill({ status: res.status, headers: outHeaders, body: Buffer.from(res.body) });
      } catch (e) {
        transfer.blocked++;
        failedRequests.push({
          url: reqUrl.slice(0, 300),
          reason: e instanceof UnsafeUrlError ? `blocked: ${e.message}` : (e as Error).message.slice(0, 200),
          resourceType: req.resourceType(),
          page: frameUrl,
        });
        await route.abort(e instanceof UnsafeUrlError ? "blockedbyclient" : "failed").catch(() => {});
      }
    });

    const page = await context.newPage();
    page.on("dialog", (d) => void d.dismiss().catch(() => {}));
    page.on("popup", (p) => void p.close().catch(() => {}));
    page.on("console", (m) => {
      if (m.type() === "error" && consoleIssues.length < 200) consoleIssues.push({ type: "error", text: m.text().slice(0, 300), page: page.url() });
    });
    page.on("pageerror", (err) => {
      if (consoleIssues.length < 200) consoleIssues.push({ type: "pageerror", text: err.message.slice(0, 300), page: page.url() });
    });
    page.on("response", (r) => {
      if (r.status() >= 400 && httpErrors.length < 200) httpErrors.push({ url: r.url().slice(0, 300), status: r.status(), resourceType: r.request().resourceType() });
    });

    const started = Date.now();
    const mainResponse = await page.goto(url, { waitUntil: "load", timeout: 30_000 });
    await page.waitForLoadState("networkidle", { timeout: 6_000 }).catch(() => {
      limitations.push("Page kept loading network resources; analysis used the state after the load event.");
    });
    const loadMs = Date.now() - started;

    const redirectChain: string[] = [];
    let r = mainResponse?.request().redirectedFrom() ?? null;
    while (r) {
      redirectChain.unshift(r.url());
      r = r.redirectedFrom();
    }

    const timing = await page
      .evaluate(() => {
        const n = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
        return n
          ? { ttfbMs: Math.round(n.responseStart - n.startTime), domContentLoadedMs: Math.round(n.domContentLoadedEventEnd - n.startTime), loadMs: Math.round(n.loadEventEnd - n.startTime) }
          : null;
      })
      .catch(() => null);

    const brokenImages = await page
      .evaluate(() =>
        Array.from(document.images)
          .filter((i) => i.complete && i.naturalWidth === 0 && i.currentSrc)
          .map((i) => i.currentSrc)
          .slice(0, 50),
      )
      .catch(() => [] as string[]);

    const a11y = await page
      .evaluate(() => {
        const imgs = Array.from(document.images);
        const buttons = Array.from(document.querySelectorAll("button, [role=button]"));
        const inputs = Array.from(document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]), textarea, select"));
        const labelled = (el: Element) =>
          el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.closest("label") || (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.getAttribute("title") || el.getAttribute("placeholder");
        return {
          htmlLang: Boolean(document.documentElement.lang),
          imagesMissingAlt: imgs.filter((i) => !i.hasAttribute("alt")).length,
          images: imgs.length,
          unnamedButtons: buttons.filter((b) => !(b.textContent?.trim() || b.getAttribute("aria-label") || b.getAttribute("title"))).length,
          unlabelledInputs: inputs.filter((i) => !labelled(i)).length,
          h1Count: document.querySelectorAll("h1").length,
          genericLinkText: Array.from(document.links).filter((a) => /^(click here|here|read more|more|link)$/i.test(a.textContent?.trim() ?? "")).length,
        };
      })
      .catch(() => null);

    fs.mkdirSync(opts.screenshotDir, { recursive: true });
    const screenshotPath = path.join(opts.screenshotDir, `${opts.screenshotName}.jpg`);
    await settleForScreenshot(page);
    await page.screenshot({ path: screenshotPath, type: "jpeg", quality: 82 }).catch(() => {
      limitations.push("Screenshot could not be captured.");
    });
    opts.onPage?.({ url: page.url(), shot: 0, actions: [] });

    const html = await page.content();
    const headers = mainResponse ? await mainResponse.allHeaders() : {};
    const finalUrl = page.url();

    // Non-destructive control tests on the homepage.
    // Buttons already tested (e.g. a language switcher in the shared header) are not re-tested on every page.
    const testedControls = new Set<string>();
    const controls = await testControls(page, opts.maxControls ?? 8, url, testedControls).catch((e) => {
      limitations.push(`Control testing stopped early: ${(e as Error).message.slice(0, 120)}`);
      return [] as ControlTest[];
    });
    opts.onPage?.({ url: page.url(), shot: 0, actions: controls });

    // Mobile layout check.
    const mobilePage = await context.newPage();
    await mobilePage.setViewportSize({ width: 390, height: 844 });
    let mobile: BrowserAudit["mobile"] = null;
    try {
      await mobilePage.goto(finalUrl, { waitUntil: "load", timeout: 25_000 });
      mobile = await mobilePage.evaluate(() => ({
        horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
        viewportMeta: Boolean(document.querySelector('meta[name="viewport"]')),
      }));
      await settleForScreenshot(mobilePage);
      await mobilePage
        .screenshot({ path: path.join(opts.screenshotDir, `${opts.screenshotName}-mobile.jpg`), type: "jpeg", quality: 80 })
        .catch(() => {});
    } catch {
      limitations.push("Mobile viewport check could not load the page.");
    } finally {
      await mobilePage.close().catch(() => {});
    }

    // Crawl internal pages (links from every visited page plus the sitemap), bounded by page count and time.
    const baseDomain = registrableDomain(finalUrl);
    const sameSite = (href: string) => {
      const n = normalizePageUrl(href);
      if (!n) return null;
      try {
        return registrableDomain(new URL(n).hostname) === baseDomain && !NON_PAGE_RE.test(new URL(n).pathname) ? n : null;
      } catch {
        return null;
      }
    };
    const homeNorm = normalizePageUrl(finalUrl) ?? finalUrl;
    const external = new Set<string>();
    const noteLinks = (hrefs: string[]) => {
      for (const h of hrefs) {
        const n = sameSite(h);
        if (n) {
          if (!seen.has(pageKey(n))) {
            seen.add(pageKey(n));
            queue.push(n);
          }
        } else if (/^https?:/i.test(h) && external.size < 120) external.add(h.split("#")[0]);
      }
    };
    const seen = new Set<string>([pageKey(homeNorm)]);
    const queue: string[] = [];
    // Read the homepage in a fresh tab: the first tab spent its request budget on the initial load and control tests.
    const homeTab = await context.newPage();
    await homeTab.goto(finalUrl, { waitUntil: "load", timeout: 20_000 }).catch(() => {});
    await homeTab.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
    await settleForScreenshot(homeTab, 4_000, 400);
    const homeContent = await inspectContent(homeTab);
    const loginHints: { url: string; logins: LoginMethods }[] = [{ url: finalUrl, logins: await detectLogins(homeTab) }];
    await homeTab.close().catch(() => {});
    noteLinks(homeContent?.links ?? []);
    noteLinks(await sitemapUrls(new URL(finalUrl).origin, opts.signal));

    const hashes = new Map<string, string>();
    const homeIssues: string[] = [];
    if (homeContent) {
      hashes.set(homeContent.textHash, homeNorm);
      if (homeContent.placeholders.length) homeIssues.push(`Placeholder text: ${homeContent.placeholders.join(", ")}`);
      if (homeContent.words < 20 && homeContent.widgets < 2) homeIssues.push("Almost no visible content");
    }
    const pages: PageVisit[] = [
      {
        url: finalUrl,
        status: mainResponse?.status() ?? null,
        title: await page.title().catch(() => null),
        loadMs,
        consoleErrors: consoleIssues.length,
        failedRequests: failedRequests.length,
        brokenImages: brokenImages.length,
        words: homeContent?.words,
        issues: homeIssues,
        shot: 0,
        linkBoxes: homeContent?.linkBoxes,
        ok: (mainResponse?.status() ?? 500) < 400 && homeIssues.length === 0,
      },
    ];

    const maxPages = opts.maxPages ?? 40;
    const deadline = Date.now() + (opts.crawlBudgetMs ?? 170_000);
    let nextShot = 1;
    let inFlight = 0;

    type Tab = { page: import("playwright").Page; errors: number };
    const openTab = async (): Promise<Tab> => {
      const tabPage = await context.newPage();
      const tab: Tab = { page: tabPage, errors: 0 };
      tabPage.on("dialog", (d) => void d.dismiss().catch(() => {}));
      tabPage.on("popup", (p) => void p.close().catch(() => {}));
      // console.error logs are kept for the report but do not fail a page;
      // only uncaught exceptions (pageerror) do.
      tabPage.on("console", (m) => {
        if (m.type() !== "error") return;
        if (consoleIssues.length < 200) consoleIssues.push({ type: "error", text: m.text().slice(0, 300), page: tabPage.url() });
      });
      tabPage.on("pageerror", (err) => {
        if (!SANDBOX_NOISE_RE.test(err.message)) tab.errors++;
        if (consoleIssues.length < 200) consoleIssues.push({ type: "pageerror", text: err.message.slice(0, 300), page: tabPage.url() });
      });
      return tab;
    };

    const visit = async (tab: Tab, link: string) => {
      const t = tab.page;
      tab.errors = 0;
      const t0 = Date.now();
      const shot = nextShot++;
      let res: import("playwright").Response | null = null;
      const open = () => t.goto(link, { waitUntil: "domcontentloaded", timeout: 20_000 });
      try {
        try {
          res = await open();
        } catch (e) {
          // One retry for transient network failures (resets, timeouts) before calling the page broken.
          if (!/ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED|ERR_TIMED_OUT|ERR_NETWORK_CHANGED|Timeout/i.test((e as Error).message)) throw e;
          await new Promise((r) => setTimeout(r, 1_500));
          res = await open();
        }
      } catch (e) {
        const msg = (e as Error).message.split("\n")[0];
        // Client-side redirects abort the original navigation; the page itself still loaded.
        const redirected = /interrupted by another navigation|ERR_ABORTED/i.test(msg) && t.url() !== "about:blank";
        if (!redirected) {
          pages.push({ url: link, status: null, title: null, loadMs: null, consoleErrors: 0, failedRequests: 0, error: msg.slice(0, 160), issues: ["Did not load"], ok: false });
          return;
        }
      }
      await t.waitForLoadState("load", { timeout: 10_000 }).catch(() => {});
      await t.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
      await settleForScreenshot(t, 4_000, 400);
      const status = res?.status() ?? null;
      const pageLoadMs = Date.now() - t0;
      const title = await t.title().catch(() => null);
      const content = await inspectContent(t);
      noteLinks(content?.links ?? []);
      loginHints.push({ url: link, logins: await detectLogins(t) });
      await t.screenshot({ path: path.join(opts.screenshotDir, `${opts.screenshotName}-p${shot}.jpg`), type: "jpeg", quality: 72 }).catch(() => {});

      // Bot protection (e.g. a Cloudflare challenge) is not evidence that the page is broken.
      // A login prompt (401) is access control, not a broken page.
      const loginRequired = status === 401;
      const blocked =
        loginRequired ||
        (status !== null &&
          [403, 429, 503].includes(status) &&
          (BOT_WALL_RE.test(title ?? "") || BOT_WALL_RE.test((await t.content().catch(() => "")).slice(0, 20_000))));
      if (blocked) {
        const note = loginRequired ? "Requires login, not judged" : "Blocked by bot protection, not judged";
        pages.push({ url: link, status, title, loadMs: pageLoadMs, consoleErrors: 0, failedRequests: 0, shot, blocked: true, issues: [], notes: [note] });
        return;
      }

      const pageBrokenImages = await t
        .evaluate(() => Array.from(document.images).filter((i) => i.complete && i.naturalWidth === 0 && i.currentSrc).length)
        .catch(() => 0);
      const issues: string[] = [];
      const notes: string[] = [];
      // No response means the page redirected itself while loading; what we see may be a transition screen.
      const clientRedirect = res === null;
      if (clientRedirect) notes.push("Redirected while loading");
      if (status !== null && status >= 400) issues.push(`HTTP ${status}`);
      if (content) {
        if (content.soft404 && (status === null || status < 400)) issues.push('Shows a "not found" page');
        if (content.placeholders.length) issues.push(`Placeholder text: ${content.placeholders.join(", ")}`);
        if (content.words < 20 && content.widgets < 2 && !content.soft404 && !clientRedirect) issues.push("Almost no visible content");
        const dup = hashes.get(content.textHash);
        if (dup && content.words >= 30) notes.push(`Same content as ${new URL(dup).pathname || "/"}`);
        else hashes.set(content.textHash, link);
      }
      const jsErrors = tab.errors;
      if (jsErrors > 0) issues.push(`${jsErrors} uncaught JavaScript error(s)`);
      if (pageBrokenImages > 0) issues.push(`${pageBrokenImages} broken image(s)`);

      const pageControls = await testControls(t, opts.maxControlsPerPage ?? 4, t.url(), testedControls).catch(() => [] as ControlTest[]);
      const controlErrors = pageControls.filter((c) => c.outcome === "js-error").length;
      if (controlErrors) issues.push(`${controlErrors} button(s) raised errors`);

      const visited: PageVisit = {
        url: link,
        status,
        title,
        loadMs: pageLoadMs,
        consoleErrors: jsErrors,
        failedRequests: failedRequests.filter((f) => f.page === link).length,
        brokenImages: pageBrokenImages,
        words: content?.words,
        issues,
        notes,
        shot,
        controls: pageControls,
        linkBoxes: content?.linkBoxes,
        ok: (status === null || status < 400) && issues.length === 0,
      };
      pages.push(visited);
      opts.onPage?.({ url: link, shot, ok: visited.ok, actions: pageControls, links: content?.linkBoxes });
    };

    const worker = async () => {
      const tab = await openTab();
      try {
        while (Date.now() < deadline && pages.length + inFlight < maxPages) {
          opts.signal.throwIfAborted();
          const link = queue.shift();
          if (!link) {
            if (inFlight === 0) break;
            await new Promise((r) => setTimeout(r, 300));
            continue;
          }
          inFlight++;
          try {
            await visit(tab, link);
          } finally {
            inFlight--;
          }
        }
      } finally {
        await tab.page.close().catch(() => {});
      }
    };
    await Promise.all(Array.from({ length: CRAWL_TABS }, worker));
    pages.sort((a, b) => (a.shot ?? 999) - (b.shot ?? 999));
    const pagesNotVisited = queue.length;
    if (pagesNotVisited > 0) {
      limitations.push(
        `${pagesNotVisited} more internal page(s) were found but not visited because the ${pages.length >= maxPages ? `${maxPages}-page` : "time"} limit was reached.`,
      );
    }

    // Sign-in checks on the most relevant page (homepage first).
    // Labels of buttons tested in the audit tabs count too (a fresh tab can be served a different page).
    loginHints.push({ url: finalUrl, logins: loginsFromLabels(controls.map((c) => c.label)) });
    for (const p of pages) if (p.controls?.length) loginHints.push({ url: p.url, logins: loginsFromLabels(p.controls.map((c) => c.label)) });
    const logins: LoginMethods = {
      wallet: loginHints.some((h) => h.logins.wallet),
      google: loginHints.some((h) => h.logins.google),
      emailPassword: loginHints.some((h) => h.logins.emailPassword),
      others: [...new Set(loginHints.flatMap((h) => h.logins.others))],
    };
    const shooter = probeShooter(opts.screenshotDir, opts.screenshotName);
    let wallet: WalletProbe | null = null;
    let google: GoogleProbe | null = null;
    const walletPage = loginHints.find((h) => h.logins.wallet)?.url;
    if (walletPage && !opts.signal.aborted) wallet = await probeWallet(context, walletPage, shooter).catch(() => null);
    const googlePage = loginHints.find((h) => h.logins.google)?.url;
    if (googlePage && !opts.signal.aborted) google = await probeGoogle(context, googlePage, shooter).catch(() => null);

    await context.close();
    return {
      engine: "playwright",
      finalUrl,
      status: mainResponse?.status() ?? null,
      redirectChain,
      headers,
      html,
      timing: timing ?? { ttfbMs: null, domContentLoadedMs: null, loadMs },
      transfer,
      consoleIssues,
      failedRequests,
      httpErrors,
      brokenImages,
      blockedNonGet: blockedNonGet.slice(0, 50),
      mobile,
      a11y,
      controls,
      pages,
      pagesNotVisited,
      externalLinks: [...external],
      logins,
      wallet,
      google,
      screenshotPath: fs.existsSync(screenshotPath) ? screenshotPath : null,
      limitations,
    };
  } finally {
    opts.signal.removeEventListener("abort", onAbort);
    await browser.close().catch(() => {});
  }
}

async function testControls(page: import("playwright").Page, max: number, homeUrl: string, tested?: Set<string>): Promise<ControlTest[]> {
  const results: ControlTest[] = [];
  const all = await page.$$("button:visible, [role=button]:visible");
  // Describe every candidate, then test page content before the shared header/navigation,
  // and skip buttons already tested on another page (same label and place).
  const candidates = (
    await Promise.all(
      all.slice(0, 60).map(async (h) => {
        const info = await h
          .evaluate((el) => {
            const r = el.getBoundingClientRect();
            return {
              box: { x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height) },
              chrome: Boolean(el.closest("header, nav, footer, [role=banner], [role=navigation], [role=contentinfo]")) || r.top + window.scrollY < 72,
            };
          })
          .catch(() => null);
        const label = ((await h.innerText().catch(() => "")) || (await h.getAttribute("aria-label").catch(() => "")) || "").replace(/\s+/g, " ").trim().slice(0, 60);
        return info ? { h, label, ...info } : null;
      }),
    )
  )
    .filter((c): c is NonNullable<typeof c> => c !== null)
    .filter((c) => !tested?.has(`${c.label}|${Math.round(c.box.x / 24)}|${Math.round(c.box.y / 24)}`))
    .sort((a, b) => Number(a.chrome) - Number(b.chrome) || a.box.y - b.box.y);

  for (const { h, label, box } of candidates.slice(0, max * 2)) {
    if (results.filter((r) => r.outcome !== "skipped-destructive").length >= max) break;
    tested?.add(`${label}|${Math.round(box.x / 24)}|${Math.round(box.y / 24)}`);
    const inForm = await h.evaluate((el) => Boolean(el.closest("form")) && ((el as HTMLButtonElement).type ?? "submit") === "submit").catch(() => false);
    if (!label || DESTRUCTIVE.test(label) || inForm) {
      results.push({ label: label || "(unnamed)", kind: "button", outcome: "skipped-destructive", detail: inForm ? "form submit button" : "label suggests a side effect", box });
      continue;
    }
    const errorsBefore = await page.evaluate(() => (window as unknown as { __waErr?: number }).__waErr ?? 0).catch(() => 0);
    await page
      .evaluate(() => {
        const w = window as unknown as { __waMut?: number; __waObs?: MutationObserver; __waErr?: number };
        w.__waMut = 0;
        w.__waObs?.disconnect();
        w.__waObs = new MutationObserver((m) => (w.__waMut = (w.__waMut ?? 0) + m.length));
        w.__waObs.observe(document.body, { subtree: true, childList: true, attributes: true });
        window.addEventListener("error", () => (w.__waErr = (w.__waErr ?? 0) + 1));
      })
      .catch(() => {});
    const urlBefore = page.url();
    try {
      await h.click({ timeout: 3_000, trial: false, noWaitAfter: true });
      await page.waitForTimeout(600);
    } catch {
      results.push({ label, kind: "button", outcome: "not-clickable", box });
      continue;
    }
    if (page.url() !== urlBefore) {
      results.push({ label, kind: "button", outcome: "navigated", detail: page.url().slice(0, 200), box });
      await page.goto(homeUrl, { waitUntil: "load", timeout: 20_000 }).catch(() => {});
      break; // element handles are stale after navigation
    }
    const after = await page
      .evaluate(() => {
        const w = window as unknown as { __waMut?: number; __waErr?: number };
        return { mut: w.__waMut ?? 0, err: w.__waErr ?? 0 };
      })
      .catch(() => ({ mut: 0, err: 0 }));
    results.push({
      label,
      kind: "button",
      outcome: after.err > errorsBefore ? "js-error" : after.mut > 0 ? "dom-changed" : "no-observable-effect",
      box,
    });
    await page.keyboard.press("Escape").catch(() => {});
  }
  return results;
}
