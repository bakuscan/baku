"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useReducedMotion } from "motion/react";

import { cn } from "@/lib/utils";

/** Same viewport the audit browser used for the desktop screenshot (see AUDIT_VIEWPORT). */
const VIEW_W = 1366;
const VIEW_H = 900;

export type ReplayOutcome = "dom-changed" | "navigated" | "popup-blocked" | "no-observable-effect" | "js-error" | "skipped-destructive" | "not-clickable";

type Box = { x: number; y: number; w: number; h: number };

export interface ReplayAction {
  label: string;
  outcome: ReplayOutcome;
  box?: Box;
}

export interface ReplayLink extends Box {
  href: string;
}

/** Cursor position in percent of the screenshot. */
export type CursorPos = { left: number; top: number };

const OUTCOME: Record<ReplayOutcome, { text: string; tone: string; ring: string; click: boolean }> = {
  "dom-changed": { text: "Responded", tone: "bg-emerald-500 text-white", ring: "ring-emerald-400 bg-emerald-400/15", click: true },
  navigated: { text: "Opened a page", tone: "bg-sky-500 text-white", ring: "ring-sky-400 bg-sky-400/15", click: true },
  "popup-blocked": { text: "Popup blocked", tone: "bg-sky-500 text-white", ring: "ring-sky-400 bg-sky-400/15", click: true },
  "no-observable-effect": { text: "No visible effect", tone: "bg-slate-600 text-white", ring: "ring-slate-300 bg-slate-300/15", click: true },
  "js-error": { text: "JavaScript error", tone: "bg-rose-500 text-white", ring: "ring-rose-400 bg-rose-400/20", click: true },
  "not-clickable": { text: "Not clickable", tone: "bg-amber-500 text-white", ring: "ring-amber-400 bg-amber-400/15", click: true },
  "skipped-destructive": { text: "Skipped: could have side effects", tone: "bg-slate-700 text-white", ring: "ring-slate-400 bg-slate-400/10", click: false },
};

interface Step {
  box: Box;
  label: string;
  text: string;
  tone: string;
  ring: string;
  click: boolean;
}

type Phase = "move" | "click" | "result";
const TIMING: Record<Phase, number> = { move: 900, click: 260, result: 1200 };

const visible = (b: Box | undefined): b is Box => Boolean(b && b.w > 0 && b.h > 0 && b.x < VIEW_W && b.y + b.h / 2 < VIEW_H && b.y >= 0);
const center = (b: Box): CursorPos => ({ left: ((b.x + b.w / 2) / VIEW_W) * 100, top: ((b.y + b.h / 2) / VIEW_H) * 100 });

/** "/about" and "/about/" (and fragments) are the same page. */
export function samePage(a: string, b: string) {
  const norm = (u: string) => u.split("#")[0].replace(/\/$/, "");
  return norm(a) === norm(b);
}

