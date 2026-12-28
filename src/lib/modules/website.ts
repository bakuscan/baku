import path from "node:path";

import { BrowserUnavailableError, SANDBOX_NOISE_RE, runBrowserAudit, type BrowserAudit } from "@/lib/browser/audit";
import { extractPage, type PageExtract } from "@/lib/recon/extract";

import { ResultBuilder, bands, clampScore, errorMessage, skipped, type ModuleContext } from "./base";
import { projectProfile } from "./project-profile";
import { fetchHomepage } from "./recon";

const SECURITY_HEADERS: [string, string][] = [
  ["strict-transport-security", "HSTS"],
  ["content-security-policy", "Content-Security-Policy"],
  ["x-content-type-options", "X-Content-Type-Options"],
  ["referrer-policy", "Referrer-Policy"],
  ["permissions-policy", "Permissions-Policy"],
];

export async function websiteModule(ctx: ModuleContext) {
  const site = ctx.shared.website;
  if (!site) return skipped("website", "No official website was identified.");
  const b = new ResultBuilder("website");
  const host = new URL(site).hostname;

  // ------------------------------------------------ browser audit (fallback: static)
  let audit: BrowserAudit | null = null;
  await ctx.log(`Auditing ${host} in an isolated browser`);
  try {
    audit = await runBrowserAudit(site, {
      signal: ctx.signal,
      screenshotDir: path.join(ctx.dataDir, "screenshots"),
      screenshotName: ctx.investigationId,
      maxPages: 40,
      maxControls: 8,
      maxControlsPerPage: 4,
      crawlBudgetMs: 170_000,
      // Stream each page to the live view as soon as it has been captured.
      onPage: (() => {
        const shots = new Set<number>();
        return (p) => {
          shots.add(p.shot);
          ctx.progress?.({ latest: p, count: shots.size });
        };
      })(),
    });
    audit.limitations.forEach((l) => b.addLimitation(l));
  } catch (e) {
    if (e instanceof BrowserUnavailableError) b.addLimitation(`Browser audit unavailable (${e.message}); static HTML analysis was used instead, so JavaScript errors, rendering and interactive controls were not tested.`);
    else b.addLimitation(`Browser audit failed: ${errorMessage(e)}. Static analysis was used instead.`);
  }

  let extract: PageExtract;
  let status: number | null;
  let headers: Record<string, string>;
  if (audit) {
    extract = extractPage(audit.html, audit.finalUrl);
    status = audit.status;
    headers = audit.headers;
    discoverFromRendered(ctx, extract);
  } else {
    const home = ctx.shared.homepage ?? (await fetchHomepage(ctx, site));
    extract = home.extract;
    status = home.status;
    headers = home.headers;
  }
  const finalUrl = audit?.finalUrl ?? ctx.shared.homepage?.finalUrl ?? site;

  const evPage = b.addEvidence({
    key: "audit",
    kind: "page",
    title: `${audit ? "Browser" : "Static"} audit of ${host}`,
    sourceName: host,
    sourceUrl: finalUrl,
    excerpt: extract.title ?? undefined,
    data: audit
      ? { status, timing: audit.timing, transfer: audit.transfer, consoleIssues: audit.consoleIssues.slice(0, 20), failedRequests: audit.failedRequests.slice(0, 20), httpErrors: audit.httpErrors.slice(0, 20), brokenImages: audit.brokenImages, pages: audit.pages, controls: audit.controls, blockedNonGet: audit.blockedNonGet.length }
      : { status },
  });

  // ------------------------------------------------ availability
  const ok = status !== null && status >= 200 && status < 400;
  b.addComponent({ id: "functionality.availability", category: "website", label: "Homepage availability", score: ok ? 100 : 0, weight: 2, confidence: 0.95, evidenceKeys: [evPage], explanation: `HTTP ${status ?? "no response"}` });
  if (!ok) b.addFinding({ category: "website", title: `Homepage returned HTTP ${status ?? "no response"}`, severity: "high", status: "verified", confidence: 0.95, explanation: "The official website did not load successfully during the audit.", evidenceKeys: [evPage] });

  // ------------------------------------------------ runtime health (browser only)
  if (audit) {
    // Errors caused by the sandbox (blocked POSTs, WebSockets, budgets) are not the site's fault.
    const SANDBOX_RE = SANDBOX_NOISE_RE;
    const sandboxCaused = audit.blockedNonGet.length > 0 || audit.transfer.blocked > 0;
    const genuine = [...new Map(audit.consoleIssues.filter((c) => !(sandboxCaused && SANDBOX_RE.test(c.text))).map((c) => [c.text, c])).values()];
    const excludedErrors = audit.consoleIssues.length - genuine.length;
    if (excludedErrors) b.addLimitation(`${excludedErrors} console errors were attributed to the sandbox (blocked writes/WebSockets) or duplicates and not counted.`);
    audit.consoleIssues = genuine;
    const jsErrors = genuine.length;
    b.addComponent({ id: "functionality.js_errors", category: "website", label: "JavaScript errors", score: bands(jsErrors, [[0, 100], [2, 80], [5, 60], [15, 35]], 15), confidence: 0.85, evidenceKeys: [evPage], explanation: `${jsErrors} console/page errors across ${audit.pages.length} page(s)` });
    if (jsErrors > 5) b.addFinding({ category: "website", title: `${jsErrors} JavaScript errors during page loads`, severity: "low", status: "verified", confidence: 0.85, explanation: `Examples: ${audit.consoleIssues.slice(0, 3).map((c) => c.text).join(" | ")}`, evidenceKeys: [evPage] });

    const broken = audit.httpErrors.length + audit.brokenImages.length + audit.failedRequests.filter((f) => !f.reason.startsWith("blocked")).length;
    b.addComponent({ id: "functionality.broken_resources", category: "website", label: "Broken resources", score: bands(broken, [[0, 100], [3, 75], [10, 50]], 25), confidence: 0.8, evidenceKeys: [evPage], explanation: `${audit.httpErrors.length} HTTP errors, ${audit.brokenImages.length} broken images, ${audit.failedRequests.length} failed requests` });

    // Every visited page must load and work.
    // Pages behind bot protection could not be judged and are left out.
    const judged = audit.pages.filter((p) => !p.blocked);
    const blockedCount = audit.pages.length - judged.length;
    if (blockedCount) b.addLimitation(`${blockedCount} page(s) were behind bot protection (e.g. a Cloudflare challenge) and could not be checked.`);
    const total = Math.max(1, judged.length);
    const pagePath = (u: string) => {
      try {
        return new URL(u).pathname || "/";
      } catch {
        return u;
      }
    };
    const brokenPages = judged.filter((p) => p.error || (p.status !== null && p.status >= 400) || p.issues?.some((i) => i.startsWith("Shows a")));
    const unfinishedPages = judged.filter((p) => p.issues?.some((i) => i.startsWith("Placeholder") || i.startsWith("Almost no visible")));
    const duplicatePages = judged.filter((p) => p.notes?.some((i) => i.startsWith("Same content as")));
    // Pages that loaded but misbehaved: broken images, uncaught JavaScript errors, buttons that throw.
    const faultyPages = judged.filter((p) => p.ok === false && !brokenPages.includes(p) && !unfinishedPages.includes(p));
    const evPages = b.addEvidence({
      key: "pages",
      kind: "page",
      title: `${audit.pages.length} page(s) visited${audit.pagesNotVisited ? `, ${audit.pagesNotVisited} more not visited` : ""}`,
      sourceName: host,
      sourceUrl: finalUrl,
      data: audit.pages.map((p) => ({ url: p.url, status: p.status, ok: p.ok, blocked: p.blocked, issues: p.issues ?? [], notes: p.notes ?? [], error: p.error })),
    });
    b.addComponent({
      id: "functionality.internal_pages",
      category: "website",
      label: "Pages that work",
      score: clampScore(100 - (brokenPages.length / total) * 150 - (faultyPages.length / total) * 60),
      weight: 1.5,
      confidence: total > 1 ? 0.85 : 0.5,
      evidenceKeys: [evPages],
      explanation: `${total - brokenPages.length}/${total} pages load; ${faultyPages.length} more have broken images or errors`,
    });
    b.addComponent({
      id: "quality.content",
      category: "website",
      label: "Real content",
      score: clampScore(100 - (unfinishedPages.length / total) * 120 - (duplicatePages.length / total) * 40),
      weight: 1,
      confidence: 0.7,
      evidenceKeys: [evPages],
      explanation: `${unfinishedPages.length} page(s) with placeholder or empty content, ${duplicatePages.length} duplicate page(s)`,
    });
    if (brokenPages.length) {
      b.addFinding({
        category: "website",
        title: `${brokenPages.length} of ${total} pages are broken`,
        severity: brokenPages.length / total >= 0.3 ? "high" : "medium",
        status: "verified",
        confidence: 0.85,
        explanation: brokenPages
          .slice(0, 6)
          .map((p) => `${pagePath(p.url)}: ${p.error ? "did not load" : (p.issues ?? []).join(", ") || `HTTP ${p.status}`}`)
          .join("; "),
        recommendation: "Open these pages yourself. A legitimate project keeps its own website working.",
        evidenceKeys: [evPages],
      });
    }
    if (faultyPages.length) {
      b.addFinding({
        category: "website",
        title: `${faultyPages.length} page(s) have broken images or errors`,
        severity: faultyPages.length / total >= 0.3 ? "medium" : "low",
        status: "verified",
        confidence: 0.8,
        explanation: faultyPages
          .slice(0, 6)
          .map((p) => `${pagePath(p.url)}: ${(p.issues ?? []).join(", ")}`)
          .join("; "),
        evidenceKeys: [evPages],
      });
    }
    if (unfinishedPages.length) {
      const onHome = unfinishedPages.some((p) => p.shot === 0);
      b.addFinding({
        category: "website",
        title: `Placeholder or empty content on ${unfinishedPages.length} page(s)`,
        severity: onHome || unfinishedPages.length >= 2 ? "medium" : "low",
        status: "verified",
        confidence: 0.7,
        explanation: unfinishedPages
          .slice(0, 6)
          .map((p) => `${pagePath(p.url)}: ${(p.issues ?? []).filter((i) => i.startsWith("Placeholder") || i.startsWith("Almost")).join(", ")}`)
          .join("; "),
        recommendation: "Template text and empty pages are common on rushed or copy-paste project sites.",
        evidenceKeys: [evPages],
      });
    }
    if (total >= 3 && !brokenPages.length && !unfinishedPages.length && !faultyPages.length) {
      b.addFinding({
        category: "website",
        title: `All ${total} pages checked load and show real content`,
        severity: "positive",
        status: "verified",
        confidence: 0.8,
        explanation: `No broken pages, "not found" pages or placeholder text were found${audit.pagesNotVisited ? ` (${audit.pagesNotVisited} further pages were not visited)` : ""}.`,
        evidenceKeys: [evPages],
      });
    }

    if (audit.mobile) {
      const mobileScore = audit.mobile.viewportMeta && !audit.mobile.horizontalOverflow ? 100 : audit.mobile.viewportMeta ? 60 : 30;
      b.addComponent({ id: "functionality.mobile", category: "website", label: "Mobile layout", score: mobileScore, confidence: 0.75, evidenceKeys: [evPage], explanation: `${audit.mobile.viewportMeta ? "viewport meta present" : "no viewport meta"}; ${audit.mobile.horizontalOverflow ? "horizontal overflow at 390px" : "no horizontal overflow"}` });
    }

    const allControls = [...audit.controls, ...audit.pages.flatMap((p) => p.controls ?? [])];
    const tested = allControls.filter((c) => c.outcome !== "skipped-destructive");
    if (tested.length) {
      const errors = tested.filter((c) => c.outcome === "js-error").length;
      b.addComponent({ id: "functionality.controls", category: "website", label: "Interactive controls", score: clampScore(100 - (errors / tested.length) * 100), confidence: 0.6, evidenceKeys: [evPage], explanation: `${tested.length} safe controls clicked across ${total} page(s), ${errors} raised errors; ${allControls.length - tested.length} skipped as potentially side-effecting` });
      if (errors >= 2) b.addFinding({ category: "website", title: `${errors} buttons raised JavaScript errors when clicked`, severity: "low", status: "verified", confidence: 0.7, explanation: tested.filter((c) => c.outcome === "js-error").slice(0, 5).map((c) => c.label).join(", "), evidenceKeys: [evPage] });
    }

    const load = audit.timing.loadMs;
    if (load !== null) b.addComponent({ id: "performance.load", category: "website", label: "Load time", score: bands(load, [[2000, 100], [4000, 80], [8000, 55]], 30), weight: 0.5, confidence: 0.6, evidenceKeys: [evPage], explanation: `load event at ${load} ms; ${(audit.transfer.bytes / 1024 / 1024).toFixed(1)} MB over ${audit.transfer.requests} requests` });

    if (audit.a11y) {
      const a = audit.a11y;
      let s = 100;
      if (!a.htmlLang) s -= 15;
      if (a.images) s -= Math.min(25, (a.imagesMissingAlt / a.images) * 40);
      s -= Math.min(20, a.unnamedButtons * 4);
      s -= Math.min(20, a.unlabelledInputs * 5);
      if (a.h1Count !== 1) s -= 10;
      s -= Math.min(10, a.genericLinkText * 2);
      b.addComponent({ id: "quality.accessibility", category: "website", label: "Accessibility basics", score: clampScore(s), weight: 0.5, confidence: 0.55, evidenceKeys: [evPage], explanation: `lang=${a.htmlLang}, ${a.imagesMissingAlt}/${a.images} images without alt, ${a.unnamedButtons} unnamed buttons, ${a.unlabelledInputs} unlabelled inputs, ${a.h1Count} h1` });
    }
  }

  // ------------------------------------------------ what the project is, and whether sign-in works
  const profile = projectProfile(
    extract,
    (audit?.pages ?? []).map((p) => p.title ?? ""),
    (audit?.pages ?? []).map((p) => p.url),
  );
  if (profile.hype.length) {
    b.addFinding({
      category: "website",
      title: `Website uses high-pressure marketing: ${profile.hype.join(", ").toLowerCase()}`,
      severity: "medium",
      status: "verified",
      confidence: 0.75,
      explanation: "Promises of guaranteed or extreme returns are a hallmark of scams and are not used by legitimate projects.",
      evidenceKeys: [evPage],
    });
  }

  const signIn: number[] = [];
  const wallet = audit?.wallet ?? null;
  const google = audit?.google ?? null;
  if (audit?.logins.wallet) {
    const evWallet = b.addEvidence({
      key: "wallet-connect",
      kind: "page",
      title: wallet?.found ? `Wallet connection test on ${new URL(wallet.pageUrl ?? finalUrl).pathname || "/"}` : "Wallet library detected",
      sourceName: host,
      sourceUrl: wallet?.pageUrl ?? finalUrl,
      data: wallet,
    });
    if (wallet?.found) {
      const connected = wallet.accountsRequested || wallet.connectedShown;
      if (connected) {
        signIn.push(100);
        b.addFinding({
          category: "website",
          title: wallet.connectedShown ? "Wallet connection works" : "Wallet connection starts correctly",
          severity: "positive",
          status: "verified",
          confidence: 0.8,
          explanation: `Clicking "${wallet.buttonLabel}" ${wallet.modalOpened ? `opened a wallet picker (${wallet.walletOptions.join(", ") || "options shown"}) and ` : ""}the site requested account access from the test wallet${wallet.connectedShown ? " and then showed the connected address" : ""}.`,
          evidenceKeys: [evWallet],
        });
      } else if (wallet.modalOpened) {
        signIn.push(70);
        b.addFinding({
          category: "website",
          title: "Wallet picker opens, but connecting could not be completed",
          severity: "info",
          status: "verified",
          confidence: 0.6,
          explanation: `The picker offered ${wallet.walletOptions.join(", ") || "wallet options"}, but none connected to a browser wallet in the sandbox (some sites only support mobile wallets or QR codes).`,
          evidenceKeys: [evWallet],
        });
      } else if (wallet.reacted || wallet.blockedLogin?.length) {
        // Not scored: the site answered the click, or our own sandbox held back a login request.
        b.addFinding({
          category: "website",
          title: "Wallet connection could not be tested",
          severity: "info",
          status: "verified",
          confidence: 0.6,
          explanation: `Clicking "${wallet.buttonLabel}" ${wallet.reacted ? "opened the site's sign-in" : "sent a login request"}, but the scan did not reach a wallet connection. ${wallet.blockedLogin?.length ? "The sandbox blocks requests that send data, which this sign-in needs, so this" : "This"} says nothing against the site.`,
          evidenceKeys: [evWallet],
        });
      } else {
        signIn.push(20);
        b.addFinding({
          category: "website",
          title: `"${wallet.buttonLabel}" does nothing`,
          severity: "medium",
          status: "verified",
          confidence: 0.7,
          explanation: "Clicking the connect button opened no wallet picker and never asked a wallet for access. On a project that asks users to connect, a non-working button suggests an unfinished or fake site.",
          evidenceKeys: [evWallet],
        });
      }
      if (wallet.transactionRequested) {
        b.addFinding({
          category: "website",
          title: "Asks for a transaction right after connecting a wallet",
          severity: "high",
          status: "verified",
          confidence: 0.8,
          explanation: "The site asked the wallet to send a transaction immediately after connecting, before the user did anything. Wallet drainers work this way. The test wallet refused.",
          evidenceKeys: [evWallet],
        });
      } else if (wallet.signatureRequested) {
        b.addFinding({
          category: "website",
          title: "Asks to sign a message after connecting",
          severity: "info",
          status: "verified",
          confidence: 0.7,
          explanation: "Usually a sign-in message (Sign-In with Ethereum). Read what you sign: a permit or approval signature can move tokens. The test wallet refused.",
          evidenceKeys: [evWallet],
        });
      }
    }
  }
  if (google?.found) {
    const evGoogle = b.addEvidence({ key: "google-signin", kind: "page", title: "Google sign-in test", sourceName: "accounts.google.com", sourceUrl: google.pageUrl ?? finalUrl, data: { ...google, oauthUrl: undefined } });
    if (google.works === true) {
      signIn.push(100);
      b.addFinding({ category: "website", title: "Google sign-in works", severity: "positive", status: "verified", confidence: 0.85, explanation: "Following the Google button led to Google's sign-in screen for this app.", evidenceKeys: [evGoogle] });
    } else if (google.works === false) {
      signIn.push(10);
      b.addFinding({ category: "website", title: "Google sign-in is broken", severity: "medium", status: "verified", confidence: 0.85, explanation: google.error ?? "Google rejected the sign-in request.", evidenceKeys: [evGoogle] });
    }
  }
  if (signIn.length) {
    b.addComponent({
      id: "functionality.signin",
      category: "website",
      label: "Sign-in works",
      score: clampScore(signIn.reduce((a, v) => a + v, 0) / signIn.length),
      weight: 1,
      confidence: 0.75,
      evidenceKeys: [evPage],
      explanation: `${wallet?.found ? `wallet: ${wallet.accountsRequested || wallet.connectedShown ? "connects" : wallet.modalOpened ? "picker only" : "no response"}` : ""}${wallet?.found && google?.found ? "; " : ""}${google?.found ? `Google: ${google.works === true ? "works" : google.works === false ? "broken" : "unknown"}` : ""}`,
    });
  }

  // ------------------------------------------------ link check
  await ctx.log("Checking links");
  // Internal pages were opened by the crawler; here we check the remaining internal links and every external link seen on any page.
  const visited = new Set((audit?.pages ?? []).map((p) => p.url.replace(/\/$/, "")));
  const links = [
    ...new Set([
      ...extract.internalLinks.filter((l) => !visited.has(l.split("#")[0].replace(/\/$/, ""))).slice(0, 20),
      ...(audit?.externalLinks ?? extract.externalLinks),
    ]),
  ].slice(0, 60);
  const linkResults = await Promise.all(
    links.map(async (url) => {
      try {
        const r = await ctx.http.getText(url, { provider: "website", acceptStatus: () => true, retries: 0, timeoutMs: 10_000, maxBytes: 64 * 1024 });
        return { url, status: r.status };
      } catch (e) {
        return { url, status: 0, error: errorMessage(e) };
      }
    }),
  );
  // 401/403/429 usually indicate bot protection, not a broken link.
  const brokenLinks = linkResults.filter((l) => l.status === 0 || l.status === 404 || l.status === 410 || l.status >= 500);
  if (linkResults.length) {
    const evLinks = b.addEvidence({ key: "links", kind: "derived", title: `Link check (${linkResults.length} links)`, sourceName: "Baku link checker", data: brokenLinks.slice(0, 20) });
    b.addComponent({ id: "functionality.broken_links", category: "website", label: "Working links", score: clampScore(100 - (brokenLinks.length / linkResults.length) * 150), confidence: 0.7, evidenceKeys: [evLinks], explanation: `${brokenLinks.length}/${linkResults.length} checked links broken` });
    if (brokenLinks.length >= 3) b.addFinding({ category: "website", title: `${brokenLinks.length} broken links`, severity: "low", status: "verified", confidence: 0.75, explanation: brokenLinks.slice(0, 5).map((l) => `${l.url} (${l.status || "unreachable"})`).join("; "), evidenceKeys: [evLinks] });
  }

  // ------------------------------------------------ HTTPS & security headers
  const https = finalUrl.startsWith("https://");
  let httpRedirects: boolean | null = null;
  try {
    const r = await ctx.http.getText(`http://${new URL(finalUrl).host}/`, { provider: "website", acceptStatus: () => true, retries: 0, timeoutMs: 8_000, maxBytes: 16 * 1024 });
    httpRedirects = r.url.startsWith("https://");
  } catch {
    httpRedirects = null;
  }
  const present = SECURITY_HEADERS.filter(([h]) => headers[h]).map(([, label]) => label);
  const missing = SECURITY_HEADERS.filter(([h]) => !headers[h]).map(([, label]) => label);
  const frameProtected = Boolean(headers["x-frame-options"]) || /frame-ancestors/i.test(headers["content-security-policy"] ?? "");
  const evHeaders = b.addEvidence({ key: "headers", kind: "page", title: "Response security headers", sourceName: host, sourceUrl: finalUrl, data: { present, missing, frameProtected, https, httpRedirectsToHttps: httpRedirects } });
  b.addComponent({ id: "security.https", category: "website", label: "HTTPS", score: https ? (httpRedirects === false ? 70 : 100) : 0, confidence: 0.9, evidenceKeys: [evHeaders], explanation: https ? (httpRedirects === false ? "HTTPS available but HTTP is not redirected" : "HTTPS enforced") : "Site served without HTTPS" });
  b.addComponent({ id: "security.headers", category: "website", label: "Security headers", score: clampScore(((present.length + (frameProtected ? 1 : 0)) / (SECURITY_HEADERS.length + 1)) * 100), weight: 0.75, confidence: 0.85, evidenceKeys: [evHeaders], explanation: missing.length ? `Missing: ${missing.join(", ")}${frameProtected ? "" : ", clickjacking protection"}` : "All recommended headers present" });
  if (!https) b.addFinding({ category: "website", title: "Website is not served over HTTPS", severity: "high", status: "verified", confidence: 0.95, explanation: "Visitors' traffic can be intercepted or modified. Legitimate crypto projects virtually always enforce HTTPS.", evidenceKeys: [evHeaders] });

  // ------------------------------------------------ SEO basics & content
  let seo = 0;
  if (extract.title) seo += 25;
  if (extract.description) seo += 25;
  if (extract.h1.length >= 1) seo += 15;
  if (extract.canonical) seo += 10;
  if (extract.ogTitle || extract.ogImage) seo += 15;
  if (!/noindex/i.test(extract.metaRobots ?? "")) seo += 10;
  b.addComponent({ id: "quality.seo", category: "website", label: "SEO basics", score: seo, weight: 0.5, confidence: 0.8, evidenceKeys: [evPage], explanation: `title=${Boolean(extract.title)}, description=${Boolean(extract.description)}, h1=${extract.h1.length}, canonical=${Boolean(extract.canonical)}, open graph=${Boolean(extract.ogTitle || extract.ogImage)}` });

  if (audit?.blockedNonGet.length) b.addLimitation(`${audit.blockedNonGet.length} non-GET requests (forms, analytics beacons) were blocked to keep the scan non-destructive.`);

  return b.build(audit ? "completed" : "partial", `${host}: HTTP ${status ?? "—"}, ${present.length}/${SECURITY_HEADERS.length} security headers, ${brokenLinks.length} broken links${audit ? `, ${audit.consoleIssues.length} JS errors` : ""}.`, {
    engine: audit ? "playwright" : "static",
    finalUrl,
    status,
    title: extract.title,
    description: extract.description,
    redirectChain: audit?.redirectChain ?? ctx.shared.homepage?.redirectChain.map((r) => r.url) ?? [],
    timing: audit?.timing ?? null,
    transfer: audit?.transfer ?? null,
    consoleIssues: audit?.consoleIssues.slice(0, 30) ?? [],
    failedRequests: audit?.failedRequests.slice(0, 30) ?? [],
    httpErrors: audit?.httpErrors.slice(0, 30) ?? [],
    brokenImages: audit?.brokenImages ?? [],
    brokenLinks,
    linksChecked: linkResults.length,
    pages: audit?.pages ?? [],
    pagesNotVisited: audit?.pagesNotVisited ?? 0,
    controls: audit?.controls ?? [],
    mobile: audit?.mobile ?? null,
    a11y: audit?.a11y ?? null,
    securityHeaders: { present, missing, frameProtected },
    https,
    httpRedirectsToHttps: httpRedirects,
    hasScreenshot: Boolean(audit?.screenshotPath),
    project: profile,
    logins: audit?.logins ?? null,
    wallet,
    google: google ? { ...google, oauthUrl: undefined } : null,
    seo: { title: extract.title, description: extract.description, h1: extract.h1, canonical: extract.canonical },
    forms: extract.forms,
  });
}

