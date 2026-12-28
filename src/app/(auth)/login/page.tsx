import type { Metadata } from "next";
import { Suspense } from "react";

import { WalletConnect } from "@/components/auth/wallet-connect";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Connect wallet" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-72 rounded-xl" />}>
      <WalletConnect />
    </Suspense>
  );
}
