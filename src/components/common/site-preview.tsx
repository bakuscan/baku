"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Expand, Globe, Lock, Monitor, Smartphone } from "lucide-react";

import { ClickReplay, samePage, type CursorPos, type ReplayAction, type ReplayLink } from "@/components/common/click-replay";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

function hostOf(url: string) {
  try {
    const u = new URL(url);
    return { secure: u.protocol === "https:", display: `${u.host}${u.pathname === "/" ? "" : u.pathname}` };
  } catch {
    return { secure: false, display: url };
  }
}

/** Desktop browser window chrome around arbitrary content. */
export function BrowserFrame({ url, children, className, toolbar }: { url: string; children: ReactNode; className?: string; toolbar?: ReactNode }) {
  const { secure, display } = hostOf(url);
  return (
    <div className={cn("dark overflow-hidden rounded-2xl border border-white/10 bg-[#0f0e12] shadow-2xl shadow-black/40", className)}>
      <div className="flex h-11 items-center gap-3 border-b border-white/8 bg-[#17151b] px-4">
        <div className="flex gap-1.5" aria-hidden>
          <span className="size-3 rounded-full bg-[#ff5f57]" />
          <span className="size-3 rounded-full bg-[#febc2e]" />
          <span className="size-3 rounded-full bg-[#28c840]" />
        </div>
        <div className="mx-auto flex h-7 w-full max-w-xl min-w-0 items-center justify-center gap-1.5 rounded-lg bg-black/30 px-3 text-xs text-muted-foreground">
          {secure ? <Lock className="size-3 shrink-0 text-success" /> : <Globe className="size-3 shrink-0" />}
          <span className="truncate font-mono">{display}</span>
        </div>
        <div className="flex min-w-[52px] justify-end">{toolbar}</div>
      </div>
      <div className="relative">{children}</div>
    </div>
  );
}

/** Phone chrome around a mobile screenshot. */
export function PhoneFrame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("dark relative rounded-[2rem] border border-white/15 bg-[#08070a] p-2 shadow-2xl shadow-black/60", className)}>
      <div className="absolute top-3.5 left-1/2 z-10 h-4 w-16 -translate-x-1/2 rounded-full bg-black" aria-hidden />
      <div className="overflow-hidden rounded-[1.5rem]">{children}</div>
    </div>
  );
}

/**
 * Large website preview: desktop screenshot in a browser window with the
 * mobile screenshot in a phone overlapping its corner. Click to enlarge.
 */
export interface TourPage {
  url: string;
  src: string;
  actions: ReplayAction[];
  /** Visible links on the page's first screen. */
  links?: ReplayLink[];
  ok?: boolean;
}

/**
 * Orders pages like a person browsing: from each page go to an unvisited page
 * that is linked on screen when there is one, otherwise to the next in crawl order.
 */
function browsingOrder(pages: TourPage[]): TourPage[] {
  if (pages.length < 3) return pages;
  const rest = pages.slice(1);
  const out = [pages[0]];
  while (rest.length) {
    const cur = out[out.length - 1];
    const k = rest.findIndex((p) => cur.links?.some((l) => samePage(l.href, p.url)));
    out.push(rest.splice(k >= 0 ? k : 0, 1)[0]);
  }
  return out;
}

