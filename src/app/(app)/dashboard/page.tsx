import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type CSSProperties, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, AtSign, ScanSearch } from "lucide-react";

import { InkCanvas } from "@/components/brand/ink-canvas";
import { VerdictPill } from "@/components/common/status";
import { CallCard } from "@/components/community/call-card";
import { LiveRefresh } from "@/components/community/live-refresh";
import { QuickScan } from "@/components/scan/quick-scan";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getCurrentUser } from "@/lib/auth/server";
import { listCommunityCalls } from "@/lib/community/bot";
import { botCredentials, botHandle } from "@/lib/community/x-auth";
import { listInvestigations, usageSummary } from "@/lib/investigation/service";
import { listAlerts } from "@/lib/monitoring/service";
import type { Verdict } from "@/lib/scoring/methodology";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Dashboard" };

const VERDICTS: Verdict[] = ["REAL", "LIKELY REAL", "PARTLY REAL", "LIKELY LARP", "LARP", "SCAM", "UNCLEAR"];

/** One panel of the desk. On wide screens the desk fills the window and long panels scroll on their own. */
function Panel({ title, href, action, aside, className, children }: { title: string; href?: string; action?: string; aside?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cn("pane flex min-h-0 min-w-0 flex-col rounded-[28px]", className)}>
      <div className="flex items-center justify-between gap-3 px-6 pt-6 pb-4">
        <h2 className="text-2xl font-bold tracking-tight">{title}</h2>
        {aside}
        {href && (
          <Button asChild variant="secondary" className="h-9 px-3.5">
            <Link href={href}>
              {action} <ArrowRight data-icon="inline-end" />
            </Link>
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 [scrollbar-width:none]">{children}</div>
    </section>
  );
}

/** The month's scans as a tank: the ink left is the scans left. */
async function Quota() {
  const user = await getCurrentUser();
  if (!user) {
    return (
      <div className="dark relative isolate mt-auto overflow-hidden rounded-3xl bg-[#08070a] p-6 inset-ring inset-ring-border">
        <div className="ink-level" style={{ "--level": "64%" } as CSSProperties} />
        <p className="text-xl font-bold tracking-tight">Free to start</p>
        <p className="mt-20 text-sm">Connect a wallet to run scans. One free signature, no gas.</p>
        <Button asChild className="mt-4 h-10 bg-foreground px-4 text-background hover:bg-foreground/85">
          <Link href="/login?next=%2Fdashboard">Connect wallet</Link>
        </Button>
      </div>
    );
  }
  const usage = await usageSummary(user);
  const limit = usage.limits.investigationsPerMonth;
  const left = limit === null ? null : Math.max(0, limit - usage.month);
  return (
    <div className="dark relative isolate mt-auto flex min-h-64 flex-col justify-between overflow-hidden rounded-3xl bg-[#08070a] p-6 inset-ring inset-ring-border">
      <div className="ink-level" style={{ "--level": `${limit === null ? 82 : Math.round(((left ?? 0) / Math.max(1, limit)) * 82)}%` } as CSSProperties} />
      <div>
        <div className="text-7xl leading-none font-bold tracking-tighter tabular">{left ?? "∞"}</div>
        <div className="mt-2 text-sm font-medium">scans left this month</div>
      </div>
      <dl className="grid grid-cols-2 gap-4">
        {[
          ["Used", limit === null ? String(usage.month) : `${usage.month} of ${limit}`],
          ["Running now", String(usage.active)],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="text-sm text-foreground/85">{k}</dt>
            <dd className="text-xl font-bold tabular">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** What people asked the bot on X, and what it answered. Public, so it shows before sign-in too. */
async function Community({ admin, className }: { admin: boolean; className?: string }) {
  const calls = await listCommunityCalls();
  const handle = botHandle();
  const live = botCredentials() !== null;
  return (
    <Panel
      title="Community"
      className={className}
      aside={
        live && (
          <Button asChild variant="secondary" className="h-9 px-3.5">
            <a href={`https://x.com/intent/post?text=${encodeURIComponent(`@${handle} `)}`} target="_blank" rel="noopener noreferrer">
              Tag @{handle} <ArrowUpRight data-icon="inline-end" />
            </a>
          </Button>
        )
      }
    >
      <LiveRefresh />
      {calls.length === 0 ? (
        <div className="flex min-h-72 flex-col justify-between gap-10 rounded-[20px] bg-popover p-6 inset-ring inset-ring-border xl:h-full">
          <AtSign className="size-6 text-primary" aria-hidden />
          <div>
            <h3 className="text-xl font-bold tracking-tight text-balance">{live ? "No calls yet. Be the first." : `@${handle} is not switched on yet`}</h3>
            <p className="mt-2 max-w-md text-muted-foreground text-pretty">
              {live ? "Tag" : "Once it is, tag"} @{handle} on X under a project&apos;s post, or with a link or contract. It scans the project, replies with the score, and the call shows up here.
            </p>
          </div>
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(300px,1fr))]">
          {calls.map((c) => (
            <CallCard key={c.id} call={c} admin={admin} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

async function Personal() {
  const user = await getCurrentUser();
  if (!user) return <Community admin={false} className="xl:col-span-2" />;
  const [recent, alerts] = await Promise.all([listInvestigations(user, { limit: 50 }), listAlerts(user, { unreadOnly: true, limit: 5 })]);
  const completed = recent.filter((r) => r.status === "completed");
  const counts = VERDICTS.map((v) => ({ v, n: completed.filter((r) => r.verdict === v).length })).filter((x) => x.n > 0);
  const max = Math.max(1, ...counts.map((c) => c.n));

  return (
    <>
      <Community admin={user.role === "admin"} />
      <div className="grid min-h-0 gap-3.5 md:grid-cols-2 xl:grid-cols-1 xl:grid-rows-2">
        <Panel title="Your verdicts" href="/history" action="History">
          {counts.length === 0 ? (
            <p className="text-sm text-muted-foreground">No finished scans yet.</p>
          ) : (
            <ul className="space-y-4">
              {counts.map(({ v, n }) => (
                <li key={v}>
                  <div className="mb-2 flex items-center justify-between">
                    <VerdictPill verdict={v} />
                    <span className="font-bold tabular">{n}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${(n / max) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Alerts" href="/alerts" action="All">
          {alerts.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing new.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {alerts.map((a) => (
                <li key={a.id} className="rounded-2xl bg-popover px-4 py-3 text-pretty inset-ring inset-ring-border">
                  {a.title}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}

export default function DashboardPage() {
  return (
    <div className="grid flex-1 gap-3.5 md:grid-cols-[minmax(0,1fr)_200px] xl:h-[calc(100dvh-100px)] xl:min-h-[640px] xl:flex-none xl:grid-cols-[400px_220px_minmax(0,1fr)_290px]">
      <section className="pane flex min-h-0 flex-col gap-4 overflow-y-auto rounded-[28px] p-6 max-md:rounded-t-none [scrollbar-width:none]">
        <h1 className="text-4xl leading-[1.1] font-bold tracking-tight text-balance">Investigate a project before you trust it</h1>
        <p className="text-muted-foreground text-pretty">Paste a link or contract. You get what was found, how sure it is, and what could not be checked.</p>
        <QuickScan placeholder="Link or contract" />
        <Suspense fallback={<Skeleton className="mt-auto h-64 rounded-3xl" />}>
          <Quota />
        </Suspense>
      </section>
      <section aria-label="Start a scan" className="dark relative overflow-hidden rounded-[28px] bg-[#08070a] max-md:order-first max-md:-mb-3.5 max-md:h-36 max-md:rounded-b-none">
        <InkCanvas />
        <Button asChild className="absolute top-6 left-6 h-11 bg-foreground px-4 font-bold text-background hover:bg-primary max-md:hidden">
          <Link href="/scan">
            <ScanSearch data-icon="inline-start" /> New scan
          </Link>
        </Button>
      </section>
      <div className="contents max-xl:*:md:col-span-2">
        <Suspense fallback={<Skeleton className="min-h-96 rounded-[28px] xl:col-span-2" />}>
          <Personal />
        </Suspense>
      </div>
    </div>
  );
}
