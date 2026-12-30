"use client";

import { useState, useTransition } from "react";
import { Activity, Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import {
  retryInvestigationAction,
  runHealthChecksAction,
  setUserDisabledAction,
  setUserPlanAction,
  setTokenInfoAction,
  setUserRoleAction,
  updateLimitsAction,
} from "@/app/admin-actions";
import { Button } from "@/components/ui/button";
import type { PlanLimits } from "@/lib/config/limits";
import type { PlanId } from "@/lib/config/plans";
import type { TokenInfo } from "@/lib/token-info";

function useAction() {
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ error?: string; ok?: string }>) =>
    start(async () => {
      try {
        const r = await fn();
        if (r.error) toast.error(r.error);
        else if (r.ok) toast.success(r.ok);
      } catch {
        toast.error("Not permitted.");
      }
    });
  return { pending, run };
}

const selectClass = "h-7 rounded-md border border-input bg-input/30 px-1.5 text-xs";

export function UserControls({ id, plan, role, disabled, self }: { id: string; plan: PlanId; role: "user" | "admin"; disabled: boolean; self: boolean }) {
  const { pending, run } = useAction();
  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <select aria-label="Plan" className={selectClass} defaultValue={plan} disabled={pending} onChange={(e) => run(() => setUserPlanAction(id, e.target.value as PlanId))}>
        <option value="free">free</option>
        <option value="pro">pro</option>
        <option value="enterprise">enterprise</option>
      </select>
      <select aria-label="Role" className={selectClass} defaultValue={role} disabled={pending || self} onChange={(e) => run(() => setUserRoleAction(id, e.target.value as "user" | "admin"))}>
        <option value="user">user</option>
        <option value="admin">admin</option>
      </select>
      {!self && (
        <Button variant={disabled ? "outline" : "ghost"} size="xs" disabled={pending} onClick={() => run(() => setUserDisabledAction(id, !disabled))}>
          {disabled ? "Enable" : "Disable"}
        </Button>
      )}
    </div>
  );
}

export function RetryButton({ id }: { id: string }) {
  const { pending, run } = useAction();
  return (
    <Button variant="ghost" size="xs" disabled={pending} onClick={() => run(() => retryInvestigationAction(id))}>
      <RotateCcw data-icon="inline-start" /> Retry
    </Button>
  );
}

export function HealthCheckButton() {
  const { pending, run } = useAction();
  return (
    <Button variant="outline" size="sm" disabled={pending} onClick={() => run(runHealthChecksAction)}>
      {pending ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Activity data-icon="inline-start" />} Run live checks
    </Button>
  );
}

const FIELDS: [keyof PlanLimits, string][] = [
  ["investigationsPerMonth", "Investigations / month"],
  ["concurrentInvestigations", "Concurrent"],
  ["watchlistItems", "Watchlist items"],
  ["reportRetentionDays", "Retention (days)"],
];

export function LimitsEditor({ initial }: { initial: Record<PlanId, PlanLimits> }) {
  const [limits, setLimits] = useState(initial);
  const { pending, run } = useAction();
  const set = (plan: PlanId, key: keyof PlanLimits, raw: string) =>
    setLimits((l) => ({ ...l, [plan]: { ...l[plan], [key]: key === "apiAccess" ? raw === "true" : raw.trim() === "" ? null : Number(raw) } }));
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className="py-1.5 pr-3 font-medium">Plan</th>
              {FIELDS.map(([, l]) => (
                <th key={l} className="py-1.5 pr-3 font-medium">
                  {l}
                </th>
              ))}
              <th className="py-1.5 font-medium">API</th>
            </tr>
          </thead>
          <tbody>
            {(Object.keys(limits) as PlanId[]).map((plan) => (
              <tr key={plan}>
                <td className="py-1 pr-3 capitalize">{plan}</td>
                {FIELDS.map(([k]) => (
                  <td key={k} className="py-1 pr-3">
                    <input
                      type="number"
                      min={k === "concurrentInvestigations" ? 1 : 0}
                      aria-label={`${plan} ${k}`}
                      placeholder="∞"
                      value={(limits[plan][k] as number | null) ?? ""}
                      onChange={(e) => set(plan, k, e.target.value)}
                      className="h-7 w-24 rounded-md border border-input bg-input/30 px-2 tabular"
                    />
                  </td>
                ))}
                <td className="py-1">
                  <select aria-label={`${plan} API access`} className={selectClass} value={String(limits[plan].apiAccess)} onChange={(e) => set(plan, "apiAccess", e.target.value)}>
                    <option value="true">yes</option>
                    <option value="false">no</option>
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-muted-foreground">Leave a field empty for unlimited (concurrency always needs a number).</p>
      <Button size="sm" disabled={pending} onClick={() => run(() => updateLimitsAction(limits))}>
        Save limits
      </Button>
    </div>
  );
}

const inputClass = "h-9 w-full rounded-md border border-input bg-input/30 px-3 text-sm";

/** CA, buy link, symbol and chain shown on the public site. */
export function TokenEditor({ initial }: { initial: TokenInfo }) {
  const [v, setV] = useState(initial);
  const { pending, run } = useAction();
  const field = (k: keyof TokenInfo, label: string, placeholder: string, mono = false) => (
    <label className="block space-y-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <input
        value={v[k]}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(e) => setV((x) => ({ ...x, [k]: e.target.value }))}
        className={`${inputClass} ${mono ? "font-mono" : ""}`}
      />
    </label>
  );
  return (
    <div className="space-y-3">
      {field("address", "Contract address (CA)", "0x...", true)}
      {field("buyUrl", "Buy link", "https://...")}
      <div className="grid gap-3 sm:grid-cols-2">
        {field("symbol", "Symbol", "$BAKU")}
        {field("chain", "Chain", "Robinhood Chain")}
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={pending} onClick={() => run(() => setTokenInfoAction(v))}>
          {pending ? <Loader2 className="size-3.5 animate-spin" /> : null} Save
        </Button>
        <Button size="sm" variant="outline" disabled={pending || !v.address} onClick={() => { const c = { ...v, address: "", buyUrl: "" }; setV(c); run(() => setTokenInfoAction(c)); }}>
          Remove CA
        </Button>
      </div>
    </div>
  );
}
