import { notFound } from "next/navigation";
import { Suspense } from "react";

import { LiveInvestigation } from "@/components/scan/live-investigation";
import { Skeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/auth/server";
import { getInvestigation, getSteps } from "@/lib/investigation/service";

async function Live({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser(`/scan/${id}`);
  const inv = await getInvestigation(user, id);
  if (!inv) notFound();
  const steps = await getSteps(user, id, 0);
  return <LiveInvestigation initial={inv} initialSteps={steps} />;
}

export default function Page({ params }: PageProps<"/scan/[id]">) {
  return (
    <div className="mx-auto max-w-[1400px]">
      <Suspense
        fallback={
          <div aria-busy="true" aria-label="Loading investigation" className="space-y-6">
            <Skeleton className="h-8 w-96 max-w-full" />
            <Skeleton className="h-20 rounded-3xl" />
            <div className="grid gap-6 lg:grid-cols-3">
              <Skeleton className="h-96 rounded-3xl lg:col-span-2" />
              <Skeleton className="h-96 rounded-3xl" />
            </div>
          </div>
        }
      >
        <Live params={params} />
      </Suspense>
    </div>
  );
}
