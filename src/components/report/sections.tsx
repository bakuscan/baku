import type { ReactNode } from "react";
import { CheckCircle2, CircleSlash, ExternalLink, XCircle } from "lucide-react";

import { ChainIcon } from "@/components/common/chain-icon";
import { Pill } from "@/components/common/status";
import type { ModuleId } from "@/lib/investigation/plan";
import { MODULE_LABELS } from "@/lib/investigation/plan";
import type { InvestigationResult, ModuleResult } from "@/lib/investigation/types";
import { fmtUsd } from "@/lib/modules/base";
import { cn } from "@/lib/utils";

import { CommitsChart, PriceChart } from "./charts";

// ---------------------------------------------------------------- primitives

export function Section({ id, title, children, aside }: { id: string; title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 rounded-3xl border border-border bg-card p-5 break-inside-avoid-page sm:p-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

const MODULE_STATUS_TONE = { completed: "success", partial: "warning", skipped: "unavailable", failed: "critical" } as const;

export function ModuleStatus({ m }: { m: ModuleResult | undefined }) {
  if (!m) return <Pill tone="unavailable">not run</Pill>;
  return <Pill tone={MODULE_STATUS_TONE[m.status]}>{m.status}</Pill>;
}

function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-lg bg-muted/50 px-3 py-2.5">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold tabular break-words">{value}</dd>
      {sub && <dd className="text-[11px] text-muted-foreground">{sub}</dd>}
    </div>
  );
}

function Limitations({ m }: { m?: ModuleResult }) {
  if (!m?.limitations.length) return null;
  return (
    <ul className="mt-4 space-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
      {m.limitations.map((l) => (
        <li key={l}>• {l}</li>
      ))}
    </ul>
  );
}

function NotAssessed({ m, what }: { m?: ModuleResult; what: string }) {
  return (
    <div className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
      <p>{m?.summary ?? `Not assessed: ${what.toLowerCase()}.`}</p>
      <p className="mt-1 text-xs">Missing data is excluded from scoring; it lowers coverage, not the score.</p>
      <Limitations m={m} />
    </div>
  );
}

const yesNo = (v: boolean | null | undefined, invert = false) =>
  v === null || v === undefined ? (
    <span className="text-unavailable">unknown</span>
  ) : (v !== invert) ? (
    <span className="text-success">yes</span>
  ) : (
    <span className="text-critical">no</span>
  );

const shortAddr = (a: string) => (a.length > 16 ? `${a.slice(0, 8)}…${a.slice(-6)}` : a);
const date = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-US", { dateStyle: "medium" }) : "—");

// ---------------------------------------------------------------- website

