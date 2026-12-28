import { ExternalLink } from "lucide-react";

import { IntegrationStatusPill } from "@/components/common/status";
import { Skeleton } from "@/components/ui/skeleton";
import type { IntegrationCategory } from "@/lib/integrations/registry";
import { getIntegrationStates } from "@/lib/integrations/server";

const CATEGORY_LABELS: Record<IntegrationCategory, string> = {
  infrastructure: "Infrastructure",
  ai: "AI",
  social: "Social",
  code: "Code",
  market: "Market data",
  security: "Security",
  blockchain: "Blockchain",
};

export async function IntegrationList() {
  const states = await getIntegrationStates();
  return (
    <div className="divide-y divide-border overflow-hidden rounded-3xl border border-border bg-card">
      {states.map(({ definition: d, status, missingEnv, configuredOptionalEnv, live }) => (
        <div key={d.id} className="flex flex-col gap-3 bg-card px-4 py-3.5 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">{d.name}</span>
              <span className="text-[11px] text-muted-foreground">{CATEGORY_LABELS[d.category]}</span>
              <span className="text-[11px] text-muted-foreground">· Phase {d.phase}</span>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">{d.description}</p>
            {missingEnv.length > 0 && (
              <p className="mt-1.5 font-mono text-[11px] text-warning">Set: {missingEnv.join(", ")}</p>
            )}
            {live && (
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                Last observed {new Date(live.last_checked_at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}
                {live.latency_ms !== null && ` · ${live.latency_ms} ms`}
                {live.last_error && <span className="text-warning"> · {live.last_error}</span>}
              </p>
            )}
            {configuredOptionalEnv.length > 0 && (
              <p className="mt-1.5 font-mono text-[11px] text-muted-foreground">
                Optional set: {configuredOptionalEnv.join(", ")}
              </p>
            )}
          </div>
          <div className="flex items-center gap-3">
            <IntegrationStatusPill status={status} />
            <a
              href={d.docsUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="text-muted-foreground hover:text-foreground"
              aria-label={`${d.name} documentation`}
            >
              <ExternalLink className="size-4" />
            </a>
          </div>
        </div>
      ))}
    </div>
  );
}

export function IntegrationListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="divide-y divide-border overflow-hidden rounded-3xl border border-border bg-card">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 bg-card px-4 py-4">
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-3 w-80 max-w-full" />
          </div>
          <Skeleton className="h-6 w-28 rounded-full" />
        </div>
      ))}
    </div>
  );
}

export async function IntegrationSummary() {
  const states = await getIntegrationStates();
  const count = (pred: (s: (typeof states)[number]) => boolean) => states.filter(pred).length;
  const rows = [
    { label: "Connected", value: count((s) => s.status === "connected"), tone: "text-success" },
    { label: "Ready, not yet checked", value: count((s) => s.status === "configured" || s.status === "keyless"), tone: "text-info" },
    { label: "Missing credentials", value: count((s) => s.status === "missing_credentials"), tone: "text-warning" },
    { label: "Problems", value: count((s) => ["rate_limited", "unavailable", "error"].includes(s.status)), tone: "text-critical" },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3">
      {rows.map((r) => (
        <div key={r.label} className="rounded-lg bg-muted/50 px-3 py-2.5">
          <dt className="text-[11px] text-muted-foreground">{r.label}</dt>
          <dd className={`mt-0.5 text-xl font-semibold tabular ${r.tone}`}>{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}
