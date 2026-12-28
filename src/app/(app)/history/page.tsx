import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Clock } from "lucide-react";

import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { InvestigationTable } from "@/components/investigations/investigation-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/auth/server";
import { listInvestigations, type InvestigationStatus } from "@/lib/investigation/service";

export const metadata: Metadata = { title: "History" };

const STATUSES: InvestigationStatus[] = ["completed", "running", "queued", "failed", "cancelled"];

async function History({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const user = await requireUser("/history");
  const status = typeof sp.status === "string" && STATUSES.includes(sp.status as InvestigationStatus) ? (sp.status as InvestigationStatus) : undefined;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const rows = await listInvestigations(user, { status, query: q || undefined, limit: 200 });

  return (
    <>
      <form className="mb-3.5 flex flex-col gap-2 sm:flex-row" role="search">
        <Input name="q" defaultValue={q} placeholder="Filter by target…" aria-label="Filter by target" className="sm:max-w-xs" />
        <select name="status" defaultValue={status ?? ""} aria-label="Status" className="h-10 rounded-xl border border-input bg-card px-3 text-sm">
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <Button type="submit" variant="outline" className="h-10 px-4">
          Apply
        </Button>
      </form>
      {rows.length === 0 ? (
        <EmptyState
          icon={Clock}
          title={q || status ? "No matching investigations" : "No investigations yet"}
          description={q || status ? "Try a different filter." : "Investigations you run appear here with their verdict, score and coverage."}
          action={
            <Button asChild size="sm">
              <Link href="/scan">Start an investigation</Link>
            </Button>
          }
        />
      ) : (
        <div className="pane rounded-3xl p-4 sm:p-6">
          <InvestigationTable rows={rows} />
        </div>
      )}
    </>
  );
}

export default function Page({ searchParams }: PageProps<"/history">) {
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title="History" description="Every investigation you've run. Reports are kept for your plan's retention period." />
      <Suspense fallback={<Skeleton className="h-96 rounded-3xl" />}>
        <History searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
