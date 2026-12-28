"use client";

import { useTransition } from "react";
import { EyeOff } from "lucide-react";
import { toast } from "sonner";

import { hideCommunityCallAction } from "@/app/admin-actions";
import { Button } from "@/components/ui/button";

/** Admin only: takes one call off the panel. */
export function HideCall({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-8 text-muted-foreground"
      aria-label="Hide this call"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await hideCommunityCallAction(id);
          if (r.error) toast.error(r.error);
          else toast.success(r.ok);
        })
      }
    >
      <EyeOff />
    </Button>
  );
}
