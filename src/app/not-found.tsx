import Link from "next/link";
import { SearchX } from "lucide-react";

import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center px-4 text-center">
      <LogoMark className="mb-8 size-10" />
      <div className="mb-4 flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
        <SearchX className="size-5" />
      </div>
      <h1 className="text-lg font-semibold">Not found</h1>
      <p className="mt-1.5 max-w-sm text-sm text-muted-foreground">
        This page, investigation or report doesn&apos;t exist, or you don&apos;t have access to it.
      </p>
      <div className="mt-6 flex gap-2">
        <Button asChild>
          <Link href="/scan">New investigation</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/dashboard">Dashboard</Link>
        </Button>
      </div>
    </div>
  );
}
