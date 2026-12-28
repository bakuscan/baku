"use client";

import { ArrowLeft, ArrowRight, CircleHelp, CreditCard, Gauge, House, ListChecks, Workflow } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { XLink } from "@/components/brand/x-link";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { ExpandingTabs } from "@/components/ui/expanding-tabs";
import { frameLoop, reducedMotion } from "@/lib/spring";

/** The board runs sideways on screens with room for it; elsewhere the panels stack. Mirrors home.css. */
const WIDE = "(min-width: 60.0625rem) and (min-height: 36rem)";
const EVENT = "baku:panel";
const EDGE = 14;

/** Panels side by side. The wheel, the arrow keys, in-page links and the slider all move along it. */
export function Board({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const go = useRef<(x: number) => void>(() => {});
  const [pos, setPos] = useState(0);

  useEffect(() => {
    const board = ref.current;
    if (!board) return;
    const wide = window.matchMedia(WIDE);
    const still = reducedMotion();
    const panels = [...board.querySelectorAll<HTMLElement>(":scope > section")];
    const max = () => board.scrollWidth - board.clientWidth;
    let x = board.scrollLeft;
    let target = x;
    let gliding = false;

    const loop = frameLoop((dt) => {
      x += (target - x) * (1 - Math.exp(-dt * 9));
      if (Math.abs(target - x) < 0.5) x = target;
      board.scrollLeft = x;
      gliding = x !== target;
      return gliding;
    });
    const glide = (to: number) => {
      if (!gliding) x = board.scrollLeft;
      target = Math.max(0, Math.min(max(), to));
      if (still) {
        board.scrollLeft = target;
        return;
      }
      gliding = true;
      loop.wake();
    };
    go.current = glide;

    const wheel = (e: WheelEvent) => {
      if (!wide.matches || e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      // A panel taller than the screen scrolls through its own content first.
      const panel = e.target instanceof Element ? e.target.closest<HTMLElement>(".hm-panel-body") : null;
      if (panel && !gliding) {
        const room = e.deltaY > 0 ? panel.scrollHeight - panel.clientHeight - panel.scrollTop : panel.scrollTop;
        if (room > 2) return;
      }
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? board.clientWidth * 0.8 : 1;
      glide((gliding ? target : board.scrollLeft) + e.deltaY * unit * 1.25);
    };
    const step = (dir: 1 | -1) => {
      const from = gliding ? target : board.scrollLeft;
      const stops = panels.map((p) => Math.min(max(), p.offsetLeft - EDGE));
      const to = dir > 0 ? stops.find((s) => s > from + 8) : stops.findLast((s) => s < from - 8);
      if (to !== undefined) glide(to);
    };
    const key = (e: KeyboardEvent) => {
      if (!wide.matches || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, select, [role=menu]")) return;
      if (e.key === "ArrowRight" || e.key === "PageDown") step(1);
      else if (e.key === "ArrowLeft" || e.key === "PageUp") step(-1);
      else if (e.key === "Home") glide(0);
      else if (e.key === "End") glide(max());
      else return;
      e.preventDefault();
    };
    const show = (id: string) => {
      const panel = panels.find((p) => p.id === id);
      if (!panel) return false;
      if (wide.matches) glide(panel.offsetLeft - EDGE);
      else panel.scrollIntoView({ behavior: still ? "auto" : "smooth" });
      return true;
    };
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const href = e.target instanceof Element ? e.target.closest("a")?.getAttribute("href") : null;
      if (!href?.startsWith("#") || !show(href.slice(1))) return;
      // Stops the router's own jump, which knows nothing about a sideways page.
      e.preventDefault();
      history.replaceState(history.state, "", href);
    };

    let queued = 0;
    const report = () => {
      queued = 0;
      const m = max();
      const progress = m > 0 ? board.scrollLeft / m : 0;
      setPos(Math.round(progress * 1000));
      // The current panel is the first one mostly in view.
      const from = board.scrollLeft;
      const to = from + board.clientWidth;
      const at = panels.find((p) => {
        const seen = Math.min(to, p.offsetLeft + p.offsetWidth) - Math.max(from, p.offsetLeft);
        return seen > 0.85 * Math.min(p.offsetWidth, board.clientWidth);
      });
      window.dispatchEvent(new CustomEvent(EVENT, { detail: wide.matches ? at?.id : undefined }));
    };
    const scroll = () => {
      if (!queued) queued = requestAnimationFrame(report);
    };
    // Focus moved by Tab scrolls the board natively; pick up from there.
    const focus = () => {
      if (!gliding) target = x = board.scrollLeft;
    };

    if (location.hash) show(location.hash.slice(1));
    scroll();
    board.addEventListener("wheel", wheel, { passive: false });
    board.addEventListener("scroll", scroll, { passive: true });
    board.addEventListener("focusin", focus);
    window.addEventListener("resize", scroll);
    window.addEventListener("keydown", key);
    document.addEventListener("click", click, true);
    return () => {
      loop.stop();
      cancelAnimationFrame(queued);
      board.removeEventListener("wheel", wheel);
      board.removeEventListener("scroll", scroll);
      board.removeEventListener("focusin", focus);
      window.removeEventListener("resize", scroll);
      window.removeEventListener("keydown", key);
      document.removeEventListener("click", click, true);
    };
  }, []);

  const seek = (n: number) => {
    const b = ref.current;
    if (b) go.current((n / 1000) * (b.scrollWidth - b.clientWidth));
  };

  return (
    <>
      <div ref={ref} className="hm-board">
        {children}
      </div>
      <div className="hm-dock">
        <div className="hm-slider">
          <button type="button" aria-label="Back" disabled={pos <= 0} onClick={() => seek(pos - 170)}>
            <ArrowLeft size={16} aria-hidden />
          </button>
          <input
            type="range"
            min={0}
            max={1000}
            value={pos}
            aria-label="Position on the page"
            aria-valuetext={`${Math.round(pos / 10)}%`}
            onChange={(e) => seek(Number(e.target.value))}
          />
          <button type="button" aria-label="Forward" disabled={pos >= 1000} onClick={() => seek(pos + 170)}>
            <ArrowRight size={16} aria-hidden />
          </button>
        </div>
        <div>
          <XLink />
          <ThemeToggle />
        </div>
      </div>
    </>
  );
}

const LINKS = [
  { href: "#start", label: "Home", icon: House },
  { href: "#features", label: "Checks", icon: ListChecks },
  { href: "#how", label: "How it works", icon: Workflow },
  { href: "#score", label: "Score", icon: Gauge },
  { href: "#plans", label: "Plans", icon: CreditCard },
  { href: "#faq", label: "FAQ", icon: CircleHelp },
];

/** The homepage links; the one whose panel is in view is open. */
export function NavLinks() {
  const [at, setAt] = useState<string | undefined>("start");
  useEffect(() => {
    // A panel without an id has no link: the last one stays open.
    const on = (e: Event) => setAt((was) => ((e as CustomEvent<string | undefined>).detail === "" ? was : (e as CustomEvent<string | undefined>).detail));
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return (
    <div className="hm-nav-links">
      <ExpandingTabs tabs={LINKS} active={at && `#${at}`} label="Homepage sections" current="location" />
    </div>
  );
}
