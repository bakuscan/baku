import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Eye } from "lucide-react";

import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { WatchItem } from "@/components/monitoring/watch-item";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/auth/server";
import { usageSummary } from "@/lib/investigation/service";
import { DEFAULT_PREFS } from "@/lib/monitoring/monitor";
import { listWatchlist } from "@/lib/monitoring/service";

export const metadata: Metadata = { title: "Watchlist" };

async function Watchlist() {
  const user = await requireUser("/watchlist");
  const [items, usage] = await Promise.all([listWatchlist(user), usageSummary(user)]);
  if (!items.length) {
    return (
      <EmptyState
        icon={Eye}
        title="Your watchlist is empty"
        description="Open a completed report and choose Watch to monitor it. Checks run on a schedule; detection is only as fast as each data provider."
        action={
          <Button asChild size="sm">
            <Link href="/history">Go to history</Link>
          </Button>
        }
      />
    );
  }
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        {items.length}
        {usage.limits.watchlistItems !== null ? ` of ${usage.limits.watchlistItems}` : ""} items. Monitoring compares scheduled snapshots, so changes appear after the next check, not in real time.
      </p>
      {items.map((w) => (
        <WatchItem key={w.id} item={w} defaults={DEFAULT_PREFS} />
      ))}
    </div>
  );
}

export default function Page() {
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title="Watchlist" description="Projects monitored for liquidity, holder, developer wallet, security, GitHub and X changes." />
      <Suspense fallback={<Skeleton className="h-64 rounded-3xl" />}>
        <Watchlist />
      </Suspense>
    </div>
  );
}
