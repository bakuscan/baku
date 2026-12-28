"use client";

import Link from "next/link";
import { useState } from "react";
import { Menu, X } from "lucide-react";

/** Homepage navigation for small screens: a full-width panel under the nav slab. */
export function MobileMenu({
  links,
}: {
  links: readonly (readonly [string, string])[];
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="mobile-menu"
        aria-label={open ? "Close menu" : "Open menu"}
        className="hm-menu-btn"
      >
        {open ? <X size={20} aria-hidden /> : <Menu size={20} aria-hidden />}
      </button>
      {open && (
        <nav
          id="mobile-menu"
          aria-label="Homepage sections"
          className="hm-menu"
        >
          <ul>
            {links.map(([href, label]) => (
              <li key={href}>
                <Link href={href} onClick={close}>
                  {label}
                </Link>
              </li>
            ))}
            <li>
              <Link href="/login?next=%2Fdashboard" onClick={close}>
                Connect wallet
              </Link>
            </li>
          </ul>
        </nav>
      )}
    </>
  );
}