function pathOf(url: string) {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}` || "/";
  } catch {
    return url;
  }
}

/** Every crawled page with its screenshot and whether it works; problem pages first. */
function PageGallery({
  pages,
  notVisited,
  homeControls,
  shotUrl,
}: {
  pages: WebsiteData["pages"];
  notVisited: number;
  homeControls: number;
  shotUrl?: (page: number) => string;
}) {
  // Older reports have no per-page verdict; fall back to the HTTP status.
  const works = (p: WebsiteData["pages"][number]) => p.ok ?? (!p.error && p.status !== null && p.status < 400);
  const state = (p: WebsiteData["pages"][number]) => (p.blocked ? 2 : works(p) ? 1 : 0);
  const judged = pages.filter((p) => !p.blocked);
  const bad = judged.filter((p) => !works(p));
  const blocked = pages.length - judged.length;
  // Problems first, then working pages, then pages that could not be checked.
  const sorted = [...pages].sort((a, b) => state(a) - state(b));
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium">Pages checked ({pages.length})</h3>
        <p className={cn("text-xs", bad.length ? "text-critical" : "text-success")}>
          {bad.length ? `${bad.length} of ${judged.length} pages have problems` : `All ${judged.length} checked pages work`}
          {blocked > 0 && <span className="text-muted-foreground"> · {blocked} blocked by bot protection</span>}
          {notVisited > 0 && <span className="text-muted-foreground"> · {notVisited} more not visited (limit reached)</span>}
        </p>
      </div>
      {/* Problems are always shown; working pages beyond the first few are collapsed. */}
      <PageCards pages={sorted.slice(0, Math.max(9, bad.length))} works={works} state={state} homeControls={homeControls} shotUrl={shotUrl} />
      {sorted.length > Math.max(9, bad.length) && (
        <details className="group mt-3">
          <summary className="cursor-pointer list-none text-center text-sm text-primary hover:underline">
            <span className="group-open:hidden">Show all {sorted.length} pages</span>
            <span className="hidden group-open:inline">Show fewer</span>
          </summary>
          <div className="mt-3">
            <PageCards pages={sorted.slice(Math.max(9, bad.length))} works={works} state={state} homeControls={homeControls} shotUrl={shotUrl} />
          </div>
        </details>
      )}
    </div>
  );
}

type GalleryPage = WebsiteData["pages"][number];

function PageCards({
  pages: list,
  works,
  state,
  homeControls,
  shotUrl,
}: {
  pages: GalleryPage[];
  works: (p: GalleryPage) => boolean;
  state: (p: GalleryPage) => number;
  homeControls: number;
  shotUrl?: (page: number) => string;
}) {
  return (
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((p) => {
          const ok = works(p);
          const st = state(p);
          const clicks = p.shot === 0 ? homeControls : (p.controls?.length ?? 0);
          return (
            <li key={p.url} className={cn("overflow-hidden rounded-xl border bg-background/40", st === 0 ? "border-critical/50" : "border-border", st === 2 && "opacity-70")}>
              <div className="relative aspect-[1366/900] bg-muted/40">
                {shotUrl && p.shot !== undefined ? (
                  // eslint-disable-next-line @next/next/no-img-element -- authenticated API image
                  <img src={shotUrl(p.shot)} alt={`Screenshot of ${p.url}`} loading="lazy" className="size-full object-cover object-top" />
                ) : (
                  <div className="flex size-full items-center justify-center text-xs text-muted-foreground">{p.error ? "Did not load" : "No screenshot"}</div>
                )}
                <span
                  className={cn(
                    "absolute top-2 left-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-white shadow",
                    st === 2 ? "bg-slate-500" : ok ? "bg-emerald-600" : "bg-rose-600",
                  )}
                >
                  {st === 2 ? <CircleSlash className="size-3" /> : ok ? <CheckCircle2 className="size-3" /> : <XCircle className="size-3" />}
                  {st === 2 ? "Not checked" : ok ? "Works" : "Problem"}
                </span>
              </div>
              <div className="space-y-1.5 p-3">
                <a href={p.url} target="_blank" rel="noopener noreferrer nofollow" className="block truncate font-mono text-xs text-primary hover:underline" title={p.url}>
                  {pathOf(p.url)}
                </a>
                {p.title && <div className="truncate text-xs text-muted-foreground">{p.title}</div>}
                <div className="flex flex-wrap gap-x-3 text-[11px] text-muted-foreground tabular">
                  <span>HTTP {p.status ?? "—"}</span>
                  {p.loadMs != null && <span>{(p.loadMs / 1000).toFixed(1)} s</span>}
                  {clicks > 0 && <span>{clicks} buttons tested</span>}
                </div>
                {p.notes && p.notes.length > 0 && (
                  <ul className="flex flex-wrap gap-1 pt-0.5">
                    {p.notes.map((n) => (
                      <li key={n} className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        {n}
                      </li>
                    ))}
                  </ul>
                )}
                {(p.issues?.length || p.error) && (
                  <ul className="flex flex-wrap gap-1 pt-0.5">
                    {(p.issues?.length ? p.issues : [p.error!]).map((issue) => (
                      <li key={issue} className="rounded-md bg-critical/12 px-1.5 py-0.5 text-[11px] text-critical">
                        {issue}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          );
        })}
      </ul>
  );
}

type WebsiteData = {
  engine: string;
  finalUrl: string;
  status: number | null;
  title: string | null;
  redirectChain: string[];
  timing: { ttfbMs: number | null; domContentLoadedMs: number | null; loadMs: number | null } | null;
  transfer: { requests: number; bytes: number; blocked: number } | null;
  consoleIssues: { text: string }[];
  httpErrors: { url: string; status: number }[];
  brokenImages: string[];
  brokenLinks: { url: string; status: number }[];
  linksChecked: number;
  pages: {
    url: string;
    status: number | null;
    title: string | null;
    error?: string;
    loadMs?: number | null;
    issues?: string[];
    shot?: number;
    ok?: boolean;
    blocked?: boolean;
    notes?: string[];
    controls?: { outcome: string }[];
  }[];
  pagesNotVisited?: number;
  controls: { label: string; outcome: string }[];
  mobile: { horizontalOverflow: boolean; viewportMeta: boolean } | null;
  a11y: { htmlLang: boolean; imagesMissingAlt: number; images: number; unnamedButtons: number; unlabelledInputs: number; h1Count: number } | null;
  securityHeaders: { present: string[]; missing: string[]; frameProtected: boolean };
  https: boolean;
  httpRedirectsToHttps: boolean | null;
  hasScreenshot: boolean;
  seo: { title: string | null; description: string | null; h1: string[] };
};

export function WebsiteSection({ m, id, shotUrl }: { m?: ModuleResult; id: string; shotUrl?: (page: number) => string }) {
  const d = m?.data as WebsiteData | null | undefined;
  return (
    <Section id={id} title="Website analysis" aside={<ModuleStatus m={m} />}>
      {!d ? (
        <NotAssessed m={m} what="The website" />
      ) : (
        <div className="space-y-5">
          <div>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9">
              <Stat label="HTTP status" value={d.status ?? "—"} sub={d.engine === "playwright" ? "isolated browser" : "static fetch"} />
              <Stat label="HTTPS" value={yesNo(d.https)} sub={d.httpRedirectsToHttps === false ? "HTTP not redirected" : undefined} />
              <Stat label="Load time" value={d.timing?.loadMs != null ? `${(d.timing.loadMs / 1000).toFixed(1)} s` : "—"} sub={d.transfer ? `${d.transfer.requests} requests` : undefined} />
              <Stat label="JS errors" value={d.engine === "playwright" ? d.consoleIssues.length : "not tested"} />
              <Stat label="Broken links" value={`${d.brokenLinks.length}/${d.linksChecked}`} />
              <Stat label="Broken resources" value={d.engine === "playwright" ? d.httpErrors.length + d.brokenImages.length : "not tested"} />
              <Stat label="Security headers" value={`${d.securityHeaders.present.length}/5`} sub={d.securityHeaders.frameProtected ? "clickjacking protected" : "no frame protection"} />
              <Stat label="Mobile layout" value={d.mobile ? (d.mobile.horizontalOverflow ? <span className="text-warning">overflows</span> : <span className="text-success">fits</span>) : "—"} />
              <Stat label="Accessibility" value={d.a11y ? `${d.a11y.imagesMissingAlt} img w/o alt` : "—"} sub={d.a11y ? `${d.a11y.unlabelledInputs} unlabelled inputs` : undefined} />
            </dl>
          </div>
          {d.securityHeaders.missing.length > 0 && <p className="text-xs text-muted-foreground">Missing headers: {d.securityHeaders.missing.join(", ")}</p>}
          {d.redirectChain.length > 0 && <p className="text-xs text-muted-foreground">Redirects: {[...d.redirectChain, d.finalUrl].join(" → ")}</p>}
          {d.pages.length > 0 && <PageGallery pages={d.pages} notVisited={d.pagesNotVisited ?? 0} homeControls={d.controls.length} shotUrl={shotUrl} />}
          {d.controls.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-medium text-muted-foreground">Interactive controls (non-destructive tests)</h3>
              <ul className="flex flex-wrap gap-1.5 text-[11px]">
                {d.controls.map((c, i) => (
                  <li key={i} className={cn("rounded-md px-2 py-1", c.outcome === "js-error" ? "bg-critical/12 text-critical" : c.outcome === "skipped-destructive" ? "bg-muted text-muted-foreground" : "bg-success/10 text-success")}>
                    {c.label}: {c.outcome.replace(/-/g, " ")}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {d.consoleIssues.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">JavaScript errors ({d.consoleIssues.length})</summary>
              <ul className="mt-2 space-y-1 font-mono text-[11px]">
                {d.consoleIssues.slice(0, 15).map((c, i) => (
                  <li key={i} className="break-all text-critical/90">{c.text}</li>
                ))}
              </ul>
            </details>
          )}
          <Limitations m={m} />
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- X

type XData = {
  handle: string;
  name: string;
  description: string | null;
  createdAt: string | null;
  verified: boolean | null;
  metrics: { followers_count: number; following_count: number; tweet_count: number } | null;
  stats: { postsLast30d?: number; lastPostDays?: number; medianEngagement?: number; engagementRatePct?: number | null };
  replySample: { total: number; newAccounts: number; duplicateTexts: number } | null;
  recentPosts: { id: string; createdAt?: string; text: string; metrics?: { like_count: number; retweet_count: number; reply_count: number } }[];
};

export function XSection({ m, id }: { m?: ModuleResult; id: string }) {
  const d = m?.data as XData | null | undefined;
  return (
    <Section id={id} title="X investigation" aside={<ModuleStatus m={m} />}>
      {!d ? (
        <NotAssessed m={m} what="X" />
      ) : (
        <div className="space-y-4">
          <div>
            <a href={`https://x.com/${d.handle}`} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-primary hover:underline">
              @{d.handle}
            </a>
            <span className="ml-2 text-sm text-muted-foreground">{d.name}</span>
            {d.description && <p className="mt-1 text-sm text-muted-foreground">{d.description}</p>}
          </div>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Followers" value={d.metrics?.followers_count.toLocaleString("en-US") ?? "—"} />
            <Stat label="Account created" value={date(d.createdAt)} />
            <Stat label="Posts (30 days)" value={d.stats.postsLast30d ?? "—"} sub={d.stats.lastPostDays != null ? `last ${Math.round(d.stats.lastPostDays)}d ago` : undefined} />
            <Stat label="Engagement rate" value={d.stats.engagementRatePct != null ? `${d.stats.engagementRatePct.toFixed(3)}%` : "—"} sub="median per post / followers" />
          </dl>
          {d.replySample && <p className="text-xs text-muted-foreground">Reply sample: {d.replySample.total} replies, {d.replySample.newAccounts} from accounts under 30 days old, {d.replySample.duplicateTexts} duplicate texts.</p>}
          <p className="text-xs text-muted-foreground">Indicators describe patterns only. Accounts are never labelled as bots automatically.</p>
          <Limitations m={m} />
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- GitHub

