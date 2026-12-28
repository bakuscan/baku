import { z } from "zod";

import { clientIp } from "@/lib/auth/server";
import { json, sameOrigin, userOr401 } from "@/lib/http/route-helpers";
import { ServiceError, createInvestigation, listInvestigations, type InvestigationStatus } from "@/lib/investigation/service";
import { limiter } from "@/lib/security/rate-limit";

const STATUSES: InvestigationStatus[] = ["queued", "running", "completed", "failed", "cancelled"];

export async function GET(request: Request) {
  const user = await userOr401();
  if (user instanceof Response) return user;
  const url = new URL(request.url);
  const status = url.searchParams.get("status") as InvestigationStatus | null;
  const rows = await listInvestigations(user, {
    limit: Number(url.searchParams.get("limit") ?? 50) || 50,
    status: status && STATUSES.includes(status) ? status : undefined,
    query: url.searchParams.get("q")?.slice(0, 100) || undefined,
  });
  return json({ investigations: rows });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected." }, 403);
  const user = await userOr401();
  if (user instanceof Response) return user;
  const rl = limiter("investigations:create", 20, 60 * 60_000).hit(user.id);
  if (!rl.allowed) return json({ error: "Rate limit exceeded." }, 429, { "retry-after": String(rl.retryAfterSeconds) });
  const body = z.object({ target: z.string().max(1024) }).safeParse(await request.json().catch(() => null));
  if (!body.success) return json({ error: "Expected { target: string }." }, 400);
  try {
    const id = await createInvestigation(user, body.data.target, await clientIp());
    return json({ id, url: `/scan/${id}` }, 201);
  } catch (e) {
    if (e instanceof ServiceError) return json({ error: e.message }, e.code === "limit" ? 429 : 422);
    throw e;
  }
}
