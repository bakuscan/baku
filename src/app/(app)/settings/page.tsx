import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/common/page-header";
import { ProfileForm } from "@/components/settings/profile-form";
import { Skeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/auth/server";
import { asUser } from "@/lib/db/context";
import { usageSummary } from "@/lib/investigation/service";

export const metadata: Metadata = { title: "Settings" };

async function Account() {
  const user = await requireUser("/settings");
  const [profile, usage] = await Promise.all([
    asUser(
      { id: user.id, role: user.role },
      async (q) =>
        (
          await q.query<{
            notification_prefs: { defaultMonitors?: Record<string, boolean> };
          }>("SELECT notification_prefs FROM profiles WHERE user_id=$1", [
            user.id,
          ])
        ).rows[0],
    ),
    usageSummary(user),
  ]);
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Plan", user.plan],
          [
            "This month",
            `${usage.month}${usage.limits.investigationsPerMonth !== null ? ` / ${usage.limits.investigationsPerMonth}` : ""}`,
          ],
          [
            "Running now",
            `${usage.active} / ${usage.limits.concurrentInvestigations}`,
          ],
          ["All time", String(usage.total)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-[20px] bg-popover p-[18px] inset-ring inset-ring-border">
            <div className="text-sm text-muted-foreground">{label}</div>
            <div className="mt-1 text-2xl font-bold capitalize tabular">
              {value}
            </div>
          </div>
        ))}
      </div>
      <ProfileForm
        displayName={user.displayName}
        wallet={user.wallet}
        prefs={profile?.notification_prefs?.defaultMonitors ?? {}}
      />
    </div>
  );
}

export default function SettingsPage() {
  return (
    <div className="mx-auto max-w-[1400px] space-y-3.5">
      <PageHeader
        title="Settings"
        description="Your account, plan usage and notification preferences."
      />

      <section aria-labelledby="account" className="pane rounded-[28px] p-6">
        <h2 id="account" className="mb-5 text-2xl font-bold tracking-tight">
          Account
        </h2>
        <Suspense fallback={<Skeleton className="h-72 rounded-3xl" />}>
          <Account />
        </Suspense>
      </section>
    </div>
  );
}
