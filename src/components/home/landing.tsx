/* eslint-disable @next/next/no-img-element -- captured product screenshots served from /public as-is */
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import {
  FileCode2,
  GitBranch,
  Globe,
  KeyRound,
  Wallet,
  Waves,
  type LucideIcon,
} from "lucide-react";

import { Board } from "@/components/home/board";
import { FlowDiagram } from "@/components/home/flow-diagram";
import { InkCanvas } from "@/components/brand/ink-canvas";
import { ScanLog } from "@/components/home/scan-log";
import { TokenCard } from "@/components/home/token-card";
import { WalletReplay } from "@/components/home/wallet-replay";
import { QuickScan } from "@/components/scan/quick-scan";
import { CHAINS } from "@/lib/chains/registry";
import { PLANS } from "@/lib/config/plans";

/** Pages the crawler visits per scan (see the website module). */
const PAGES_PER_SCAN = 40;

/** Each check, what it does, and one finding it really raises (the title the report prints). */
const CHECKS: [string, string, string, LucideIcon][] = [
  [
    "Every page",
    `Up to ${PAGES_PER_SCAN} pages, loaded and clicked.`,
    "Placeholder or empty content",
    Globe,
  ],
  [
    "Connect wallet",
    "A test wallet clicks Connect.",
    "Asks for a transaction right after connecting a wallet",
    Wallet,
  ],
  [
    "Google sign-in",
    "Followed all the way to Google.",
    "Google sign-in is broken",
    KeyRound,
  ],
  [
    "Contract",
    "Owner powers, taxes, honeypots.",
    "Mint authority is not revoked",
    FileCode2,
  ],
  [
    "Liquidity & holders",
    "Locks and supply concentration.",
    "Liquidity is not locked",
    Waves,
  ],
  [
    "Code & deployer",
    "GitHub and the deployer's history.",
    "Website claims active development, but code is stale",
    GitBranch,
  ],
];

/** The real result of the ponsfamily.com scan (24 Dec 2026) shown above, set in the page's own type. */
const SAMPLE = {
  host: "ponsfamily.com",
  score: 71,
  verdict: "Likely real",
  coverage: 60,
  confidence: 56,
};
const SAMPLE_STATS: [string, string][] = [
  ["Data coverage", `${SAMPLE.coverage}%`],
  ["Confidence", `${SAMPLE.confidence}%`],
  ["Pages opened", "40"],
  ["Broken pages", "1"],
  ["Red flags", "2"],
  ["Positive signals", "2"],
];

/** Verdicts in the order the methodology ranks them, in sentence case. */
const VERDICTS = [
  "Real",
  "Likely real",
  "Partly real",
  "Likely LARP",
  "LARP",
  "Scam",
  "Unclear",
];

const FAQ: [string, string][] = [
  [
    "Is Baku investment advice?",
    "No. Scores and verdicts are analytical indicators built from the evidence that could be collected, not a guarantee that a project is safe.",
  ],
  [
    "Is it safe to let Baku connect a wallet to a site?",
    "Yes. The scan uses a test wallet with no funds inside a sandboxed browser. It refuses every signature and transaction, and the sandbox blocks all writes.",
  ],
  [
    "Why do I connect my wallet to Baku?",
    "Your wallet is your account. You sign one short message to prove it is yours; it is free and sends no transaction.",
  ],
  [
    "Is this a smart contract audit?",
    "No. Automated checks catch common red flags but do not replace a formal audit by a security firm.",
  ],
  [
    "Can my AI agent use Baku?",
    "Yes. Open MCP in the app, create a key and connect Claude Code, Claude Desktop, Cursor or any MCP client. Your agent can start scans and read the reports.",
  ],
  [
    "What if some data is missing?",
    "Missing data never counts against a project. It lowers coverage instead, and the report lists what could not be checked.",
  ],
  [
    "Why Baku?",
    "In Japanese folklore the baku is a shape-shifter that pays with leaves disguised as money. By morning the money is leaves again. We check what a project turns into before you pay.",
  ],
];

const usd = (n: number | null) =>
  n === null ? "Custom" : n === 0 ? "$0" : `$${n} a month`;
const count = (n: number | null) => (n === null ? "Unlimited" : String(n));

const FOOTER: [string, string][] = [
  ["/scan", "Scan a project"],
  ["/dashboard", "Dashboard"],
  ["/history", "History"],
  ["/watchlist", "Watchlist"],
  ["/methodology", "Methodology"],
  ["/pricing", "Pricing"],
  ["/settings", "Settings"],
  ["/privacy", "Privacy"],
  ["/terms", "Terms"],
];

/** One panel of the board. Taller than the screen, its body scrolls on its own. */
function Panel({ id, tag, className = "", children }: { id?: string; tag: string; className?: string; children: ReactNode }) {
  return (
    <section id={id} className={`hm-panel ${className}`}>
      <div className="hm-panel-body">
        <span className="hm-tag">{tag}</span>
        {children}
      </div>
    </section>
  );
}

