import type { Metadata } from "next";
import { headers } from "next/headers";
import { Suspense } from "react";

import { PageHeader } from "@/components/common/page-header";
import { ApiKeys } from "@/components/mcp/api-keys";
import { Skeleton } from "@/components/ui/skeleton";
import { listApiKeys } from "@/lib/auth/api-keys";
import { requireUser } from "@/lib/auth/server";
import { TOOLS } from "@/lib/mcp/server";

export const metadata: Metadata = { title: "MCP" };

const STEPS = [
  [
    "Create a key",
    "Name it after the agent or machine that will use it. The key is shown once.",
  ],
  [
    "Add Baku to your agent",
    "Paste the command into Claude Code, or the config into Claude Desktop, Cursor or another MCP client.",
  ],
  [
    "Ask your agent",
    "“Scan app.example.com and tell me if it's legit.” It starts the scan, waits for it, and reads you the report.",
  ],
];

async function Keys() {
  const user = await requireUser("/mcp");
  const h = await headers();
  const origin =
    process.env.APP_URL?.replace(/\/$/, "") ||
    `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host") ?? "localhost:3000"}`;
  return (
    <ApiKeys keys={await listApiKeys(user.id)} endpoint={`${origin}/api/mcp`} />
  );
}

export default function McpPage() {
  return (
    <div className="mx-auto max-w-[1400px] space-y-3.5">
      <PageHeader
        title="Connect your AI agent"
        description="Baku speaks MCP, the Model Context Protocol. Connect Claude or any MCP client and your agent can run scans and read reports for you."
      />

      <section aria-labelledby="mcp-steps" className="pane rounded-[28px] p-6">
        <h2 id="mcp-steps" className="mb-5 text-2xl font-bold tracking-tight">
          How it works
        </h2>
        <ol className="grid gap-3 sm:grid-cols-3">
          {STEPS.map(([title, line], i) => (
            <li
              key={title}
              className="rounded-[20px] bg-popover p-[18px] inset-ring inset-ring-border"
            >
              <div className="mb-3 flex size-7 items-center justify-center rounded-full bg-primary font-bold text-primary-foreground text-xs tabular">
                {i + 1}
              </div>
              <div className="text-sm font-medium">{title}</div>
              <p className="mt-1 text-sm text-muted-foreground">{line}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="mcp-keys" className="pane rounded-[28px] p-6">
        <h2 id="mcp-keys" className="mb-5 text-2xl font-bold tracking-tight">
          API keys and setup
        </h2>
        <Suspense fallback={<Skeleton className="h-64 rounded-3xl" />}>
          <Keys />
        </Suspense>
      </section>

      <section aria-labelledby="mcp-tools" className="pane rounded-[28px] p-6">
        <h2 id="mcp-tools" className="mb-5 text-2xl font-bold tracking-tight">
          What your agent can do
        </h2>
        <ul className="divide-y divide-border rounded-[20px] bg-popover inset-ring inset-ring-border">
          {TOOLS.map((t) => (
            <li
              key={t.name}
              className="grid gap-1 px-4 py-3 sm:grid-cols-[14rem_minmax(0,1fr)] sm:gap-4"
            >
              <div>
                <div className="text-sm font-medium">{t.title}</div>
                <code className="font-mono text-xs text-muted-foreground">
                  {t.name}
                </code>
              </div>
              <p className="text-sm text-muted-foreground">{t.description}</p>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">
          Scans started by an agent count toward your monthly limit. A key acts
          as you: keep it secret, and revoke any you no longer use.
        </p>
      </section>
    </div>
  );
}
