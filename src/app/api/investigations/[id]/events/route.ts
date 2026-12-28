import { getCurrentUser } from "@/lib/auth/server";
import { getInvestigation, getSteps } from "@/lib/investigation/service";

const TERMINAL = new Set(["completed", "failed", "cancelled"]);

/**
 * Server-Sent Events stream of real investigation state. Each event carries
 * the investigation row and any steps that are new or changed since the last
 * event. The stream ends once the investigation reaches a terminal state.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/investigations/[id]/events">) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return new Response("Authentication required", { status: 401 });
  if (!(await getInvestigation(user, id))) return new Response("Not found", { status: 404 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const sent = new Map<number, string>();
      let lastState = "";
      const send = (event: string, data: unknown) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      try {
        for (let tick = 0; tick < 3600 && !request.signal.aborted; tick++) {
          const inv = await getInvestigation(user, id);
          if (!inv) break;
          const steps = await getSteps(user, id, 0);
          const changed = steps.filter((s) => {
            // Running steps can publish interim detail (e.g. pages as the crawler visits them).
            const sig = `${s.status}|${s.message ?? ""}|${s.status === "running" ? JSON.stringify(s.detail ?? null) : ""}`;
            if (sent.get(s.seq) === sig) return false;
            sent.set(s.seq, sig);
            return true;
          });
          const state = JSON.stringify([inv.status, inv.progress, inv.current_stage]);
          if (changed.length || state !== lastState) {
            lastState = state;
            send("state", { investigation: inv, steps: changed });
          } else if (tick % 15 === 0) {
            controller.enqueue(encoder.encode(": keep-alive\n\n"));
          }
          if (TERMINAL.has(inv.status)) {
            send("done", { status: inv.status });
            break;
          }
          await new Promise((r) => setTimeout(r, 1000));
        }
      } catch (e) {
        send("error", { message: e instanceof Error ? e.message : "stream error" });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-store, no-transform", connection: "keep-alive", "x-accel-buffering": "no" },
  });
}
