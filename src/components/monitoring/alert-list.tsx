"use client";

import { useTransition } from "react";
import { CheckCheck } from "lucide-react";

import { markAlertsReadAction } from "@/app/actions";
import { SeverityPill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import type { AlertRow } from "@/lib/monitoring/service";
import type { FindingSeverity } from "@/lib/scoring/engine";
import { cn } from "@/lib/utils";

export function AlertList({ alerts }: { alerts: AlertRow[] }) {
  const [pending, start] = useTransition();
  const unread = alerts.filter((a) => !a.read_at);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">{unread.length} unread</p>
        <Button variant="outline" size="sm" disabled={pending || !unread.length} onClick={() => start(async () => void (await markAlertsReadAction("all")))}>
          <CheckCheck data-icon="inline-start" /> Mark all read
        </Button>
      </div>
      <ul className="space-y-2">
        {alerts.map((a) => (
          <li key={a.id} className={cn("rounded-3xl border border-border bg-card p-4", !a.read_at && "border-l-2 border-l-primary")}>
            <div className="flex flex-wrap items-center gap-2">
              <SeverityPill severity={a.severity as FindingSeverity} />
              <span className="text-sm font-medium">{a.title}</span>
              <time className="ml-auto text-xs text-muted-foreground" dateTime={a.created_at}>
                {new Date(a.created_at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}
              </time>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{a.body}</p>
            {!a.read_at && (
              <button className="mt-2 text-xs text-primary hover:underline" disabled={pending} onClick={() => start(async () => void (await markAlertsReadAction([a.id])))}>
                Mark as read
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
