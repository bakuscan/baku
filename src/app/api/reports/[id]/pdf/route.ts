import { cookies } from "next/headers";

import { SESSION_COOKIE } from "@/lib/auth/server";
import { reportFor } from "@/lib/http/route-helpers";

/**
 * Renders the report page to PDF with headless Chromium. The renderer only
 * loads this app's own origin (never third-party content), authenticated with
 * the requester's session cookie or share token.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/reports/[id]/pdf">) {
  const { id } = await ctx.params;
  const bundle = await reportFor(request, id);
  if (!bundle || bundle.investigation.status !== "completed") return new Response("Not found", { status: 404 });

  let chromium: typeof import("playwright").chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch {
    return new Response("PDF export needs Playwright. Use your browser's Print > Save as PDF instead.", { status: 503 });
  }
  const origin = process.env.APP_URL?.trim() || new URL(request.url).origin;
  const token = new URL(request.url).searchParams.get("token");
  const browser = await chromium.launch({ headless: true }).catch(() => null);
  if (!browser) return new Response("PDF renderer unavailable. Use your browser's Print > Save as PDF instead.", { status: 503 });
  try {
    const context = await browser.newContext();
    const session = (await cookies()).get(SESSION_COOKIE)?.value;
    if (session && !token) await context.addCookies([{ name: SESSION_COOKIE, value: session, url: origin, httpOnly: true, sameSite: "Lax" }]);
    await context.route("**/*", (route) => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()));
    const page = await context.newPage();
    await page.emulateMedia({ media: "print" });
    await page.goto(`${origin}/report/${id}?print=1${token ? `&token=${encodeURIComponent(token)}` : ""}`, { waitUntil: "networkidle", timeout: 45_000 });
    const pdf = await page.pdf({ format: "A4", printBackground: true, margin: { top: "14mm", bottom: "14mm", left: "12mm", right: "12mm" } });
    return new Response(new Uint8Array(pdf), {
      headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="webaudit-report-${id}.pdf"`, "cache-control": "no-store" },
    });
  } finally {
    await browser.close();
  }
}