function pathOf(url: string) {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}` || "/";
  } catch {
    return url;
  }
}

function Cursor() {
  return (
    <svg viewBox="0 0 24 24" className="size-6 drop-shadow-[0_2px_4px_rgb(0_0_0/0.45)]" aria-hidden>
      <path d="M4 2.5v16.2l4.3-4.1 2.9 6.6 2.7-1.2-2.9-6.5H17L4 2.5z" fill="#fff" stroke="#111" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Replays what the audit browser actually did on one page, over its
 * screenshot: clicks on buttons (with the recorded outcome), a look at links
 * whose target pages were checked, and finally a click on the link that leads
 * to the next crawled page. The cursor continues from where the previous page
 * left it. Decorative; the same results are listed in the report.
 */
export function ClickReplay({
  actions,
  links = [],
  linkStatus,
  nextUrl,
  from,
  onDone,
  label,
  className,
}: {
  actions: ReplayAction[];
  /** Visible links on this page. */
  links?: ReplayLink[];
  /** Result of the crawl for a page URL: true works, false has problems, undefined not visited. */
  linkStatus?: (href: string) => boolean | undefined;
  /** The next page in the tour; the cursor clicks a link to it when one is visible. */
  nextUrl?: string;
  /** Where the cursor starts (where the previous page left it). */
  from?: CursorPos;
  /** Called after the last step with the final cursor position; without it the replay loops. */
  onDone?: (pos: CursorPos) => void;
  /** HUD prefix, e.g. "Page 2/9". */
  label?: string;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const doneRef = useRef(onDone);
  const fromRef = useRef(from);
  useEffect(() => {
    doneRef.current = onDone;
    fromRef.current = from;
  });

  const steps = useMemo<Step[]>(() => {
    const out: Step[] = actions
      .filter((a): a is ReplayAction & { box: Box } => visible(a.box))
      .map((a) => ({ box: a.box, label: a.label, ...OUTCOME[a.outcome] }));

    // When there were no buttons, look at up to three links whose target page was checked.
    if (out.length === 0 && linkStatus) {
      const seen = new Set<string>();
      for (const l of links) {
        if (out.length >= 3 || !visible(l)) continue;
        const status = linkStatus(l.href);
        const key = l.href.split("#")[0];
        if (status === undefined || seen.has(key) || (nextUrl && samePage(l.href, nextUrl))) continue;
        seen.add(key);
        out.push({
          box: l,
          label: pathOf(l.href),
          text: status ? "Page works" : "Page has problems",
          tone: status ? "bg-emerald-500 text-white" : "bg-rose-500 text-white",
          ring: status ? "ring-emerald-400 bg-emerald-400/15" : "ring-rose-400 bg-rose-400/20",
          click: false,
        });
      }
    }

    // Navigate the way the crawler did: click the link to the next page.
    const exit = nextUrl ? links.find((l) => visible(l) && samePage(l.href, nextUrl)) : undefined;
    if (exit && nextUrl) {
      out.push({ box: exit, label: pathOf(nextUrl), text: "Opening", tone: "bg-primary text-primary-foreground", ring: "ring-primary bg-primary/15", click: true });
    } else if (nextUrl) {
      // No link to it on screen: head for the address bar, as a person would.
      out.push({ box: { x: VIEW_W / 2 - 40, y: 2, w: 80, h: 4 }, label: "Go to", text: pathOf(nextUrl), tone: "bg-primary text-primary-foreground", ring: "ring-transparent", click: true });
    }
    return out;
  }, [actions, links, linkStatus, nextUrl]);

  const [i, setI] = useState(-1);
  const [phase, setPhase] = useState<Phase>("move");

  useEffect(() => {
    if (reduce) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const finish = (pos: CursorPos) => doneRef.current?.(pos);
    if (steps.length === 0) {
      timer = setTimeout(() => finish(fromRef.current ?? { left: 50, top: 50 }), 1800);
      return () => clearTimeout(timer);
    }
    let idx = -1;
    let ph: Phase = "result";
    const next = () => {
      if (cancelled) return;
      if (ph === "move") ph = "click";
      else if (ph === "click") ph = "result";
      else {
        if (idx + 1 >= steps.length) {
          if (doneRef.current) {
            finish(center(steps[steps.length - 1].box));
            return;
          }
          idx = -1; // a single page loops
        } else idx += 1;
        ph = "move";
      }
      setI(idx);
      setPhase(ph);
      timer = setTimeout(next, idx === -1 ? 1500 : TIMING[ph]);
    };
    timer = setTimeout(next, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [reduce, steps]);

  const hud = (extra?: ReactNode) => (
    <div className="absolute bottom-3 left-3 flex items-center gap-2 rounded-full bg-black/70 px-3 py-1 text-[11px] font-medium text-white backdrop-blur">
      <span className="relative flex size-2">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" />
        <span className="relative inline-flex size-2 rounded-full bg-emerald-400" />
      </span>
      {label && <span>{label}</span>}
      {extra}
    </div>
  );

  // Reduced motion: mark every element the audit touched instead of animating a cursor.
  if (reduce) {
    return (
      <div className={cn("pointer-events-none absolute inset-0", className)} aria-hidden>
        {steps.map((s, k) => (
          <span
            key={k}
            className={cn("absolute rounded-md ring-2", s.ring)}
            style={{ left: `${(s.box.x / VIEW_W) * 100}%`, top: `${(s.box.y / VIEW_H) * 100}%`, width: `${(s.box.w / VIEW_W) * 100}%`, height: `${(s.box.h / VIEW_H) * 100}%` }}
          />
        ))}
      </div>
    );
  }

  const cur = i >= 0 ? steps[i] : null;
  const pos = cur ? center(cur.box) : (from ?? { left: 50, top: 50 });
  const clicking = Boolean(cur && phase === "click" && cur.click);
  const flipX = pos.left > 70;

  return (
    <div className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)} aria-hidden>
      {hud(
        steps.length > 0 ? (
          <>
            {label ? <span className="text-white/60">·</span> : null}
            <span>{cur ? `Step ${i + 1}/${steps.length}` : `${steps.length} recorded ${steps.length === 1 ? "step" : "steps"}`}</span>
          </>
        ) : (
          <span className="text-white/60">· nothing to click on this screen</span>
        ),
      )}

      {cur && phase !== "move" && (
        <span
          className={cn("absolute rounded-md ring-2", cur.ring)}
          style={{
            left: `${(cur.box.x / VIEW_W) * 100}%`,
            top: `${(cur.box.y / VIEW_H) * 100}%`,
            width: `${(cur.box.w / VIEW_W) * 100}%`,
            height: `${(cur.box.h / VIEW_H) * 100}%`,
          }}
        />
      )}

      <div className="absolute transition-[left,top] duration-[850ms] ease-[cubic-bezier(0.45,0,0.2,1)]" style={{ left: `${pos.left}%`, top: `${pos.top}%` }}>
        {clicking && (
          <span className="absolute -top-5 -left-5 size-10 animate-ping rounded-full bg-white/70" style={{ animationIterationCount: 1, animationDuration: "500ms" }} />
        )}
        <div className={cn("relative -mt-0.5 -ml-1 transition-transform duration-150", clicking && "scale-85")}>
          <Cursor />
        </div>
        {cur && phase === "result" && (
          <div
            className={cn(
              "absolute top-6 flex max-w-64 items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium whitespace-nowrap shadow-lg",
              cur.tone,
              flipX ? "right-2" : "left-4",
            )}
          >
            <span className="max-w-36 truncate opacity-80">{cur.label}</span>
            <span>· {cur.text}</span>
          </div>
        )}
      </div>
    </div>
  );
}
