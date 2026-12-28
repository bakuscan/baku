import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/common/page-header";
import { ScanForm } from "@/components/scan/scan-form";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "New investigation" };

export default function ScanPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="New investigation"
        description="Paste a link, contract or token and start. Most scans finish in one to four minutes."
      />
      <Suspense fallback={<Skeleton className="h-56 rounded-3xl" />}>
        <ScanForm />
      </Suspense>
    </div>
  );
}
