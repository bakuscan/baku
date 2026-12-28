"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { motion } from "motion/react";
import {
  ArrowRight,
  CheckCircle2,
  CircleDashed,
  CircleSlash,
  Coins,
  FileText,
  GitBranch,
  Globe,
  Loader2,
  MessageCircle,
  Square,
  AtSign,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

import { cancelInvestigationAction } from "@/app/actions";
import type { ReplayAction, ReplayLink } from "@/components/common/click-replay";
import { PreviewPlaceholder, SitePreview } from "@/components/common/site-preview";
import { Pill } from "@/components/common/status";
import { ScoreRing } from "@/components/report/score";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import type { InvestigationRow, StepRow } from "@/lib/investigation/service";
import { VERDICT_DESCRIPTIONS, scoreLabel, type Verdict } from "@/lib/scoring/methodology";
import { cn } from "@/lib/utils";

type LiveLatest = { latest?: { url: string; shot: number; ok?: boolean; actions: ReplayAction[] }; count?: number } | null;

/** While the crawler runs: the page it just captured, with that page's recorded clicks. */
function LiveCrawlPreview({ id, detail }: { id: string; detail: unknown }) {
  const live = detail as LiveLatest;
  const p = live?.latest;
  if (!p) return null;
  const src = `/api/investigations/${id}/screenshot${p.shot > 0 ? `?page=${p.shot}` : ""}`;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="relative flex size-2">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex size-2 rounded-full bg-emerald-400" />
        </span>
        Live · checking page {live?.count ?? 1}
      </div>
      <SitePreview key={`${p.shot}-${p.actions.length}`} src={src} url={p.url} actions={p.actions} />
    </div>
  );
}

type LiveTour = { tour?: { url: string; shot: number; ok?: boolean; actions: ReplayAction[]; links?: ReplayLink[] }[] } | null;

/** Preview with the recorded tour; memoized so live updates from other modules don't restart the replay. */
function LiveSitePreview({ id, url, detail }: { id: string; url: string; detail: unknown }) {
  const tour = useMemo(() => {
    const raw = (detail as LiveTour)?.tour ?? [];
    return {
      home: raw[0],
      pages: raw
        .filter((p) => p.shot > 0)
        .map((p) => ({ url: p.url, ok: p.ok, actions: p.actions, links: p.links ?? [], src: `/api/investigations/${id}/screenshot?page=${p.shot}` })),
    };
  }, [detail, id]);
  return (
    <SitePreview
      src={`/api/investigations/${id}/screenshot`}
      mobileSrc={`/api/investigations/${id}/screenshot?view=mobile`}
      url={url}
      actions={tour.home?.actions ?? EMPTY_ACTIONS}
      links={tour.home?.links ?? EMPTY_LINKS}
      tour={tour.pages}
    />
  );
}
const EMPTY_ACTIONS: ReplayAction[] = [];
const EMPTY_LINKS: ReplayLink[] = [];

const STATUS_TONE = { queued: "unavailable", running: "info", completed: "success", failed: "critical", cancelled: "unavailable" } as const;

const NODE_ICONS: Record<string, LucideIcon> = {
  website: Globe,
  x: AtSign,
  github_owner: GitBranch,
  github_repo: GitBranch,
  telegram: MessageCircle,
  discord: MessageCircle,
  token: Coins,
  docs: FileText,
  whitepaper: FileText,
};

function StepIcon({ status }: { status: StepRow["status"] }) {
  if (status === "running") return <Loader2 className="size-4 animate-spin text-info" aria-label="Running" />;
  if (status === "completed") return <CheckCircle2 className="size-4 text-success" aria-label="Completed" />;
  if (status === "failed") return <XCircle className="size-4 text-critical" aria-label="Failed" />;
  return <CircleSlash className="size-4 text-unavailable" aria-label="Skipped" />;
}