/** Links that only appear after JavaScript renders are added to the graph. */
function discoverFromRendered(ctx: ModuleContext, ex: PageExtract) {
  const site = ctx.graph.byType("website")[0];
  if (!site) return;
  const conf = Math.min(0.8, site.confidence);
  for (const h of ex.socials.x.slice(0, 3)) {
    const n = ctx.graph.upsert({ key: h, type: "x", label: `@${h}`, url: `https://x.com/${h}`, confidence: conf });
    ctx.graph.link({ from: site.id, to: n, relation: "links to X account", source: "official website (rendered)", confidence: conf });
  }
  for (const g of ex.socials.github.slice(0, 4)) {
    const key = g.repo ? `${g.owner}/${g.repo}` : g.owner;
    const n = ctx.graph.upsert({ key, type: g.repo ? "github_repo" : "github_owner", label: key, url: `https://github.com/${key}`, confidence: conf });
    ctx.graph.link({ from: site.id, to: n, relation: "links to GitHub", source: "official website (rendered)", confidence: conf });
  }
  for (const t of ex.socials.telegram.slice(0, 3)) {
    const n = ctx.graph.upsert({ key: t, type: "telegram", label: `t.me/${t}`, url: `https://t.me/${t}`, confidence: conf });
    ctx.graph.link({ from: site.id, to: n, relation: "links to Telegram", source: "official website (rendered)", confidence: conf });
  }
  for (const d of ex.socials.discord.slice(0, 2)) {
    const n = ctx.graph.upsert({ key: d, type: "discord", label: `discord.gg/${d}`, url: `https://discord.gg/${d}`, confidence: conf });
    ctx.graph.link({ from: site.id, to: n, relation: "links to Discord", source: "official website (rendered)", confidence: conf });
  }
  // Keep the rendered extract for claim verification.
  if (ctx.shared.homepage && ex.textLength > ctx.shared.homepage.extract.textLength) {
    ctx.shared.homepage = { ...ctx.shared.homepage, extract: ex };
  }
}
