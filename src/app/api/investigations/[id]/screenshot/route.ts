import fs from "node:fs/promises";
import path from "node:path";

import { getCurrentUser } from "@/lib/auth/server";
import { dataDir } from "@/lib/db/client";
import { isUuid } from "@/lib/db/context";
import { getInvestigation, getSharedReport } from "@/lib/investigation/service";

export async function GET(request: Request, ctx: RouteContext<"/api/investigations/[id]/screenshot">) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  const params = new URL(request.url).searchParams;
  const token = params.get("token");
  // ?view=mobile for the phone shot, ?page=N for the Nth crawled page (0 = homepage).
  const pageNo = Number(params.get("page") ?? 0);
  if (!Number.isInteger(pageNo) || pageNo < 0 || pageNo > 99) return new Response("Not found", { status: 404 });
  // Named views: the phone shot and the sign-in checks (wallet picker, connected state, Google page).
  const VIEWS = new Set(["mobile", "wallet-signin", "wallet-modal", "wallet-connected", "google"]);
  const view = params.get("view");
  if (view && !VIEWS.has(view)) return new Response("Not found", { status: 404 });
  const suffix = view ? `-${view}` : pageNo > 0 ? `-p${pageNo}` : "";
  let allowed = false;
  if (token) allowed = Boolean(await getSharedReport(id, token));
  else {
    const user = await getCurrentUser();
    allowed = Boolean(user && (await getInvestigation(user, id)));
  }
  if (!allowed) return new Response("Not found", { status: 404 });
  try {
    const file = await fs.readFile(path.join(dataDir(), "screenshots", `${id}${suffix}.jpg`));
    return new Response(new Uint8Array(file), {
      headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=60", "content-security-policy": "default-src 'none'" },
    });
  } catch {
    return new Response("No screenshot", { status: 404 });
  }
}
