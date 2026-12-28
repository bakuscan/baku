"use client";

import { useTransition } from "react";
import { Gift, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { claimTokensAction } from "@/app/actions";
import { Button } from "@/components/ui/button";

/** Claims this month's reward; the page re-renders with the new claim. */
export function ClaimButton({ label }: { label: string }) {
  const [busy, start] = useTransition();
  const claim = () =>
    start(async () => {
      const r = await claimTokensAction();
      if (r.error) toast.error(r.error);
      else if (r.ok) toast.success(r.ok);
    });
  return (
    <Button size="lg" onClick={claim} disabled={busy}>
      {busy ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Gift data-icon="inline-start" />}
      {label}
    </Button>
  );
}
