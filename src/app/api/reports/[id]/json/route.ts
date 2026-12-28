import { reportFor } from "@/lib/http/route-helpers";
import { SCORING_VERSION } from "@/lib/scoring/methodology";

export async function GET(request: Request, ctx: RouteContext<"/api/reports/[id]/json">) {
  const { id } = await ctx.params;
  const bundle = await reportFor(request, id);
  if (!bundle || bundle.investigation.status !== "completed") return new Response("Not found", { status: 404 });
  const { user_id: _owner, ...investigation } = bundle.investigation;
  void _owner;
  const body = {
    schema: "webaudit.report/v1",
    scoringVersion: SCORING_VERSION,
    generatedAt: bundle.report?.generated_at ?? null,
    disclaimer: "Automated analytical indicators, not investment advice or a guarantee.",
    testData: bundle.result?.testData ?? false,
    investigation,
    summary: bundle.report?.summary ?? null,
    score: bundle.score,
    findings: bundle.findings,
    evidence: bundle.evidence,
    identityGraph: bundle.result?.graph ?? null,
    modules: bundle.result?.modules ?? null,
    limitations: bundle.result?.limitations ?? [],
    timeline: bundle.steps,
  };
  return new Response(JSON.stringify(body, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="webaudit-report-${id}.json"`,
      "cache-control": "no-store",
    },
  });
}
