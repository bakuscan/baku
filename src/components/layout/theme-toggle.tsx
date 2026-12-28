"use client";

import { Moon, Sun } from "lucide-react";

import { reducedMotion } from "@/lib/spring";
import { THEME_KEY } from "@/lib/theme";

function apply(light: boolean) {
  document.documentElement.classList.toggle("dark", !light);
  try {
    localStorage.setItem(THEME_KEY, light ? "light" : "dark");
  } catch {
    // Storage can be blocked; the theme then lasts until the next load.
  }
}

/** Light and dark. The new theme spreads from the button like a drop of ink. CSS picks the icon, so the server need not know the theme. */
export function ThemeToggle() {
  const toggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    const root = document.documentElement;
    const light = root.classList.contains("dark");
    if (!document.startViewTransition || reducedMotion()) return apply(light);
    const b = e.currentTarget.getBoundingClientRect();
    const x = b.left + b.width / 2;
    const y = b.top + b.height / 2;
    const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    root.dataset.themeChange = "";
    const change = document.startViewTransition(() => apply(light));
    change.ready
      .then(() =>
        root.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] },
          { duration: 750, easing: "cubic-bezier(0.65, 0, 0.25, 1)", pseudoElement: "::view-transition-new(root)" },
        ),
      )
      // Skipped, for example because the tab was hidden: the theme has changed all the same.
      .catch(() => {});
    change.finished.finally(() => delete root.dataset.themeChange);
  };
  return (
    <button type="button" className="xtab theme-toggle" onClick={toggle} aria-label="Switch between light and dark theme" title="Light / dark">
      <Sun aria-hidden />
      <Moon aria-hidden />
    </button>
  );
}