function duration(s: StepRow) {
  if (!s.finished_at) return null;
  const ms = new Date(s.finished_at).getTime() - new Date(s.started_at).getTime();
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

export function LiveInvestigation({ initial, initialSteps }: { initial: InvestigationRow; initialSteps: StepRow[] }) {
  const router = useRouter();
  const [inv, setInv] = useState(initial);
  const [steps, setSteps] = useState<Map<number, StepRow>>(() => new Map(initialSteps.map((s) => [s.seq, s])));
  const [connection, setConnection] = useState<"live" | "reconnecting" | "closed">("live");
  const [cancelling, startCancel] = useTransition();
  const feedRef = useRef<HTMLOListElement>(null);
  // Opens once when a scan finishes while this page is watching it.
  const [resultOpen, setResultOpen] = useState(false);
  const announced = useRef(false);
  const terminal = ["completed", "failed", "cancelled"].includes(inv.status);

  useEffect(() => {
    if (terminal) return;
    const es = new EventSource(`/api/investigations/${initial.id}/events`);
    es.addEventListener("state", (e) => {
      const data = JSON.parse((e as MessageEvent).data) as { investigation: InvestigationRow; steps: StepRow[] };
      setInv(data.investigation);
      if (data.investigation.status === "completed" && !announced.current) {
        announced.current = true;
        setResultOpen(true);
      }
      if (data.steps.length) {
        setSteps((prev) => {
          const next = new Map(prev);
          for (const s of data.steps) next.set(s.seq, s);
          return next;
        });
      }
      setConnection("live");
    });
    es.addEventListener("done", () => {
      es.close();
      setConnection("closed");
      router.refresh();
    });
    es.onerror = () => setConnection("reconnecting");
    return () => es.close();
  }, [initial.id, terminal, router]);

  const all = useMemo(() => [...steps.values()].sort((a, b) => a.seq - b.seq), [steps]);
  const stages = all.filter((s) => s.stage !== "activity");
  const activity = all.filter((s) => s.stage === "activity" || s.status !== "running");

  useEffect(() => {
    feedRef.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
  }, [activity.length]);

  const recon = stages.find((s) => s.module === "recon" && s.status === "completed");
  const nodes = ((recon?.detail as { nodes?: { type: string; label: string; confidence: number }[] } | null)?.nodes ?? []).slice(0, 14);
  const websiteStage = stages.find((s) => s.module === "website");
  const websiteDone = Boolean(websiteStage && websiteStage.status !== "running");
  const websiteNode = nodes.find((n) => n.type === "website");
  const showPreview = inv.target_kind === "website" || Boolean(websiteStage) || (!terminal && !recon);
  const previewUrl = websiteNode ? `https://${websiteNode.label}` : inv.target_normalized;
  const findingCount = stages.reduce((n, s) => n + ((s.detail as { findings?: number } | null)?.findings ?? 0), 0);

  const score = inv.overall_score === null || inv.overall_score === undefined ? null : Math.round(Number(inv.overall_score));
  const [tab, setTab] = useState<"stages" | "activity" | "discovered">("stages");
  const doneCount = stages.filter((s) => s.status !== "running").length;
  const TABS = [
    { id: "stages", label: "Stages", count: stages.length ? `${doneCount}/${stages.length}` : null },
    { id: "activity", label: "Activity", count: activity.length || null },
    { id: "discovered", label: "Discovered", count: nodes.length || null },
  ] as const;

  return (
    <div className="space-y-3.5">
      {/* Target, status and progress in one block. */}
      <Card className="gap-4 py-4">
        <CardContent className="space-y-3 px-4 sm:px-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <Pill tone={STATUS_TONE[inv.status]}>{inv.status}</Pill>
                <span className="text-xs text-muted-foreground">{inv.target_kind.replace("_", " ")}</span>
                {!terminal && (
                  <span className={cn("text-xs", connection === "live" ? "text-success" : "text-warning")} aria-live="polite">
                    {connection === "live" ? "● live" : "reconnecting…"}
                  </span>
                )}
              </div>
              <h1 className="text-2xl font-bold tracking-tight break-all">{inv.target_normalized}</h1>
            </div>
            <div className="flex shrink-0 items-center gap-4">
              {inv.status === "completed" && inv.verdict && (
                <div className="text-right">
                  <div className="text-sm font-semibold">{inv.verdict}</div>
                  {inv.overall_score && (
                    <div className="text-xs text-muted-foreground tabular">
                      score <span className="font-semibold text-foreground">{Number(inv.overall_score).toFixed(0)}</span>/100
                    </div>
                  )}
                </div>
              )}
              {!terminal && (
                <Button
                  variant="outline"
                  disabled={cancelling}
                  onClick={() =>
                    startCancel(async () => {
                      const r = await cancelInvestigationAction(inv.id);
                      if (r.error) toast.error(r.error);
                      else toast.success(r.ok ?? "Cancelled");
                    })
                  }
                >
                  <Square data-icon="inline-start" /> Cancel
                </Button>
              )}
              {inv.status === "completed" && (
                <Button asChild size="lg">
                  <Link href={`/report/${inv.id}`}>
                    View report <ArrowRight data-icon="inline-end" />
                  </Link>
                </Button>
              )}
            </div>
          </div>
          {!terminal && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">{inv.current_stage ?? "Waiting for a worker…"}</span>
                <span className="font-medium tabular">{inv.progress}%</span>
              </div>
              <Progress value={inv.progress} aria-label="Investigation progress" />
            </div>
          )}
          {inv.status === "failed" && <p className="text-sm text-critical">{inv.error ?? "The investigation failed."}</p>}
        </CardContent>
      </Card>

      <div className="grid items-start gap-3.5 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-7">
          {showPreview && websiteDone ? (
            <LiveSitePreview id={inv.id} url={previewUrl} detail={websiteStage?.detail} />
          ) : showPreview && websiteStage?.status === "running" && (websiteStage.detail as LiveLatest)?.latest ? (
            <LiveCrawlPreview id={inv.id} detail={websiteStage.detail} />
          ) : (
            <PreviewPlaceholder url={previewUrl} scanning={showPreview && !terminal}>
              {terminal || !showPreview ? "No website was audited." : websiteStage ? "Capturing in the isolated browser…" : "Waiting for the website audit…"}
            </PreviewPlaceholder>
          )}
        </div>

        {/* Stages, the raw activity feed and discovered assets share one panel. */}
        <Card className="min-w-0 gap-0 py-0 xl:col-span-5">
          <div role="tablist" aria-label="Investigation details" className="flex gap-2 overflow-x-auto border-b border-border p-2.5">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`tab-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls={`panel-${t.id}`}
                onClick={() => setTab(t.id)}
                className="pill"
              >
                {t.label}
                {t.count !== null && <span className="rounded-full bg-foreground/10 px-1.5 text-[11px] tabular">{t.count}</span>}
              </button>
            ))}
          </div>

          <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className="h-[26rem] overflow-y-auto p-2">
            {tab === "stages" &&
              (stages.length === 0 ? (
                <p className="flex items-center gap-2 px-2 py-6 text-sm text-muted-foreground">
                  <CircleDashed className="size-4" /> Queued. Stages appear here as they actually start.
                </p>
              ) : (
                <ol className="space-y-0.5">
                  {stages.map((s) => (
                    <motion.li key={s.seq} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="flex gap-3 rounded-lg px-2 py-1.5 hover:bg-muted/40">
                      <span className="pt-0.5">
                        <StepIcon status={s.status} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="truncate text-sm font-medium">{s.stage}</span>
                          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{duration(s)}</span>
                        </div>
                        {s.message && (
                          <p className="truncate text-xs text-muted-foreground" title={s.message}>
                            {s.message}
                          </p>
                        )}
                      </div>
                    </motion.li>
                  ))}
                </ol>
              ))}

            {tab === "activity" && (
              <ol ref={feedRef} className="space-y-1 p-2 font-pixel text-xs" aria-live="polite">
                {activity.length === 0 && <li className="text-muted-foreground">No activity yet.</li>}
                {activity.map((s, i) => (
                  <li key={s.seq} className="flex gap-2">
                    <span className="text-muted-foreground tabular">[{String(i + 1).padStart(2, "0")}]</span>
                    <span className="text-primary/80">{s.module}</span>
                    <span className={cn("break-words", s.status === "failed" && "text-critical")}>{s.stage === "activity" ? s.message : `${s.stage}: ${s.status}`}</span>
                  </li>
                ))}
              </ol>
            )}

            {tab === "discovered" && (
              <div className="p-2">
                {nodes.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{recon ? "No linked assets found." : "Discovery in progress…"}</p>
                ) : (
                  <ul className="space-y-2">
                    {nodes.map((n) => {
                      const Icon = NODE_ICONS[n.type] ?? Globe;
                      return (
                        <li key={`${n.type}:${n.label}`} className="flex items-center gap-2 text-sm">
                          <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="min-w-0 flex-1 truncate">{n.label}</span>
                          <span className="text-[11px] text-muted-foreground tabular" title="Confidence that this belongs to the project">
                            {Math.round(n.confidence * 100)}%
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {findingCount > 0 && <p className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">{findingCount} findings recorded so far</p>}
              </div>
            )}
          </div>
        </Card>
      </div>

      <Dialog open={resultOpen} onOpenChange={setResultOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Scan complete</DialogTitle>
            <DialogDescription className="font-mono break-all">{inv.target_normalized}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col items-center gap-3 py-2 text-center">
            <ScoreRing score={score} label={score === null ? null : scoreLabel(score)} />
            {inv.verdict && (
              <>
                <div className="text-lg font-semibold">{inv.verdict}</div>
                <p className="max-w-xs text-sm text-muted-foreground">{VERDICT_DESCRIPTIONS[inv.verdict as Verdict] ?? ""}</p>
              </>
            )}
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Stay here</Button>
            </DialogClose>
            <Button asChild>
              <Link href={`/report/${inv.id}`}>
                View full report <ArrowRight data-icon="inline-end" />
              </Link>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
