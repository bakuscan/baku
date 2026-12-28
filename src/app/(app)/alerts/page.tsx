import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Bell } from "lucide-react";

import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { AlertList } from "@/components/monitoring/alert-list";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/auth/server";
import { listAlerts } from "@/lib/monitoring/service";

export const metadata: Metadata = { title: "Alerts" };

async function Alerts() {
  const user = await requireUser("/alerts");
  const alerts = await listAlerts(user, { limit: 200 });
  if (!alerts.length) {
    return (
      <EmptyState
        icon={Bell}
        title="No alerts"
        description="Alerts appear when a watched project changes in a way you've chosen to be notified about."
        action={
          <Button asChild size="sm">
            <Link href="/watchlist">Go to watchlist</Link>
          </Button>
        }
      />
    );
  }
  return <AlertList alerts={alerts} />;
}

export default function Page() {
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title="Alerts" description="Notifications from watchlist monitoring. Detection depends on check intervals and provider update delays." />
      <Suspense fallback={<Skeleton className="h-64 rounded-3xl" />}>
        <Alerts />
      </Suspense>
    </div>
  );
}
