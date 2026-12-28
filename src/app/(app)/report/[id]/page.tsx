import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Fragment, Suspense } from "react";
import { FlaskConical, Info } from "lucide-react";

import type { ReplayAction, ReplayLink } from "@/components/common/click-replay";
import { SitePreview } from "@/components/common/site-preview";
import { SiteProfileCard, type SiteProfileData } from "@/components/report/site-profile";
import { VerdictPill } from "@/components/common/status";
import { EvidenceTable, FindingList } from "@/components/report/findings";
import { ReportActions } from "@/components/report/report-actions";
import { CategoryBreakdown, Meter, ScoreRing, SubScores } from "@/components/report/score";
import {
  ClaimsSection,
  CommunitySection,
  CorrelationSection,
  GithubSection,
  HoldersSection,
  ModuleStatus,
  Section,
  SecuritySection,
  TokenSection,
  WalletsSection,
  WebsiteSection,
  XSection,
  moduleLabel,
} from "@/components/report/sections";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getCurrentUser } from "@/lib/auth/server";
import { getReportBundle, getSharedReport, type ReportBundle } from "@/lib/investigation/service";
import { CATEGORIES, SCORING_VERSION, VERDICT_DESCRIPTIONS, type Verdict } from "@/lib/scoring/methodology";

export const metadata: Metadata = { title: "Investigation report", robots: { index: false, follow: false } };


async function load(params: Promise<{ id: string }>, searchParams: Promise<Record<string, string | string[] | undefined>>) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const token = typeof sp.token === "string" ? sp.token : null;
  if (token) {
    const bundle = await getSharedReport(id, token);
    return { bundle, token, owner: false, print: sp.print === "1" };
  }
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/report/${id}`)}`);
  return { bundle: await getReportBundle(user, id), token: null, owner: true, print: sp.print === "1" };
}

