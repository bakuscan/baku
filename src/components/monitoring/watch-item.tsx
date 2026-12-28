"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { checkNowAction, removeFromWatchlistAction, updateWatchlistAction } from "@/app/actions";
import { VerdictPill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { MonitorPrefs } from "@/lib/monitoring/monitor";
import type { WatchlistRow } from "@/lib/monitoring/service";
import type { Verdict } from "@/lib/scoring/methodology";

const PREF_LABELS: Record<keyof MonitorPrefs, string> = {
  liquidity: "Liquidity changes",
  holders: "Large holder movements",
  developerWallets: "Developer wallet movements",
  security: "Security flags & ownership",
  githubReleases: "New GitHub releases",
  githubInactivity: "GitHub inactivity",
  xActivity: "X activity changes",
};

export function WatchItem({ item, defaults }: { item: WatchlistRow; defaults: MonitorPrefs }) {
  const [prefs, setPrefs] = useState<MonitorPrefs>({ ...defaults, ...item.monitors });
  const [pending, start] = useTransition();
  const s = item.last_snapshot;
  const t = item.target;
  const applicable: (keyof MonitorPrefs)[] = [
    ...(t.token ? (["liquidity", "holders", "developerWallets", "security"] as const) : []),
    ...(t.github ? (["githubReleases", "githubInactivity"] as const) : []),
    ...(t.x ? (["xActivity"] as const) : []),
  ];

  const run = (fn: () => Promise<{ error?: string; ok?: string }>) =>
    start(async () => {
      const r = await fn();
      if (r.error) toast.error(r.error);
      else if (r.ok) toast.success(r.ok);
    });

  return (
    <div className="rounded-3xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="font-medium">{item.name}</h3>
            {item.verdict && <VerdictPill verdict={item.verdict as Verdict} />}
          </div>
          <p className="truncate font-mono text-xs text-muted-foreground">{item.target_normalized}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {item.last_checked_at ? `Last checked ${new Date(item.last_checked_at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}` : "Baseline snapshot pending"} · every{" "}
            <select
              aria-label="Check interval"
              defaultValue={item.interval_hours}
              disabled={pending}
              onChange={(e) => run(() => updateWatchlistAction(item.id, { intervalHours: Number(e.target.value) }))}
              className="rounded border border-input bg-transparent px-1"
            >
              {[6, 12, 24, 48, 168].map((h) => (
                <option key={h} value={h}>
                  {h === 168 ? "week" : `${h}h`}
                </option>
              ))}
            </select>
          </p>
        </div>
        <div className="flex gap-1">
          {item.investigation_id && (
            <Button asChild variant="ghost" size="sm">
              <Link href={`/report/${item.investigation_id}`}>Report</Link>
            </Button>
          )}
          <Button variant="outline" size="sm" disabled={pending} onClick={() => run(() => checkNowAction(item.id))}>
            <RefreshCw data-icon="inline-start" /> Check now
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`Remove ${item.name}`} disabled={pending} onClick={() => run(() => removeFromWatchlistAction(item.id))}>
            <Trash2 />
          </Button>
        </div>
      </div>

      {s && (
        <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs">
          {s.liquidityUsd != null && (
            <div>
              <dt className="inline text-muted-foreground">Liquidity </dt>
              <dd className="inline tabular">${Math.round(s.liquidityUsd).toLocaleString("en-US")}</dd>
            </div>
          )}
          {s.top10Pct != null && (
            <div>
              <dt className="inline text-muted-foreground">Top-10 </dt>
              <dd className="inline tabular">{s.top10Pct.toFixed(1)}%</dd>
            </div>
          )}
          {s.githubLatestRelease && (
            <div>
              <dt className="inline text-muted-foreground">Latest release </dt>
              <dd className="inline">{s.githubLatestRelease}</dd>
            </div>
          )}
          {s.xFollowers != null && (
            <div>
              <dt className="inline text-muted-foreground">X followers </dt>
              <dd className="inline tabular">{s.xFollowers.toLocaleString("en-US")}</dd>
            </div>
          )}
          {s.errors.length > 0 && <div className="text-warning">{s.errors.length} data source(s) unavailable at last check</div>}
        </dl>
      )}

      <fieldset className="mt-4 border-t border-border pt-3">
        <legend className="sr-only">Notify me about</legend>
        {applicable.length === 0 ? (
          <p className="text-xs text-muted-foreground">No monitorable assets (token, repository or X account) were identified for this project.</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {applicable.map((k) => (
              <label key={k} className="flex items-center justify-between gap-3 text-sm">
                <span>{PREF_LABELS[k]}</span>
                <Switch
                  checked={prefs[k]}
                  disabled={pending}
                  onCheckedChange={(v) => {
                    setPrefs((p) => ({ ...p, [k]: v }));
                    run(() => updateWatchlistAction(item.id, { monitors: { [k]: v } }));
                  }}
                />
              </label>
            ))}
          </div>
        )}
      </fieldset>
    </div>
  );
}