type GhData = {
  owner: { login: string; type: string; createdAt: string; publicRepos: number } | null;
  repo: { fullName: string; url: string; description: string | null; stars: number; forks: number; watchers: number; openIssues: number; closedIssues: number | null; license: string | null; createdAt: string; pushedAt: string; archived: boolean; language: string | null };
  activity: { commits90: number; activeWeeks26: number; activeAuthors90: number; contributors: number; lastPushDays: number };
  weeklyCommits: { week: number; commits: number }[];
  releases: { tag: string; publishedAt: string | null }[];
  hygiene: { license: string | null; readmeChars: number; ci: boolean; hasTests: boolean; workflows: string[] };
  dependencies: { checked: number; vulnerable: { name: string; version: string; ids: string[] }[] } | null;
};

export function GithubSection({ m, id }: { m?: ModuleResult; id: string }) {
  const d = m?.data as GhData | null | undefined;
  return (
    <Section id={id} title="GitHub analysis" aside={<ModuleStatus m={m} />}>
      {!d?.repo ? (
        <NotAssessed m={m} what="GitHub" />
      ) : (
        <div className="space-y-4">
          <div>
            <a href={d.repo.url} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-primary hover:underline">
              {d.repo.fullName}
            </a>
            {d.repo.archived && <Pill tone="warning" className="ml-2">archived</Pill>}
            {d.repo.description && <p className="mt-1 text-sm text-muted-foreground">{d.repo.description}</p>}
          </div>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Commits (90 days)" value={d.activity.commits90} sub={`active ${d.activity.activeWeeks26}/26 weeks`} />
            <Stat label="Active authors" value={d.activity.activeAuthors90} sub={`${d.activity.contributors} all-time`} />
            <Stat label="Last push" value={`${d.activity.lastPushDays}d ago`} />
            <Stat label="Releases" value={d.releases.length} sub={d.releases[0] ? `${d.releases[0].tag}, ${date(d.releases[0].publishedAt)}` : undefined} />
            <Stat label="Stars / forks" value={`${d.repo.stars} / ${d.repo.forks}`} sub="popularity, not quality" />
            <Stat label="Issues" value={`${d.repo.openIssues} open`} sub={d.repo.closedIssues != null ? `${d.repo.closedIssues} closed` : undefined} />
            <Stat label="CI / tests" value={<>{yesNo(d.hygiene.ci)} / {yesNo(d.hygiene.hasTests)}</>} />
            <Stat label="Vulnerable deps" value={d.dependencies ? `${d.dependencies.vulnerable.length}/${d.dependencies.checked}` : "not checked"} />
          </dl>
          {d.weeklyCommits.some((w) => w.commits > 0) && (
            <div>
              <h3 className="mb-1 text-xs font-medium text-muted-foreground">Commits per week (last 26 weeks)</h3>
              <CommitsChart data={d.weeklyCommits} />
            </div>
          )}
          <Limitations m={m} />
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- token, market, liquidity, holders

type TokenData = {
  chainName: string;
  address: string;
  explorerUrl: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  totalSupply: string | null;
  market: {
    priceUsd: number | null; marketCapUsd: number | null; fdvUsd: number | null; liquidityUsd: number; volume24hUsd: number;
    buys24h: number; sells24h: number; pairCount: number; dexes: string[]; oldestPairCreatedAt: string | null; topPairUrl: string | null;
    poolShare: { pair: string; dex: string; liquidityUsd: number; sharePct: number }[]; priceChange24hPct: number | null;
  } | null;
  history: { t: string; close: number }[];
  holders: { source: string; holderCount: number | null; top10Pct: number | null; top20Pct: number | null; top50Pct: number | null; excludedPct: number; rows: { address: string; percent: number; label: string; note?: string; excluded: boolean }[] } | null;
  lpLockedPct: number | null;
  otherChains: string[];
};

export function TokenSection({ m, id }: { m?: ModuleResult; id: string }) {
  const d = m?.data as TokenData | null | undefined;
  return (
    <Section id={id} title="Token & market" aside={<ModuleStatus m={m} />}>
      {!d ? (
        <NotAssessed m={m} what="The token" />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-lg font-semibold">{d.symbol ? `$${d.symbol}` : "Unknown token"}</span>
            <span className="text-sm text-muted-foreground">{d.name}</span>
            <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-primary/12 px-2.5 text-xs font-medium text-primary ring-1 ring-primary/25 ring-inset">
              <ChainIcon chain={d.chainName} className="size-4" />
              {d.chainName}
            </span>
            <a href={d.explorerUrl} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 font-mono text-xs text-primary hover:underline">
              {shortAddr(d.address)} <ExternalLink className="size-3" />
            </a>
          </div>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Price" value={d.market?.priceUsd != null ? fmtUsd(d.market.priceUsd) : "—"} sub={d.market?.priceChange24hPct != null ? `${d.market.priceChange24hPct > 0 ? "+" : ""}${d.market.priceChange24hPct.toFixed(1)}% 24h` : undefined} />
            <Stat label="Market cap" value={fmtUsd(d.market?.marketCapUsd)} sub={`FDV ${fmtUsd(d.market?.fdvUsd)}`} />
            <Stat label="Liquidity" value={fmtUsd(d.market?.liquidityUsd)} sub={d.lpLockedPct != null ? `${d.lpLockedPct.toFixed(0)}% LP locked/burned` : "lock status unknown"} />
            <Stat label="24h volume" value={fmtUsd(d.market?.volume24hUsd)} sub={d.market ? `${d.market.buys24h} buys / ${d.market.sells24h} sells` : undefined} />
            <Stat label="Trading since" value={date(d.market?.oldestPairCreatedAt)} sub={d.market ? `${d.market.pairCount} pairs on ${d.market.dexes.join(", ")}` : undefined} />
            <Stat label="Holders" value={d.holders?.holderCount?.toLocaleString("en-US") ?? "—"} />
            <Stat label="Decimals" value={d.decimals ?? "—"} />
            <Stat label="Other chains" value={d.otherChains.length ? d.otherChains.join(", ") : "none found"} />
          </dl>
          {d.history.length > 2 && (
            <div>
              <h3 className="mb-1 text-xs font-medium text-muted-foreground">Price, last {d.history.length} days (top pool, GeckoTerminal)</h3>
              <PriceChart data={d.history} />
            </div>
          )}
          {d.market && d.market.poolShare.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-medium text-muted-foreground">Liquidity by pool</h3>
              <ul className="space-y-1.5">
                {d.market.poolShare.map((p, i) => (
                  <li key={i} className="flex items-center gap-3 text-xs">
                    <span className="w-40 truncate">
                      {p.pair} · {p.dex}
                    </span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-chart-2" style={{ width: `${Math.max(1, p.sharePct)}%` }} />
                    </div>
                    <span className="w-24 text-right tabular">{fmtUsd(p.liquidityUsd)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Limitations m={m} />
        </div>
      )}
    </Section>
  );
}

export function HoldersSection({ m, id }: { m?: ModuleResult; id: string }) {
  const d = (m?.data as TokenData | null | undefined)?.holders;
  return (
    <Section id={id} title="Holder distribution">
      {!d ? (
        <NotAssessed m={m} what="Holder distribution" />
      ) : (
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Top 10 (ordinary)" value={d.top10Pct != null ? `${d.top10Pct.toFixed(1)}%` : "—"} />
            <Stat label="Top 20" value={d.top20Pct != null ? `${d.top20Pct.toFixed(1)}%` : "not available"} />
            <Stat label="Top 50" value={d.top50Pct != null ? `${d.top50Pct.toFixed(1)}%` : "not available"} />
            <Stat label="Excluded" value={`${d.excludedPct.toFixed(1)}%`} sub="pools, burn, locked, exchanges" />
          </dl>
          {d.rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-left text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="py-2 pr-3 font-medium">#</th>
                    <th className="py-2 pr-3 font-medium">Address</th>
                    <th className="py-2 pr-3 font-medium">Classification</th>
                    <th className="py-2 pr-3 text-right font-medium">Share</th>
                    <th className="py-2 font-medium">Counted</th>
                  </tr>
                </thead>
                <tbody>
                  {d.rows.slice(0, 20).map((r, i) => (
                    <tr key={r.address + i} className="border-b border-border/60">
                      <td className="py-1.5 pr-3 text-muted-foreground tabular">{i + 1}</td>
                      <td className="py-1.5 pr-3 font-mono">{shortAddr(r.address)}</td>
                      <td className="py-1.5 pr-3">
                        {r.label}
                        {r.note ? <span className="text-muted-foreground"> · {r.note}</span> : null}
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular">{r.percent.toFixed(2)}%</td>
                      <td className="py-1.5">{r.excluded ? <span className="text-muted-foreground">excluded</span> : "yes"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-muted-foreground">Source: {d.source}. Labels are automatic; unlabelled large holders may still be treasury, vesting or exchange wallets.</p>
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- security

type SecurityData = {
  family: string;
  verified?: boolean | null;
  contract?: { contractName: string | null; compiler: string | null; proxy: boolean; implementation: string | null; privilegedFunctions: string[] } | null;
  honeypot?: { simulationSuccess: boolean; isHoneypot: boolean | null; buyTax: number | null; sellTax: number | null } | null;
  owner?: string | null;
  renounced?: boolean | null;
  privileges?: { key: string; label: string; present: boolean | null; severity: string }[];
  taxes?: { buy: number | null; sell: number | null };
  mint?: { mintAuthority: string | null; freezeAuthority: string | null; program: string; extensions: string[] } | null;
  admin?: string | null;
  mintable?: boolean;
  flags?: Record<string, boolean | null>;
};

export function SecuritySection({ m, id }: { m?: ModuleResult; id: string }) {
  const d = m?.data as SecurityData | null | undefined;
  return (
    <Section id={id} title="Smart contract security" aside={<ModuleStatus m={m} />}>
      {!d ? (
        <NotAssessed m={m} what="Contract security" />
      ) : (
        <div className="space-y-4">
          <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">Automated checks, not a formal audit. A clean result does not prove a contract is safe.</p>
          {d.family === "evm" && (
            <>
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat label="Source verified" value={yesNo(d.verified)} sub={d.contract?.contractName ?? undefined} />
                <Stat label="Owner" value={d.renounced ? <span className="text-success">renounced</span> : d.owner ? <span className="font-mono">{shortAddr(d.owner)}</span> : "unknown"} />
                <Stat label="Buy / sell tax" value={`${d.taxes?.buy?.toFixed(1) ?? "?"}% / ${d.taxes?.sell?.toFixed(1) ?? "?"}%`} />
                <Stat label="Sell simulation" value={d.honeypot?.simulationSuccess ? (d.honeypot.isHoneypot ? <span className="text-critical">blocked</span> : <span className="text-success">passed</span>) : "not available"} />
              </dl>
              {d.privileges && d.privileges.length > 0 && (
                <ul className="grid gap-1.5 sm:grid-cols-2">
                  {d.privileges.map((p) => (
                    <li key={p.key} className="flex items-center gap-2 text-xs">
                      {p.present === true ? <XCircle className="size-3.5 text-critical" /> : p.present === false ? <CheckCircle2 className="size-3.5 text-success" /> : <CircleSlash className="size-3.5 text-unavailable" />}
                      <span className={cn(p.present === true ? "" : "text-muted-foreground")}>{p.label}</span>
                      <span className="ml-auto text-[10px] text-muted-foreground">{p.present === null ? "unknown" : p.present ? "present" : "absent"}</span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {d.family === "solana" && d.mint && (
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Mint authority" value={d.mint.mintAuthority ? <span className="text-critical">active</span> : <span className="text-success">revoked</span>} />
              <Stat label="Freeze authority" value={d.mint.freezeAuthority ? <span className="text-critical">active</span> : <span className="text-success">revoked</span>} />
              <Stat label="Program" value={d.mint.program} />
              <Stat label="Extensions" value={d.mint.extensions.length ? d.mint.extensions.join(", ") : "none"} />
            </dl>
          )}
          {d.family === "ton" && (
            <dl className="grid grid-cols-2 gap-2">
              <Stat label="Jetton admin" value={d.admin ? <span className="font-mono">{shortAddr(d.admin)}</span> : <span className="text-success">revoked</span>} />
              <Stat label="Mintable" value={yesNo(d.mintable)} />
            </dl>
          )}
          {d.flags && (
            <ul className="flex flex-wrap gap-1.5 text-[11px]">
              {Object.entries(d.flags).map(([k, v]) => (
                <li key={k} className={cn("rounded-md px-2 py-1", v ? "bg-critical/12 text-critical" : "bg-muted text-muted-foreground")}>
                  {k.replace(/_/g, " ")}: {v === null ? "unknown" : v ? "yes" : "no"}
                </li>
              ))}
            </ul>
          )}
          <Limitations m={m} />
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- wallets

type WalletData = {
  creator: string;
  creatorUrl?: string;
  createdAt?: string | null;
  creatorPercent?: number | null;
  owner?: string | null;
  ownerRenounced?: boolean | null;
  fundedBy?: string | null;
  firstSeen?: string | null;
  deployments?: number | null;
  previousTokens?: { address: string; symbol: string; liquidity: string; createdAt: string | null; url?: string }[];
  launch?: { firstTradeBlock: number | null; earlyBuyers: number; earlyBuyerPct: number | null; sameBlockBuyers: number } | null;
  creatorSells?: { toPoolsPct: number; txs: number } | null;
};

export function WalletsSection({ m, id }: { m?: ModuleResult; id: string }) {
  const d = m?.data as WalletData | null | undefined;
  return (
    <Section id={id} title="Developer wallets & launch" aside={<ModuleStatus m={m} />}>
      {!d ? (
        <NotAssessed m={m} what="Developer wallets" />
      ) : (
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Deployer" value={d.creatorUrl ? <a href={d.creatorUrl} target="_blank" rel="noopener noreferrer nofollow" className="font-mono text-primary hover:underline">{shortAddr(d.creator)}</a> : <span className="font-mono">{shortAddr(d.creator)}</span>} sub={d.createdAt ? `deployed ${date(d.createdAt)}` : undefined} />
            <Stat label="Deployer holds" value={d.creatorPercent != null ? `${d.creatorPercent.toFixed(2)}%` : "—"} />
            <Stat label="Contracts deployed" value={d.deployments ?? "—"} sub={d.firstSeen ? `active since ${date(d.firstSeen)}` : undefined} />
            <Stat label="Funded by" value={d.fundedBy ? <span className="font-mono">{shortAddr(d.fundedBy)}</span> : "—"} sub="observation only" />
          </dl>
          {d.launch && (
            <p className="text-sm">
              Launch: {d.launch.earlyBuyers} wallets bought in the first 3 trading blocks
              {d.launch.earlyBuyerPct != null && <> ({d.launch.earlyBuyerPct.toFixed(1)}% of supply)</>}, {d.launch.sameBlockBuyers} in the very first block.
            </p>
          )}
          {d.creatorSells && <p className="text-sm">Deployer → pool transfers: {d.creatorSells.txs} ({d.creatorSells.toPoolsPct.toFixed(1)}% of supply).</p>}
          {d.previousTokens && d.previousTokens.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-medium text-muted-foreground">Other traded tokens from the same deployer</h3>
              <ul className="space-y-1 text-xs">
                {d.previousTokens.map((t) => (
                  <li key={t.address} className="flex gap-3">
                    <span className="w-20 font-medium">${t.symbol}</span>
                    <span className="font-mono text-muted-foreground">{shortAddr(t.address)}</span>
                    <span className="ml-auto tabular">{t.liquidity} liquidity</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Limitations m={m} />
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- community

export function CommunitySection({ m, id }: { m?: ModuleResult; id: string }) {
  const d = m?.data as { telegram: { name: string; title: string | null; kind: string; members: number | null; online: number | null }[]; discord: { code: string; guildName: string | null; members: number | null; online: number | null }[] } | null | undefined;
  return (
    <Section id={id} title="Community" aside={<ModuleStatus m={m} />}>
      {!d || (!d.telegram.length && !d.discord.length) ? (
        <NotAssessed m={m} what="Community channels" />
      ) : (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {d.telegram.map((t) => (
            <Stat key={t.name} label={`Telegram ${t.kind}`} value={t.members?.toLocaleString("en-US") ?? "—"} sub={`${t.title ?? t.name}${t.online != null ? ` · ${t.online.toLocaleString("en-US")} online` : ""}`} />
          ))}
          {d.discord.map((x) => (
            <Stat key={x.code} label="Discord" value={x.members?.toLocaleString("en-US") ?? "—"} sub={`${x.guildName ?? x.code}${x.online != null ? ` · ${x.online.toLocaleString("en-US")} online` : ""}`} />
          ))}
        </dl>
      )}
      <Limitations m={m} />
    </Section>
  );
}

// ---------------------------------------------------------------- claims & correlation

const CLAIM_TONE = { verified: "success", partially_verified: "info", unverified: "warning", contradicted: "critical", insufficient_evidence: "unavailable" } as const;

export function ClaimsSection({ m, id }: { m?: ModuleResult; id: string }) {
  const d = m?.data as { method: string; claims: { type: string; text: string; status: keyof typeof CLAIM_TONE; reasoning: string; sourceUrl?: string }[] } | null | undefined;
  return (
    <Section id={id} title="Project claim verification" aside={<ModuleStatus m={m} />}>
      {!d ? (
        <NotAssessed m={m} what="Claims" />
      ) : d.claims.length === 0 ? (
        <p className="text-sm text-muted-foreground">No verifiable claims were found on the homepage.</p>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Extracted by {d.method}. The project&apos;s own materials never count as verification.</p>
          {d.claims.map((c, i) => (
            <div key={i} className="rounded-lg border border-border p-3 break-inside-avoid">
              <div className="flex flex-wrap items-center gap-2">
                <Pill tone={CLAIM_TONE[c.status]}>{c.status.replace("_", " ")}</Pill>
                <span className="text-[11px] text-muted-foreground">{c.type}</span>
              </div>
              <p className="mt-1.5 text-sm">“{c.text}”</p>
              <p className="mt-1 text-xs text-muted-foreground">{c.reasoning}</p>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

export function CorrelationSection({ m, graph, id }: { m?: ModuleResult; graph: InvestigationResult["graph"]; id: string }) {
  const d = m?.data as { checks: { check: string; outcome: string; detail: string }[] } | null | undefined;
  return (
    <Section id={id} title="Identity & evidence correlation">
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <h3 className="mb-2 text-xs font-medium text-muted-foreground">Cross-checks</h3>
          {!d?.checks.length ? (
            <p className="text-sm text-muted-foreground">No cross-checks were applicable.</p>
          ) : (
            <ul className="space-y-2">
              {d.checks.map((c, i) => (
                <li key={i} className="flex gap-2 text-sm">
                  {c.outcome === "consistent" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : c.outcome === "inconsistent" ? <XCircle className="mt-0.5 size-4 shrink-0 text-critical" /> : <CircleSlash className="mt-0.5 size-4 shrink-0 text-unavailable" />}
                  <span>
                    {c.check}
                    <span className="block text-xs text-muted-foreground">{c.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h3 className="mb-2 text-xs font-medium text-muted-foreground">Identity graph ({graph.nodes.length} assets)</h3>
          <ul className="space-y-1.5 text-xs">
            {graph.nodes.map((n) => {
              const edge = graph.edges.find((e) => e.to === n.id);
              return (
                <li key={n.id} className="flex items-start gap-2">
                  <span className="w-20 shrink-0 text-muted-foreground">{n.type.replace("_", " ")}</span>
                  <span className="min-w-0 flex-1 break-all">
                    {n.url ? (
                      <a href={n.url} target="_blank" rel="noopener noreferrer nofollow" className="hover:underline">
                        {n.label}
                      </a>
                    ) : (
                      n.label
                    )}
                    <span className="block text-muted-foreground">{n.isTarget ? "submitted target" : edge ? `${edge.relation} · ${edge.source}` : "discovered"}</span>
                  </span>
                  <span className="shrink-0 tabular" title="Confidence that this belongs to the project">
                    {Math.round(n.confidence * 100)}%
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </Section>
  );
}

export function moduleLabel(id: string) {
  return MODULE_LABELS[id as ModuleId] ?? id;
}
