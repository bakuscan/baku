import type { CSSProperties } from "react";
import { Info } from "lucide-react";

import type { ScoreResult } from "@/lib/scoring/engine";
import { cn } from "@/lib/utils";

export function scoreTone(score: number | null): string {
  if (score === null) return "text-unavailable";
  if (score >= 75) return "text-success";
  if (score >= 60) return "text-info";
  if (score >= 40) return "text-warning";
  return "text-critical";
}

function barTone(score: number | null): string {
  if (score === null) return "bg-unavailable/40";
  if (score >= 75) return "bg-success";
  if (score >= 60) return "bg-info";
  if (score >= 40) return "bg-warning";
  return "bg-critical";
}

/** Hero number: a round vessel with the ink standing at the score. A missing score renders as "—", never 0. */
export function ScoreRing({ score, label }: { score: number | null; label: string | null }) {
  return (
    <div
      className={cn("dark relative isolate grid size-36 shrink-0 place-items-center overflow-hidden rounded-full bg-[#08070a] inset-ring-2 inset-ring-current", scoreTone(score))}
      role="img"
      aria-label={score === null ? "No score" : `Overall score ${score} of 100, ${label}`}
    >
      {score !== null && (
        <div className="ink-level is-small" style={{ "--level": `${score}%`, "--ink": "color-mix(in srgb, currentColor 48%, #08070a)" } as CSSProperties} />
      )}
      <div className="flex flex-col items-center">
        <span className="text-5xl leading-none font-bold tracking-tight text-foreground tabular">{score === null ? "—" : Math.round(score)}</span>
        <span className="mt-1.5 text-xs text-foreground">{label ?? "Not scored"}</span>
      </div>
    </div>
  );
}

export function Meter({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-xs">
        <span className="flex items-center gap-1 text-muted-foreground" title={hint}>
          {label} <Info className="size-3" aria-hidden />
        </span>
        <span className="font-medium tabular">{Math.round(value * 100)}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="meter" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(2, value * 100)}%` }} />
      </div>
    </div>
  );
}

export function SubScores({ score }: { score: ScoreResult }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {score.subScores.map((s) => (
        <div key={s.id} className="rounded-3xl border border-border bg-card px-3 py-3">
          <div className="text-[11px] text-muted-foreground">{s.label}</div>
          <div className={cn("mt-1 text-2xl font-semibold tabular", scoreTone(s.score))}>{s.score === null ? "—" : Math.round(s.score)}</div>
          <div className="text-[10px] text-muted-foreground">{s.score === null ? "no data" : `${s.componentIds.length} signals`}</div>
        </div>
      ))}
    </div>
  );
}

export function CategoryBreakdown({ score, evidenceAnchor }: { score: ScoreResult; evidenceAnchor: (id: string) => string }) {
  return (
    <div className="divide-y divide-border">
      {score.categories.map((c) => (
        <details key={c.id} className="group py-3">
          <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
            <div className="w-40 shrink-0 text-sm sm:w-56">
              {c.label}
              <span className="ml-1.5 text-[11px] text-muted-foreground">{c.weight}%</span>
            </div>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
              {c.score !== null && <div className={cn("h-full rounded-full", barTone(c.score))} style={{ width: `${Math.max(2, c.score)}%` }} />}
            </div>
            <div className={cn("w-10 text-right text-sm font-semibold tabular", scoreTone(c.score))}>{c.score === null ? "—" : Math.round(c.score)}</div>
            <div className="hidden w-24 text-right text-[11px] text-muted-foreground sm:block">{Math.round(c.coverage * 100)}% coverage</div>
          </summary>
          <div className="mt-3 ml-0 space-y-1.5 sm:ml-56">
            {c.components.length === 0 && <p className="text-xs text-muted-foreground">No signals were collected for this category. It is excluded from the overall score.</p>}
            {c.components.map((x) => (
              <div key={x.id} className="flex items-start gap-3 rounded-lg bg-muted/40 px-3 py-2 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{x.label}</div>
                  {x.explanation && <div className="text-muted-foreground">{x.explanation}</div>}
                  {!x.included && <div className="text-warning">Excluded: {x.exclusionReason === "double-counted" ? "evidence already counted elsewhere" : "data unavailable"}</div>}
                  {x.evidenceIds.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {x.evidenceIds.slice(0, 4).map((e) => (
                        <a key={e} href={evidenceAnchor(e)} className="rounded bg-background px-1.5 py-0.5 font-mono text-[10px] text-primary hover:underline">
                          evidence
                        </a>
                      ))}
                    </div>
                  )}
                </div>
                <div className="text-right">
                  <div className={cn("font-semibold tabular", scoreTone(x.score))}>{x.score === null ? "—" : Math.round(x.score)}</div>
                  <div className="text-[10px] text-muted-foreground">conf {Math.round(x.confidence * 100)}%</div>
                </div>
              </div>
            ))}
          </div>
        </details>
      ))}
    </div>
  );
}