function ScanField() {
  return (
    <div className="hm-scan">
      <QuickScan placeholder="Link or contract" />
    </div>
  );
}

export function Landing() {
  return (
    <Board>
      <Panel id="start" tag="Baku" className="is-intro">
        <h1>Know what&apos;s real before you invest.</h1>
        <p className="hm-lead">Paste a link or contract. Baku opens every page, tests it and scores the evidence.</p>
        <ScanField />
        <p className="hm-small">Free to start. No email, no password, no gas.</p>
        <TokenCard />
        <h2 className="hm-push">A real scan, start to finish</h2>
        <ScanLog />
      </Panel>

      <section className="hm-panel is-ink" aria-hidden>
        <InkCanvas />
      </section>

      <Panel id="features" tag="Checks" className="is-checks">
        <h2>What each check can catch</h2>
        <p className="hm-small">The quoted lines are findings as the report prints them.</p>
        <ul className="hm-checks">
          {CHECKS.map(([title, line, flag, Icon]) => (
            <li key={title} className="hm-card">
              <Icon size={24} aria-hidden />
              <h3>{title}</h3>
              <p>{line}</p>
              <p className="hm-flag">
                <q>{flag}</q>
              </p>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel id="how" tag="How it works" className="is-how">
        <FlowDiagram>
          <h2>From a link to a report</h2>
          <p className="hm-lead">
            Every check runs at once. Claude reads what the project claims; the score comes from the evidence alone.
          </p>
        </FlowDiagram>
      </Panel>

      <Panel tag="Wallet test" className="is-wallet">
        <h2>Connect wallet, tested</h2>
        <p className="hm-lead">
          A test wallet with no funds clicks Connect. You see whether the site connects, or asks for more than it should.
        </p>
        <WalletReplay />
      </Panel>

      <Panel id="score" tag="Score" className="is-score">
        <h2>A score you can check</h2>
        <p className="hm-lead">A verdict, a score out of 100, and how much of it could be verified.</p>
        <figure
          className="hm-vessel dark"
          aria-label={`Example result for ${SAMPLE.host}: ${SAMPLE.score} out of 100, ${SAMPLE.verdict}`}
        >
          <div className="ink-level" style={{ "--level": `${SAMPLE.score}%` } as CSSProperties} aria-hidden />
          <div className="hm-vessel-num">
            <strong>{SAMPLE.score}</strong>
            <span>{SAMPLE.verdict}</span>
          </div>
          <dl>
            {SAMPLE_STATS.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <figcaption>The scan of {SAMPLE.host}</figcaption>
        </figure>
        <ul className="hm-verdicts" aria-label="Possible verdicts">
          {VERDICTS.map((v) => (
            <li key={v}>{v}</li>
          ))}
        </ul>
        <Link href="/methodology" className="hm-btn">
          How scoring works
        </Link>
      </Panel>

      <Panel id="plans" tag="Plans" className="is-plans">
        <h2>{PLANS[0].limits.investigationsPerMonth} free investigations a month</h2>
        <ul className="hm-plans">
          {PLANS.map((p) => (
            <li key={p.id} className="hm-card">
              <h3>{p.name}</h3>
              <p className="hm-price">{usd(p.priceMonthlyUsd)}</p>
              <dl>
                <div>
                  <dt>Investigations a month</dt>
                  <dd>{count(p.limits.investigationsPerMonth)}</dd>
                </div>
                <div>
                  <dt>Watchlist</dt>
                  <dd>{count(p.limits.watchlistItems)}</dd>
                </div>
                <div>
                  <dt>Reports kept</dt>
                  <dd>{p.limits.reportRetentionDays === null ? "Forever" : `${p.limits.reportRetentionDays} days`}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
        <Link href="/pricing" className="hm-btn">
          Compare plans
        </Link>
      </Panel>

      <Panel id="faq" tag="FAQ" className="is-faq">
        <h2>Before you connect a wallet</h2>
        <div className="hm-faq">
          {FAQ.map(([q, a], i) => (
            <details key={q} name="faq" open={i === 0}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </Panel>

      <section className="hm-panel is-ink is-close">
        <InkCanvas />
        <div className="hm-close">
          <h2>Don&apos;t trust. Verify.</h2>
          <p className="hm-lead">Paste a link and see what&apos;s really behind it.</p>
          <ScanField />
          <div className="hm-chains">
            {CHAINS.map((c) => (
              <img key={c.id} src={`/chains/${c.id}.svg`} alt={c.name} title={c.name} width={24} height={24} />
            ))}
          </div>
          <footer>
            <ul>
              {FOOTER.map(([href, label]) => (
                <li key={href}>
                  <Link href={href}>{label}</Link>
                </li>
              ))}
            </ul>
            <p>
              Scores are analytical indicators, not investment advice or a guarantee of safety. Automated contract
              checks are not a formal audit.
            </p>
          </footer>
        </div>
      </section>
    </Board>
  );
}
