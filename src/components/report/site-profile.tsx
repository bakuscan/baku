import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, CircleSlash, Globe, KeyRound, Wallet, XCircle } from "lucide-react";

import type { ProjectProfile } from "@/lib/modules/project-profile";
import { cn } from "@/lib/utils";

/** Our injected test wallet, under its current and its former names (older reports). */
const TEST_WALLET_NAME = /^\w+ Test Wallet$/;

type WalletData = {
  found: boolean;
  buttonLabel: string | null;
  modalOpened: boolean;
  walletOptions: string[];
  accountsRequested: boolean;
  connectedShown: boolean;
  reacted?: boolean;
  blockedLogin?: string[];
  signatureRequested: boolean;
  transactionRequested: boolean;
  shots: string[];
  notes: string[];
} | null;

type GoogleData = { found: boolean; via: string | null; label: string | null; works: boolean | null; error: string | null; shots: string[] } | null;

export interface SiteProfileData {
  project?: ProjectProfile;
  logins?: { wallet: boolean; google: boolean; emailPassword: boolean; others: string[] } | null;
  wallet?: WalletData;
  google?: GoogleData;
  pages?: { ok?: boolean; blocked?: boolean }[];
  pagesNotVisited?: number;
  finalUrl?: string;
}

type Tone = "good" | "bad" | "warn" | "none";

function Verdict({ tone, children }: { tone: Tone; children: ReactNode }) {
  const Icon = tone === "good" ? CheckCircle2 : tone === "bad" ? XCircle : tone === "warn" ? AlertTriangle : CircleSlash;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-sm font-medium",
        tone === "good" && "text-success",
        tone === "bad" && "text-critical",
        tone === "warn" && "text-warning",
        tone === "none" && "text-muted-foreground",
      )}
    >
      <Icon className="size-4 shrink-0" />
      {children}
    </span>
  );
}

function Row({ icon: Icon, label, verdict, detail }: { icon: typeof Globe; label: string; verdict: ReactNode; detail?: ReactNode }) {
  return (
    <div className="flex gap-3 border-t border-border py-3 first:border-t-0 first:pt-0">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <span className="text-sm text-muted-foreground">{label}</span>
          {verdict}
        </div>
        {detail && <div className="mt-1 text-xs text-muted-foreground">{detail}</div>}
      </div>
    </div>
  );
}

