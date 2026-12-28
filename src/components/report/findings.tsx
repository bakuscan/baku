import { ExternalLink } from "lucide-react";

import { Pill, SeverityPill } from "@/components/common/status";
import type { ReportBundle } from "@/lib/investigation/service";
import type { FindingSeverity } from "@/lib/scoring/engine";

type Finding = ReportBundle["findings"][number];
type Evidence = ReportBundle["evidence"][number];

const STATUS_LABEL = { verified: "Verified", heuristic: "Automated heuristic", unverified: "Unverified" } as const;
const STATUS_TONE = { verified: "success", heuristic: "warning", unverified: "unavailable" } as const;

export function FindingCard({ f, evidence }: { f: Finding; evidence: Map<string, Evidence> }) {
  const sources = f.evidence_ids.map((id) => evidence.get(id)).filter((e): e is Evidence => Boolean(e));
  return (
    <article className="rounded-3xl border border-border bg-card p-4 break-inside-avoid">
      <div className="flex flex-wrap items-center gap-2">
        <SeverityPill severity={f.severity as FindingSeverity} />
        <Pill tone={STATUS_TONE[f.status as keyof typeof STATUS_TONE] ?? "unavailable"}>{STATUS_LABEL[f.status as keyof typeof STATUS_LABEL] ?? f.status}</Pill>
        <span className="text-[11px] text-muted-foreground tabular">confidence {Math.round(Number(f.confidence) * 100)}%</span>
        <span className="ml-auto text-[11px] text-muted-foreground">{f.module.replace("_", " ")}</span>
      </div>
      <h4 className="mt-2 text-sm font-medium text-pretty">{f.title}</h4>
      <p className="mt-1 text-sm text-muted-foreground text-pretty break-words">{f.explanation}</p>
      {f.recommendation && <p className="mt-2 text-sm">→ {f.recommendation}</p>}
      {sources.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-2 text-[11px] text-muted-foreground">
          {sources.slice(0, 4).map((e) => (
            <a key={e.id} href={`#ev-${e.id}`} className="hover:text-foreground hover:underline">
              Source: {e.source_name}
            </a>
          ))}
          <time dateTime={f.created_at}>{new Date(f.created_at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</time>
        </div>
      )}
    </article>
  );
}

export function FindingList({ findings, evidence, empty }: { findings: Finding[]; evidence: Map<string, Evidence>; empty: string }) {
  if (!findings.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {findings.map((f) => (
        <FindingCard key={f.id} f={f} evidence={evidence} />
      ))}
    </div>
  );
}

export function EvidenceTable({ evidence }: { evidence: Evidence[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead className="text-muted-foreground">
          <tr className="border-b border-border">
            <th className="py-2 pr-3 font-medium">Evidence</th>
            <th className="py-2 pr-3 font-medium">Source</th>
            <th className="py-2 pr-3 font-medium">Module</th>
            <th className="py-2 font-medium">Captured</th>
          </tr>
        </thead>
        <tbody>
          {evidence.map((e) => (
            <tr key={e.id} id={`ev-${e.id}`} className="scroll-mt-24 border-b border-border/60 align-top target:bg-primary/10">
              <td className="py-2 pr-3">
                <div className="font-medium">{e.title}</div>
                {e.excerpt && <div className="mt-0.5 line-clamp-2 text-muted-foreground">{e.excerpt}</div>}
              </td>
              <td className="py-2 pr-3 whitespace-nowrap">
                {e.source_url && /^https?:\/\//.test(e.source_url) ? (
                  <a href={e.source_url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-primary hover:underline">
                    {e.source_name} <ExternalLink className="size-3" />
                  </a>
                ) : (
                  e.source_name
                )}
              </td>
              <td className="py-2 pr-3 whitespace-nowrap text-muted-foreground">{e.module.replace("_", " ")}</td>
              <td className="py-2 whitespace-nowrap text-muted-foreground tabular">{new Date(e.captured_at).toLocaleString("en-US", { dateStyle: "short", timeStyle: "short" })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
