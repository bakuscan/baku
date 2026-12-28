import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { GitCompare } from "lucide-react";

import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { VerdictPill } from "@/components/common/status";
import { scoreTone } from "@/components/report/score";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/auth/server";
import { getReportBundle, listInvestigations } from "@/lib/investigation/service";
import type { Verdict } from "@/lib/scoring/methodology";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Compare" };

function Cell({ v, pct = false }: { v: number | null; pct?: boolean }) {
  if (v === null) return <span className="text-unavailable">—</span>;
  return <span className={cn("font-semibold tabular", pct ? "" : scoreTone(v))}>{pct ? `${Math.round(v * 100)}%` : Math.round(v)}</span>;
}

function Row({ label, cells }: { label: string; cells: React.ReactNode[] }) {
  return (
    <tr className="border-b border-border/60">
      <td className="p-3 text-xs text-muted-foreground">{label}</td>
      {cells.map((c, i) => (
        <td key={i} className="p-3">
          {c}
        </td>
      ))}
    </tr>
  );
}

async function Compare({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const user = await requireUser("/compare");
  const completed = await listInvestigations(user, { status: "completed", limit: 100 });
  const selected = (Array.isArray(sp.ids) ? sp.ids : typeof sp.ids === "string" ? sp.ids.split(",") : []).slice(0, 4);

  if (completed.length < 2) {
    return (
      <EmptyState
        icon={GitCompare}
        title="Nothing to compare yet"
        description="Comparison needs at least two completed investigations."
        action={
          <Button asChild size="sm">
            <Link href="/scan">Start an investigation</Link>
          </Button>
        }
      />
    );
  }

  const bundles = (await Promise.all(selected.map((id) => getReportBundle(user, id)))).filter((b) => b?.score);

  return (
    <div className="space-y-6">
      <form className="rounded-3xl border border-border bg-card p-4">
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Select up to 4 completed investigations</legend>
          <div className="grid max-h-64 gap-1.5 overflow-y-auto sm:grid-cols-2">
            {completed.map((r) => (
              <label key={r.id} className="flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-muted/40">
                <input type="checkbox" name="ids" value={r.id} defaultChecked={selected.includes(r.id)} className="accent-[var(--primary)]" />
                <span className="truncate font-mono text-xs">{r.target_normalized}</span>
                <span className={cn("ml-auto text-xs tabular", scoreTone(r.overall_score === null ? null : Number(r.overall_score)))}>{r.overall_score === null ? "—" : Math.round(Number(r.overall_score))}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <Button type="submit" size="sm" className="mt-3">
          Compare
        </Button>
      </form>

      {bundles.length >= 2 && (
        <div className="overflow-x-auto rounded-3xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className="p-3 text-left text-xs font-medium text-muted-foreground">Metric</th>
                {bundles.map((b) => (
                  <th key={b!.investigation.id} className="p-3 text-left align-bottom">
                    <Link href={`/report/${b!.investigation.id}`} className="block max-w-56 truncate font-mono text-xs hover:text-primary">
                      {b!.investigation.target_normalized}
                    </Link>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-border/60">
                <td className="p-3 text-xs text-muted-foreground">Verdict</td>
                {bundles.map((b) => (
                  <td key={b!.investigation.id} className="p-3">
                    <VerdictPill verdict={b!.score!.verdict as Verdict} />
                  </td>
                ))}
              </tr>
              <Row label="Overall score" cells={bundles.map((b) => <Cell key={b!.investigation.id} v={b!.score!.overall} />)} />
              <Row label="Coverage" cells={bundles.map((b) => <Cell key={b!.investigation.id} v={b!.score!.coverage} pct />)} />
              <Row label="Confidence" cells={bundles.map((b) => <Cell key={b!.investigation.id} v={b!.score!.confidence} pct />)} />
              {bundles[0]!.score!.categories.map((c, i) => (
                <tr key={c.id} className="border-b border-border/60">
                  <td className="p-3 text-xs text-muted-foreground">
                    {c.label} <span className="text-[10px]">({c.weight}%)</span>
                  </td>
                  {bundles.map((b) => (
                    <td key={b!.investigation.id} className="p-3">
                      <Cell v={b!.score!.categories[i].score} />
                    </td>
                  ))}
                </tr>
              ))}
              {bundles[0]!.score!.subScores.map((s, i) => (
                <tr key={s.id} className="border-b border-border/60">
                  <td className="p-3 text-xs text-muted-foreground">{s.label}</td>
                  {bundles.map((b) => (
                    <td key={b!.investigation.id} className="p-3">
                      <Cell v={b!.score!.subScores[i].score} />
                    </td>
                  ))}
                </tr>
              ))}
              <tr>
                <td className="p-3 text-xs text-muted-foreground">Critical / high findings</td>
                {bundles.map((b) => (
                  <td key={b!.investigation.id} className="p-3 tabular">
                    {b!.findings.filter((f) => f.severity === "critical" || f.severity === "high").length}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
          <p className="border-t border-border p-3 text-xs text-muted-foreground">“—” means no data for that category; scores are only comparable where both sides have data.</p>
        </div>
      )}
    </div>
  );
}

export default function Page({ searchParams }: PageProps<"/compare">) {
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title="Compare" description="Put completed investigations side by side, category by category, with coverage shown for each." />
      <Suspense fallback={<Skeleton className="h-96 rounded-3xl" />}>
        <Compare searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
