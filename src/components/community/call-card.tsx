import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

import { LogoMark } from "@/components/brand/logo";
import { HideCall } from "@/components/community/hide-call";
import { RelativeTime } from "@/components/common/relative-time";
import { Pill, VerdictPill } from "@/components/common/status";
import { scoreTone } from "@/components/report/score";
import type { CommunityCall } from "@/lib/community/bot";
import type { Verdict } from "@/lib/scoring/methodology";
import { cn } from "@/lib/utils";

const ext = { target: "_blank", rel: "noopener noreferrer nofollow" } as const;

/** One call: the post that tagged the bot, and under it what the bot found. */
export function CallCard({ call, admin }: { call: CommunityCall; admin: boolean }) {
  const result = (
    <>
      <LogoMark className="size-9 rounded-xl bg-background p-1.5" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-bold">{call.target}</span>
        <span className="mt-1 block text-sm text-muted-foreground">
          {call.state === "scanning" ? (call.progress > 0 ? `Scanning, ${call.progress}%` : "Waiting for a scan slot") : call.state === "failed" ? "Scan could not be finished" : "Open report"}
        </span>
      </span>
      <span className="flex flex-col items-end gap-1.5">
        {call.state === "replied" && (
          <span className={cn("text-3xl leading-none font-bold tracking-tight tabular", scoreTone(call.score))}>{call.score === null ? "—" : Math.round(call.score)}</span>
        )}
        {call.state === "replied" && call.verdict && <VerdictPill verdict={call.verdict as Verdict} />}
        {call.state === "scanning" && <Pill tone="primary">Scanning</Pill>}
      </span>
    </>
  );
  const box = "flex items-center gap-3 rounded-2xl bg-secondary p-3";
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-[20px] bg-popover p-[18px] inset-ring inset-ring-border">
      <div className="flex items-center gap-3">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-sm font-bold uppercase">
          {call.handle.replace(/^_+/, "")[0] ?? "_"}
        </span>
        <div className="min-w-0 flex-1 text-sm">
          <div className="truncate font-bold">{call.name}</div>
          <div className="truncate text-muted-foreground">
            @{call.handle} · <RelativeTime iso={call.postedAt} />
          </div>
        </div>
        {admin && <HideCall id={call.id} />}
        <a href={`https://x.com/${call.handle}/status/${call.postId}`} {...ext} className="grid size-8 shrink-0 place-items-center rounded-xl text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={`Post by @${call.handle} on X`}>
          <ArrowUpRight className="size-4" aria-hidden />
        </a>
      </div>
      <p className="line-clamp-3 text-sm break-words whitespace-pre-line">{call.text}</p>
      <div className="mt-auto">
        {call.reportHref ? (
          <Link href={call.reportHref} className={cn(box, "hover:bg-accent")}>
            {result}
          </Link>
        ) : (
          <div className={box}>{result}</div>
        )}
        {call.replyUrl && (
          <a href={call.replyUrl} {...ext} className="mt-3 inline-block text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
            See the reply on X
          </a>
        )}
      </div>
    </li>
  );
}
