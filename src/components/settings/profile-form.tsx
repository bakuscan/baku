"use client";

import { useActionState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { revokeOtherSessionsAction, updateProfileAction, type ActionState } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

const PREFS: [string, string][] = [
  ["liquidity", "Liquidity changes"],
  ["holders", "Large holder movements"],
  ["developerWallets", "Developer wallet movements"],
  ["security", "Security flags & ownership changes"],
  ["githubReleases", "New GitHub releases"],
  ["githubInactivity", "GitHub inactivity"],
  ["xActivity", "X activity changes"],
];

export function ProfileForm({ displayName, wallet, prefs }: { displayName: string | null; wallet: string; prefs: Record<string, boolean> }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(async (prev, form) => {
    const r = await updateProfileAction(prev, form);
    if (r.ok) toast.success(r.ok);
    return r;
  }, {});
  const [revoking, start] = useTransition();

  return (
    <div className="space-y-8">
      <form action={action} className="space-y-8">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="wallet">Wallet</Label>
            <Input id="wallet" value={wallet} disabled className="font-mono text-xs" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="displayName">Display name</Label>
            <Input id="displayName" name="displayName" defaultValue={displayName ?? ""} maxLength={80} />
          </div>
        </div>
        <fieldset>
          <legend className="mb-3 text-lg font-bold tracking-tight">Default alerts for new watchlist items</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {PREFS.map(([k, label]) => (
              <label key={k} className="flex items-center justify-between gap-3 rounded-2xl bg-popover px-4 py-3 text-sm inset-ring inset-ring-border">
                <span>{label}</span>
                <Switch name={`pref_${k}`} defaultChecked={prefs[k] ?? true} />
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Alerts are delivered in-app. Email and webhook delivery can be added through a notification provider.</p>
        </fieldset>
        {state.error && <p className="text-sm text-critical">{state.error}</p>}
        <Button type="submit" className="h-10 px-4" disabled={pending}>
          {pending && <Loader2 className="animate-spin" data-icon="inline-start" />}
          Save settings
        </Button>
      </form>
      <div className="flex items-center justify-between rounded-2xl bg-popover px-4 py-3 inset-ring inset-ring-border">
        <div>
          <div className="text-sm font-medium">Sessions</div>
          <div className="text-xs text-muted-foreground">Sign out everywhere except this browser.</div>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={revoking}
          onClick={() =>
            start(async () => {
              const r = await revokeOtherSessionsAction();
              toast.success(r.ok);
            })
          }
        >
          Sign out other sessions
        </Button>
      </div>
    </div>
  );
}