/** "About this website": what the project is and whether the site, wallet connect and Google sign-in work. */
export function SiteProfileCard({ data, viewUrl }: { data: SiteProfileData; viewUrl: (view: string) => string }) {
  const p = data.project;
  const pages = data.pages ?? [];
  const judged = pages.filter((x) => !x.blocked);
  const bad = judged.filter((x) => x.ok === false).length;
  const w = data.wallet;
  const g = data.google;
  const logins = data.logins;

  const walletVerdict: [Tone, string] = !logins?.wallet
    ? ["none", "Not offered"]
    : !w?.found
      ? ["warn", "Wallet library loaded, no connect button found"]
      : w.transactionRequested
        ? ["bad", "Asked for a transaction right after connecting"]
        : w.connectedShown || w.accountsRequested
          ? ["good", w.connectedShown ? "Connects" : "Connection starts"]
          : w.modalOpened
            ? ["warn", "Picker opens, no browser wallet connected"]
            : w.reacted || w.blockedLogin?.length
              ? ["none", "Could not be tested"]
              : ["bad", "Button does nothing"];
  const googleVerdict: [Tone, string] = !logins?.google
    ? ["none", "Not offered"]
    : !g?.found
      ? ["warn", "Mentioned, but no Google button found"]
      : g.works === true
        ? ["good", "Works"]
        : g.works === false
          ? ["bad", "Broken"]
          : ["warn", "Could not be verified"];
  const shots = [...(w?.shots ?? []).map((s) => ({ s, label: s === "wallet-signin" ? "Sign-in" : s === "wallet-modal" ? "Wallet picker" : "After connecting" })), ...(g?.shots ?? []).map((s) => ({ s, label: "Google sign-in" }))];

  return (
    <section id="about-site" className="scroll-mt-20 rounded-3xl border border-border bg-card p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">About this website</h2>
        {p?.categories.length ? (
          <div className="flex flex-wrap gap-1.5">
            {p.categories.map((c) => (
              <span key={c} className="rounded-full bg-primary/12 px-2.5 py-0.5 text-xs font-medium text-primary">
                {c}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <div className="text-lg font-semibold">{p?.name ?? data.finalUrl}</div>
          <p className="mt-1 text-sm text-muted-foreground text-pretty">{p?.description ?? "The site does not describe itself in its metadata."}</p>
          {p && (
            <ul className="mt-4 flex flex-wrap gap-1.5 text-xs">
              {(
                [
                  ["Docs", p.has.docs],
                  ["Whitepaper", p.has.whitepaper],
                  ["Audit link", p.has.audit],
                  ["Team / about page", p.has.team],
                ] as const
              ).map(([label, ok]) => (
                <li key={label} className={cn("inline-flex items-center gap-1 rounded-md px-2 py-1", ok ? "bg-success/12 text-success" : "bg-muted text-muted-foreground")}>
                  {ok ? <CheckCircle2 className="size-3" /> : <CircleSlash className="size-3" />} {label}
                </li>
              ))}
              <li className="rounded-md bg-muted px-2 py-1 text-muted-foreground">{p.has.socials} social links</li>
              {p.has.contracts > 0 && <li className="rounded-md bg-muted px-2 py-1 text-muted-foreground">{p.has.contracts} contract address(es) listed</li>}
            </ul>
          )}
          {p?.hype.length ? (
            <div className="mt-4 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
              <div className="flex items-center gap-1.5 font-medium">
                <AlertTriangle className="size-3.5" /> High-pressure marketing
              </div>
              <ul className="mt-1 list-inside list-disc">
                {p.hype.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <div>
          <Row
            icon={Globe}
            label="Website works"
            verdict={
              judged.length ? (
                <Verdict tone={bad ? (bad / judged.length >= 0.3 ? "bad" : "warn") : "good"}>{bad ? `${bad} of ${judged.length} pages have problems` : `All ${judged.length} pages work`}</Verdict>
              ) : (
                <Verdict tone="none">Not checked</Verdict>
              )
            }
            detail={data.pagesNotVisited ? `${data.pagesNotVisited} more pages were not visited (limit reached).` : undefined}
          />
          <Row
            icon={Wallet}
            label="Connect wallet"
            verdict={<Verdict tone={walletVerdict[0]}>{walletVerdict[1]}</Verdict>}
            detail={
              w?.found ? (
                <>
                  Clicked “{w.buttonLabel}”{w.walletOptions.length ? `; picker offered ${w.walletOptions.filter((o) => !TEST_WALLET_NAME.test(o)).join(", ")}` : ""}.
                  {w.signatureRequested && " Asked to sign a message (declined by the test wallet)."}
                </>
              ) : undefined
            }
          />
          <Row
            icon={KeyRound}
            label="Sign in with Google"
            verdict={<Verdict tone={googleVerdict[0]}>{googleVerdict[1]}</Verdict>}
            detail={g?.error ?? (g?.found && g.via === "script" ? "Google Identity script found, but no button to test." : undefined)}
          />
          <Row
            icon={KeyRound}
            label="Other sign-in"
            verdict={
              <span className="text-sm">
                {[logins?.emailPassword ? "Email & password" : null, ...(logins?.others ?? [])].filter(Boolean).join(", ") || <span className="text-muted-foreground">None found</span>}
              </span>
            }
          />
        </div>
      </div>

      {shots.length > 0 && (
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          {shots.map(({ s, label }) => (
            <figure key={s} className="overflow-hidden rounded-3xl border border-border bg-card">
              {/* eslint-disable-next-line @next/next/no-img-element -- authenticated API image */}
              <img src={viewUrl(s)} alt={label} loading="lazy" className="aspect-[1366/900] w-full object-cover object-top" />
              <figcaption className="px-3 py-2 text-xs text-muted-foreground">{label}</figcaption>
            </figure>
          ))}
        </div>
      )}
      <p className="mt-4 text-[11px] text-muted-foreground">
        Sign-in is tested in an isolated browser with a test wallet that has no funds and refuses every signature and transaction.
      </p>
    </section>
  );
}