async function Report({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { bundle, token, owner } = await load(params, searchParams);
  if (!bundle) notFound();
  const inv = bundle.investigation;
  if (inv.status !== "completed") {
    if (owner && (inv.status === "queued" || inv.status === "running")) redirect(`/scan/${inv.id}`);
    return <NotCompleted bundle={bundle} />;
  }
  const result = bundle.result!;
  const score = bundle.score!;
  const evidence = new Map(bundle.evidence.map((e) => [e.id, e]));
  const negatives = bundle.findings.filter((f) => ["critical", "high", "medium"].includes(f.severity));
  const minor = bundle.findings.filter((f) => ["low", "info"].includes(f.severity));
  const positives = bundle.findings.filter((f) => f.severity === "positive");
  const tq = token ? `?token=${encodeURIComponent(token)}` : "";
  const mods = result.modules;
  const site = mods.website?.data as
    | {
        hasScreenshot?: boolean;
        finalUrl?: string;
        controls?: ReplayAction[];
        pages?: { url: string; shot?: number; ok?: boolean; controls?: ReplayAction[]; linkBoxes?: ReplayLink[] }[];
      }
    | null
    | undefined;
  const shotBase = `/api/investigations/${inv.id}/screenshot`;
  const mobileShot = token ? `${shotBase}?view=mobile&token=${encodeURIComponent(token)}` : `${shotBase}?view=mobile`;
  const tour = (site?.pages ?? [])
    .filter((p) => p.shot && p.shot > 0)
    .map((p) => ({ url: p.url, ok: p.ok, actions: p.controls ?? [], links: p.linkBoxes ?? [], src: `${shotBase}?page=${p.shot}${token ? `&token=${encodeURIComponent(token)}` : ""}` }));
  const homePage = site?.pages?.find((p) => p.shot === 0);

  const moduleSections = [
    {
      id: "website",
      label: "Website",
      m: mods.website,
      node: <WebsiteSection id="website" m={mods.website} shotUrl={(n) => `${shotBase}?page=${n}${token ? `&token=${encodeURIComponent(token)}` : ""}`} />,
    },
    { id: "x", label: "X", m: mods.social_x, node: <XSection id="x" m={mods.social_x} /> },
    { id: "github", label: "GitHub", m: mods.github, node: <GithubSection id="github" m={mods.github} /> },
    { id: "token", label: "Token & market", m: mods.token, node: <TokenSection id="token" m={mods.token} /> },
    { id: "holders", label: "Holders", m: mods.token, node: <HoldersSection id="holders" m={mods.token} /> },
    { id: "security", label: "Contract security", m: mods.contract_security, node: <SecuritySection id="security" m={mods.contract_security} /> },
    { id: "wallets", label: "Developer wallets", m: mods.developer_wallets, node: <WalletsSection id="wallets" m={mods.developer_wallets} /> },
    { id: "community", label: "Community", m: mods.community, node: <CommunitySection id="community" m={mods.community} /> },
    { id: "claims", label: "Claims", m: mods.claims, node: <ClaimsSection id="claims" m={mods.claims} /> },
    { id: "correlation", label: "Correlation", m: mods.correlation, node: <CorrelationSection id="correlation" m={mods.correlation} graph={result.graph} /> },
  ].map((x) => ({ ...x, hasData: Boolean(x.m?.data) }));
  const notAssessed = moduleSections.filter((x) => !x.hasData && x.id !== "holders");
  const nav: [string, string][] = [
    ["overview", "Overview"],
    ...(mods.website?.data ? [["about-site", "About site"] as [string, string]] : []),
    ["breakdown", "Score breakdown"],
    ["flags", "Findings"],
    ...moduleSections.filter((x) => x.hasData).map((x) => [x.id, x.label] as [string, string]),
    ...(notAssessed.length ? [["not-assessed", "Not assessed"] as [string, string]] : []),
    ["evidence", "Evidence"],
    ["timeline", "Timeline"],
    ["methodology", "Methodology"],
  ];

  return (
    <article className="space-y-3.5">
      {result.testData && (
        <div role="alert" className="flex items-center gap-3 rounded-xl border-2 border-warning bg-warning/10 px-4 py-3 text-sm text-warning">
          <FlaskConical className="size-5 shrink-0" />
          <span>
            <strong>TEST DATA.</strong> This report was produced from mock provider fixtures for development and testing. It does not describe a real project.
          </span>
        </div>
      )}

      <header className="pane flex flex-col gap-5 rounded-[28px] p-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="mb-2 font-pixel text-xs text-primary">Investigation report</div>
          <h1 className="text-3xl leading-tight font-bold tracking-tight break-all">{inv.target_normalized}</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Generated {new Date(bundle.report?.generated_at ?? inv.completed_at!).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })} · {result.requestCount} data requests · {(result.durationMs / 1000).toFixed(0)}s · scoring v{SCORING_VERSION}
          </p>
        </div>
        <ReportActions id={inv.id} shareToken={owner ? bundle.report?.share_token ?? null : token} owner={owner} />
      </header>

      <div id="overview" className="grid scroll-mt-20 gap-3.5 xl:grid-cols-12">
        <h2 className="sr-only">Overview</h2>
        {site?.hasScreenshot && (
          <SitePreview className="xl:col-span-8" src={`${shotBase}${tq}`} mobileSrc={mobileShot} url={site.finalUrl ?? inv.target_normalized} actions={site.controls ?? []} links={homePage?.linkBoxes ?? []} tour={tour} />
        )}
        <div className={site?.hasScreenshot ? "surface flex flex-col justify-between gap-6 p-6 xl:col-span-4" : "surface flex flex-col gap-6 p-6 md:flex-row md:items-center xl:col-span-12"}>
          <div className="flex items-center gap-5">
            <ScoreRing score={score.overall} label={score.label} />
            <div className="min-w-0 space-y-2">
              <VerdictPill verdict={score.verdict as Verdict} />
              <p className="text-sm text-muted-foreground text-pretty">{VERDICT_DESCRIPTIONS[score.verdict as Verdict]}</p>
            </div>
          </div>
          <div className="min-w-0 flex-1 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
              <Meter label="Data coverage" value={score.coverage} hint="Share of the weighted methodology for which data was collected." />
              <Meter label="Confidence" value={score.confidence} hint="Reliability of the collected data, discounted by gaps in coverage." />
            </div>
            <dl className="grid grid-cols-2 gap-2 border-t border-border pt-4">
              {[
                ["Red flags", negatives.length, negatives.length ? "text-critical" : ""],
                ["Positive signals", positives.length, positives.length ? "text-success" : ""],
                ["Checks with data", `${moduleSections.filter((x) => x.hasData && x.id !== "holders").length}/${moduleSections.length - 1}`, ""],
                ["Evidence items", bundle.evidence.length, ""],
              ].map(([label, value, tone]) => (
                <div key={label as string} className="rounded-lg bg-muted/50 px-3 py-2">
                  <dt className="text-[11px] text-muted-foreground">{label}</dt>
                  <dd className={`text-lg font-semibold tabular ${tone}`}>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>

      {mods.website?.data ? (
        <SiteProfileCard data={mods.website.data as SiteProfileData} viewUrl={(v) => `${shotBase}?view=${v}${token ? `&token=${encodeURIComponent(token)}` : ""}`} />
      ) : null}

      <nav aria-label="Report sections" className="flex gap-1.5 overflow-x-auto pb-1 print:hidden">
        {nav.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="pill">
            {label}
          </a>
        ))}
      </nav>

      <Section id="breakdown" title="Summary & score breakdown">
        {bundle.report?.summary && (
          <div className="mb-6 rounded-xl bg-muted/50 p-4">
            <h3 className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              Summary {result.summarySource === "llm" ? "(AI-written from computed results)" : ""}
            </h3>
            <p className="text-sm leading-relaxed text-pretty">{bundle.report.summary}</p>
          </div>
        )}
        {result.candidates && result.candidates.length > 1 && (
          <div className="mt-4 rounded-lg border border-warning/40 px-4 py-3 text-xs">
            <p className="font-medium text-warning">The input matched several tokens; the highest-liquidity match was analysed.</p>
            <ul className="mt-1 text-muted-foreground">
              {result.candidates.map((c) => (
                <li key={`${c.chainId}:${c.address}`}>
                  {c.label} · {c.chainId} · <span className="font-mono">{c.address}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="mt-6">
          <SubScores score={score} />
        </div>
        <div className="mt-6">
          <p className="mb-2 text-xs text-muted-foreground">Expand a category to see each signal, its weight, confidence and evidence.</p>
          <CategoryBreakdown score={score} evidenceAnchor={(e) => `#ev-${e}`} />
        </div>
      </Section>

      <div id="flags" className="grid scroll-mt-20 items-start gap-6 lg:grid-cols-2">
      <Section id="red-flags" title={`Red flags (${negatives.length})`}>
        <FindingList findings={negatives} evidence={evidence} empty="No critical, high or medium findings. This reflects only what could be checked." />
        {minor.length > 0 && (
          <details className="mt-4">
            <summary className="cursor-pointer text-sm text-muted-foreground">Minor & informational findings ({minor.length})</summary>
            <div className="mt-3">
              <FindingList findings={minor} evidence={evidence} empty="" />
            </div>
          </details>
        )}
      </Section>

      <Section id="positives" title={`Positive indicators (${positives.length})`}>
        <FindingList findings={positives} evidence={evidence} empty="No positive indicators were recorded." />
      </Section>
      </div>

      {moduleSections.filter((x) => x.hasData).map((x) => (
        <Fragment key={x.id}>{x.node}</Fragment>
      ))}

      {notAssessed.length > 0 && (
        <Section id="not-assessed" title={`Not assessed (${notAssessed.length})`}>
          <p className="mb-4 text-sm text-muted-foreground">
            These checks did not apply or had no data. Missing data is excluded from scoring; it lowers coverage, not the score.
          </p>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {notAssessed.map((x) => (
              <li key={x.id} className="rounded-lg border border-dashed border-border px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">{x.label}</span>
                  <ModuleStatus m={x.m} />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{x.m?.summary ?? "Not applicable to this target."}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section id="evidence" title={`Evidence references (${bundle.evidence.length})`}>
        <EvidenceTable evidence={bundle.evidence} />
      </Section>

      <Section id="timeline" title="Investigation timeline">
        <ol className="space-y-1 text-xs">
          {bundle.steps
            .filter((s) => s.stage !== "activity")
            .map((s) => (
              <li key={s.seq} className="flex gap-3">
                <time className="w-20 shrink-0 text-muted-foreground tabular">{new Date(s.started_at).toLocaleTimeString("en-US", { hour12: false })}</time>
                <span className="w-44 shrink-0">{s.stage}</span>
                <span className={s.status === "failed" ? "text-critical" : s.status === "skipped" ? "text-muted-foreground" : ""}>
                  {s.status}
                  {s.message ? ` — ${s.message}` : ""}
                </span>
              </li>
            ))}
        </ol>
      </Section>

      <Section id="methodology" title="Methodology & limitations">
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>
              The overall score is a weighted average of {CATEGORIES.length} categories ({CATEGORIES.map((c) => `${c.label} ${c.weight}%`).join(", ")}). Categories without data are excluded and lower coverage instead of the score. Each piece of evidence is counted once.
            </p>
            <p>Verdicts are gated by coverage and confidence; SCAM requires a verified, high-confidence critical finding corroborated by independent sources.</p>
            <p>
              Scores are analytical indicators, not investment advice or a guarantee of safety. Automated security checks are not a formal audit.{" "}
              <Link href="/methodology" className="text-primary hover:underline print:hidden">
                Full methodology
              </Link>
            </p>
          </div>
          <div>
            <h3 className="mb-2 text-xs font-medium text-muted-foreground">Limitations of this investigation</h3>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {[...new Set(result.limitations)].slice(0, 40).map((l) => (
                <li key={l}>• {l}</li>
              ))}
            </ul>
            <h3 className="mt-4 mb-2 text-xs font-medium text-muted-foreground">Recommended further investigation</h3>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {Object.values(mods)
                .filter((m) => m && (m.status === "skipped" || m.status === "failed" || m.status === "partial"))
                .map((m) => (
                  <li key={m!.module}>• {moduleLabel(m!.module)}: {m!.summary}</li>
                ))}
              {bundle.findings
                .filter((f) => f.recommendation)
                .slice(0, 5)
                .map((f) => (
                  <li key={f.id}>• {f.recommendation}</li>
                ))}
            </ul>
          </div>
        </div>
      </Section>
    </article>
  );
}

function NotCompleted({ bundle }: { bundle: ReportBundle }) {
  const inv = bundle.investigation;
  return (
    <div className="mx-auto max-w-lg py-16 text-center">
      <Info className="mx-auto mb-4 size-8 text-muted-foreground" />
      <h1 className="text-lg font-semibold">No report for this investigation</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        It {inv.status === "cancelled" ? "was cancelled" : "failed"} before a report could be produced.{inv.error ? ` ${inv.error}` : ""}
      </p>
      <Button asChild className="mt-6">
        <Link href={`/scan?target=${encodeURIComponent(inv.target_input)}`}>Run it again</Link>
      </Button>
    </div>
  );
}

export default function Page({ params, searchParams }: PageProps<"/report/[id]">) {
  return (
    <div className="mx-auto max-w-[1400px]">
      <Suspense
        fallback={
          <div aria-busy="true" aria-label="Loading report" className="space-y-6">
            <Skeleton className="h-8 w-96 max-w-full" />
            <Skeleton className="h-72 rounded-3xl" />
            <Skeleton className="h-48 rounded-3xl" />
          </div>
        }
      >
        <Report params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
