"use client";

import type { LucideIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";

const SPRING = { type: "spring", stiffness: 420, damping: 30, mass: 0.7 } as const;

export interface ExpandingTab {
  href: string;
  label: string;
  icon: LucideIcon;
}

/**
 * A row of round icon links; the current one opens up to show its label.
 * The label's real width is animated, so whatever sits beside the row moves along with it.
 */
export function ExpandingTabs({ tabs, active, label, current = "page" }: { tabs: readonly ExpandingTab[]; active?: string; label: string; current?: "page" | "location" }) {
  const still = useReducedMotion();
  return (
    <nav aria-label={label} className="xtabs">
      {tabs.map(({ href, label: name, icon: Icon }) => {
        const on = href === active;
        return (
          <Link key={href} href={href} className="xtab" aria-label={name} aria-current={on ? current : undefined} title={on ? undefined : name}>
            <Icon aria-hidden />
            <motion.span
              aria-hidden
              className="xtab-label"
              initial={false}
              animate={{ width: on ? "auto" : 0, opacity: on ? 1 : 0, x: on ? 0 : -7 }}
              transition={still ? { duration: 0 } : SPRING}
            >
              <span>{name}</span>
            </motion.span>
          </Link>
        );
      })}
    </nav>
  );
}
