import { z } from "zod";

import { planInvestigation } from "@/lib/investigation/plan";
import { MAX_INPUT_LENGTH, classifyTarget } from "@/lib/targets/classify";

const Body = z.object({ input: z.string().max(MAX_INPUT_LENGTH * 2) });

/**
 * Authoritative server-side classification of a scan target. The client runs
 * the same classifier for instant feedback, but only this result is trusted.
 */
export async function POST(request: Request) {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return Response.json({ ok: false, error: "Request body must be JSON." }, { status: 400 });
  }
  const parsed = Body.safeParse(json);
  if (!parsed.success) {
    return Response.json({ ok: false, error: "Expected { input: string }." }, { status: 400 });
  }
  const result = classifyTarget(parsed.data.input);
  if (!result.ok) return Response.json(result, { status: 422 });
  return Response.json({ ok: true, target: result.target, plan: planInvestigation(result.target) });
}
