import { Geist, Geist_Mono, Hubot_Sans } from "next/font/google";

import "./site.css";

// Self-hosted at build time, so the strict CSP (font-src 'self') never blocks them.
const display = Hubot_Sans({ subsets: ["latin"], axes: ["wdth"], variable: "--cx-display", display: "swap" });
const text = Geist({ subsets: ["latin"], weight: ["400", "500"], variable: "--cx-text", display: "swap" });
const mono = Geist_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--cx-mono", display: "swap" });

export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${display.variable} ${text.variable} ${mono.variable}`}>{children}</div>;
}
