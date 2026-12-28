import Link from "next/link";

import { RelativeTime } from "@/components/common/relative-time";
import { Pill, VerdictPill } from "@/components/common/status";
import { scoreTone } from "@/components/report/score";
import type { InvestigationRow } from "@/lib/investigation/service";
import type { Verdict } from "@/lib/scoring/methodology";
import { TARGET_KIND_LABELS } from "@/lib/targets/classify";
import { cn } from "@/lib/utils";

export const STATUS_TONE = { queued: "unavailable", running: "info", completed: "success", failed: "critical", cancelled: "unavailable" } as const;

export function InvestigationTable({ rows }: { rows: InvestigationRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th className="py-2 pr-3 font-medium">Target</th>
            <th className="py-2 pr-3 font-medium">Type</th>
            <th className="py-2 pr-3 font-medium">Status</th>
            <th className="py-2 pr-3 font-medium">Verdict</th>
            <th className="py-2 pr-3 text-right font-medium">Score</th>
            <th className="py-2 pr-3 text-right font-medium">Coverage</th>
            <th className="py-2 text-right font-medium">Started</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const href = r.status === "completed" ? `/report/${r.id}` : `/scan/${r.id}`;
            const score = r.overall_score === null ? null : Number(r.overall_score);
            return (
              <tr key={r.id} className="border-b border-border/60 hover:bg-muted/30">
                <td className="max-w-72 py-3.5 pr-3">
                  <Link href={href} className="block truncate font-medium hover:text-primary">
                    {r.target_normalized}
                  </Link>
                </td>
                <td className="py-3.5 pr-3 text-xs whitespace-nowrap text-muted-foreground">{TARGET_KIND_LABELS[r.target_kind]}</td>
                <td className="py-3.5 pr-3">
                  <Pill tone={STATUS_TONE[r.status]}>{r.status === "running" ? `${r.progress}%` : r.status}</Pill>
                </td>
                <td className="py-3.5 pr-3">{r.verdict ? <VerdictPill verdict={r.verdict as Verdict} /> : <span className="text-xs text-muted-foreground">—</span>}</td>
                <td className={cn("py-3.5 pr-3 text-right font-semibold tabular", scoreTone(score))}>{score === null ? "—" : Math.round(score)}</td>
                <td className="py-3.5 pr-3 text-right text-xs text-muted-foreground tabular">{r.coverage === null ? "—" : `${Math.round(Number(r.coverage) * 100)}%`}</td>
                <td className="py-3.5 text-right text-xs whitespace-nowrap text-muted-foreground"><RelativeTime iso={r.created_at} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