export function SitePreview({
  src,
  mobileSrc,
  url,
  className,
  actions = [],
  links = [],
  tour = [],
}: {
  src: string;
  mobileSrc?: string;
  url: string;
  className?: string;
  /** Control clicks recorded by the audit browser, replayed over the screenshot. */
  actions?: ReplayAction[];
  /** Visible links on the homepage's first screen. */
  links?: ReplayLink[];
  /** Further crawled pages; the replay walks through them after the homepage. */
  tour?: TourPage[];
}) {
  const [desktopOk, setDesktopOk] = useState(true);
  const [mobileOk, setMobileOk] = useState(Boolean(mobileSrc));
  const [view, setView] = useState<"desktop" | "mobile">("desktop");
  const pages = useMemo(() => browsingOrder([{ url, src, actions, links }, ...tour.filter((p) => p.src !== src)]), [url, src, actions, links, tour]);
  const status = useMemo(() => {
    const known = pages.filter((p) => p.ok !== undefined);
    return (href: string) => known.find((p) => samePage(p.url, href))?.ok;
  }, [pages]);
  const [pageIdx, setPageIdx] = useState(0);
  const [loading, setLoading] = useState(false);
  const [cursor, setCursor] = useState<CursorPos | undefined>(undefined);
  const page = pages[Math.min(pageIdx, pages.length - 1)];
  const nextPage = pages.length > 1 ? pages[(pageIdx + 1) % pages.length] : undefined;
  const multi = pages.length > 1;
  const advance = (pos?: CursorPos) => {
    if (pos) setCursor(pos);
    setLoading(true);
    setPageIdx((i) => (i + 1) % pages.length);
  };

  if (!desktopOk) return <PreviewPlaceholder url={url} className={className}>No screenshot was captured for this site.</PreviewPlaceholder>;

  return (
    <div className={cn("relative", mobileOk && "sm:pr-16 sm:pb-6", className)}>
      <Dialog>
        <BrowserFrame
          url={page.url}
          toolbar={
            <DialogTrigger asChild>
              <button type="button" className="rounded-md p-1.5 text-muted-foreground hover:bg-white/10 hover:text-foreground" aria-label="Enlarge preview">
                <Expand className="size-3.5" />
              </button>
            </DialogTrigger>
          }
        >
          <DialogTrigger asChild>
            <button type="button" className="relative block w-full cursor-zoom-in" aria-label="Enlarge preview">
              {/* eslint-disable-next-line @next/next/no-img-element -- authenticated API image */}
              <img
                key={page.src}
                src={page.src}
                alt={`Screenshot of ${page.url}`}
                className="aspect-[1366/900] w-full object-cover object-top"
                onLoad={() => setLoading(false)}
                onError={() => (pageIdx === 0 ? setDesktopOk(false) : advance())}
              />
              {loading && (
                <span className="absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-primary/20" aria-hidden>
                  <span className="block h-full w-1/3 animate-[loading-bar_0.9s_ease-in-out_infinite] bg-primary" />
                </span>
              )}
              {!loading && (
                <ClickReplay
                  key={pageIdx}
                  actions={page.actions}
                  links={page.links}
                  linkStatus={multi ? status : undefined}
                  nextUrl={nextPage?.url}
                  from={cursor}
                  onDone={multi ? advance : undefined}
                  label={multi ? `Page ${pageIdx + 1}/${pages.length}` : undefined}
                />
              )}
            </button>
          </DialogTrigger>
        </BrowserFrame>
        <DialogContent className="dark max-h-[92dvh] w-[min(96vw,1500px)] max-w-none overflow-y-auto border-white/10 bg-[#0f0e12] p-3 sm:max-w-none">
          <DialogTitle className="sr-only">Website preview</DialogTitle>
          <div className="mb-3 flex items-center justify-between gap-3 pr-10">
            <span className="truncate font-mono text-xs text-muted-foreground">{page.url}</span>
            {mobileOk && (
              <div className="flex gap-2">
                {(["desktop", "mobile"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setView(v)}
                    className="pill capitalize"
                    aria-pressed={view === v}
                  >
                    {v === "desktop" ? <Monitor className="size-3.5" /> : <Smartphone className="size-3.5" />}
                    {v}
                  </button>
                ))}
              </div>
            )}
          </div>
          {view === "desktop" || !mobileSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={page.src} alt={`Screenshot of ${page.url}`} className="w-full rounded-lg" />
          ) : (
            <PhoneFrame className="mx-auto w-[min(390px,90vw)]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={mobileSrc} alt={`Mobile screenshot of ${url}`} className="w-full" />
            </PhoneFrame>
          )}
        </DialogContent>
      </Dialog>
      {mobileSrc && mobileOk && (
        <PhoneFrame className="absolute right-0 bottom-0 hidden w-[19%] min-w-[120px] sm:block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={mobileSrc} alt={`Mobile screenshot of ${url}`} className="aspect-[390/844] w-full object-cover object-top" onError={() => setMobileOk(false)} />
        </PhoneFrame>
      )}
    </div>
  );
}

export function PreviewPlaceholder({ url, children, className, scanning = false }: { url: string; children: ReactNode; className?: string; scanning?: boolean }) {
  return (
    <BrowserFrame url={url} className={className}>
      <div className="relative flex aspect-[1366/900] items-center justify-center overflow-hidden bg-[radial-gradient(ellipse_at_center,oklch(0.84_0.16_165/8%),transparent_70%)] px-6 text-center text-sm text-muted-foreground">
        {scanning && (
          <>
            <div className="absolute inset-x-0 top-0 h-1/4 animate-scan-sweep bg-linear-to-b from-transparent via-primary/15 to-primary/30" aria-hidden />
            <div className="absolute inset-x-0 top-0 h-1/4 animate-scan-sweep border-b border-primary/60" aria-hidden />
          </>
        )}
        <div className="relative space-y-3">
          <Globe className={cn("mx-auto size-10 text-primary/60", scanning && "animate-pulse")} />
          <p>{children}</p>
        </div>
      </div>
    </BrowserFrame>
  );
}
