"use client";

import { useState, useTransition } from "react";
import { Copy, Eye, FileDown, FileJson, Link2, Link2Off, Printer, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { addToWatchlistAction, deleteInvestigationAction, setSharingAction } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

export function ReportActions({ id, shareToken, owner }: { id: string; shareToken: string | null; owner: boolean }) {
  const [token, setToken] = useState(shareToken);
  const [pending, start] = useTransition();
  const shareUrl = token ? `${typeof window === "undefined" ? "" : window.location.origin}/report/${id}?token=${token}` : null;
  const q = !owner && shareToken ? `?token=${encodeURIComponent(shareToken)}` : "";

  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      <Button asChild variant="outline" size="sm">
        <a href={`/api/reports/${id}/json${q}`} download>
          <FileJson data-icon="inline-start" /> JSON
        </a>
      </Button>
      <Button asChild variant="outline" size="sm">
        <a href={`/api/reports/${id}/pdf${q}`}>
          <FileDown data-icon="inline-start" /> PDF
        </a>
      </Button>
      <Button variant="outline" size="sm" onClick={() => window.print()}>
        <Printer data-icon="inline-start" /> Print
      </Button>
      {owner && (
        <>
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await addToWatchlistAction(id);
                if (r.error) toast.error(r.error);
                else toast.success(r.ok);
              })
            }
          >
            <Eye data-icon="inline-start" /> Watch
          </Button>
          {token ? (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  await navigator.clipboard.writeText(shareUrl!).catch(() => {});
                  toast.success("Share link copied");
                }}
              >
                <Copy data-icon="inline-start" /> Copy link
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await setSharingAction(id, false);
                    if (r.error) toast.error(r.error);
                    else {
                      setToken(null);
                      toast.success("Sharing disabled; the old link no longer works.");
                    }
                  })
                }
              >
                <Link2Off data-icon="inline-start" /> Unshare
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await setSharingAction(id, true);
                  if (r.error) toast.error(r.error);
                  else {
                    setToken(r.token ?? null);
                    if (r.token) await navigator.clipboard.writeText(`${window.location.origin}/report/${id}?token=${r.token}`).catch(() => {});
                    toast.success("Share link created and copied. Anyone with the link can view this report.");
                  }
                })
              }
            >
              <Link2 data-icon="inline-start" /> Share
            </Button>
          )}
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="ghost" size="sm" aria-label="Delete report">
                <Trash2 />
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Delete this investigation?</DialogTitle>
                <DialogDescription>The report, its evidence and any share link are permanently removed. This can&apos;t be undone.</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="destructive"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const r = await deleteInvestigationAction(id);
                      if (r?.error) toast.error(r.error);
                    })
                  }
                >
                  Delete permanently
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
