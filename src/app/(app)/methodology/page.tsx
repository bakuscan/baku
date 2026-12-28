import type { Metadata } from "next";

import { PageHeader } from "@/components/common/page-header";
import { VerdictPill } from "@/components/common/status";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  CATEGORIES,
  SCORE_BANDS,
  SCORING_VERSION,
  SUB_SCORES,
  VERDICT_DESCRIPTIONS,
  VERDICT_RULES,
  type Verdict,
} from "@/lib/scoring/methodology";

export const metadata: Metadata = { title: "Methodology" };

const PRINCIPLES = [
  ["Missing data is not a negative finding", "Unmeasured categories are excluded from the score and lower coverage and confidence instead."],
  ["Evidence counts once", "If two components rely on the same evidence, the later one is excluded as double-counted."],
  ["Coverage and confidence are separate", "Coverage is how much of the weighted methodology had data. Confidence is how reliable that data was, discounted by gaps."],
  ["Severe verdicts need evidence", "SCAM requires verified, high-confidence critical findings. LARP and REAL need minimum coverage and confidence."],
  ["Automated scans are not audits", "Security results are labelled as verified findings, automated heuristics or unverified claims."],
  ["Marketing is not verification", "A project's own website and posts never count as independent confirmation of its claims."],
] as const;

export default function MethodologyPage() {
  return (
    <div className="mx-auto max-w-[1400px] space-y-3.5">
      <PageHeader
        eyebrow={`Scoring v${SCORING_VERSION}`}
        title="Methodology"
        description="Scores are analytical indicators built from collected evidence. They are not investment advice or a guarantee of safety."
      />

      <Card>
        <CardHeader>
          <CardTitle>Principles</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-5 sm:grid-cols-2">
            {PRINCIPLES.map(([title, body]) => (
              <div key={title}>
                <dt className="text-sm font-medium">{title}</dt>
                <dd className="mt-1 text-sm text-muted-foreground">{body}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Overall score categories</CardTitle>
          <CardDescription>Weights are renormalized across categories that have data.</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Category</TableHead>
                <TableHead className="text-right">Weight</TableHead>
                <TableHead>What is measured</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {CATEGORIES.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-medium whitespace-nowrap">{c.label}</TableCell>
                  <TableCell className="text-right tabular">{c.weight}%</TableCell>
                  <TableCell className="min-w-72 whitespace-normal text-muted-foreground">{c.description}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="grid gap-3.5 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Score labels</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border">
              {SCORE_BANDS.map((b, i) => (
                <li key={b.label} className="flex justify-between py-2 text-sm">
                  <span>{b.label}</span>
                  <span className="text-muted-foreground tabular">
                    {b.min}–{i === 0 ? 100 : SCORE_BANDS[i - 1].min - 1}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Sub-scores</CardTitle>
            <CardDescription>Shown alongside the overall score; built from specific components.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border">
              {SUB_SCORES.map((s) => (
                <li key={s.id} className="py-2 text-sm">
                  <div>{s.label}</div>
                  <div className="text-xs text-muted-foreground">
                    {s.select
                      .map((sel) => {
                        const cat = CATEGORIES.find((c) => c.id === sel.category)!.label;
                        return sel.componentPrefix ? `${cat} (${sel.componentPrefix.replace(/\.$/, "")} signals)` : cat;
                      })
                      .join(" + ")}
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Verdicts</CardTitle>
          <CardDescription>
            Any verdict requires ≥{VERDICT_RULES.minCoverageForAnyVerdict * 100}% coverage and ≥
            {VERDICT_RULES.minConfidenceForAnyVerdict * 100}% confidence; otherwise the result is UNCLEAR.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-border">
            {(Object.entries(VERDICT_DESCRIPTIONS) as [Verdict, string][]).map(([v, d]) => (
              <li key={v} className="flex flex-col gap-1.5 py-2.5 sm:flex-row sm:items-center sm:gap-4">
                <div className="w-32 shrink-0">
                  <VerdictPill verdict={v} />
                </div>
                <span className="text-sm text-muted-foreground">{d}</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
