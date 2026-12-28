"use client";

import { useSearchParams } from "next/navigation";
import { useActionState, useEffect, useMemo, useState } from "react";
import { AlertCircle, Loader2, Play, ShieldCheck } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { startInvestigationAction, type ActionState } from "@/app/actions";
import { TARGET_KIND_LABELS, classifyTarget } from "@/lib/targets/classify";

const EXAMPLES = [
  "https://example.com",
  "https://x.com/handle",
  "https://github.com/owner/repo",
  "0x… / Solana mint",
  "$SYMBOL",
];

/** One step: paste a target and start. The server re-validates on submit. */
export function ScanForm() {
  const params = useSearchParams();
  const target = params.get("target") ?? "";
  const [input, setInput] = useState(target);
  // The page can render before the query string is known; fill the box once it is.
  useEffect(() => { if (target) setInput((v) => v || target); }, [target]);
  const [state, action, starting] = useActionState<ActionState, FormData>(startInvestigationAction, {});

  // Instant local feedback before anything is sent.
  const preview = useMemo(() => (input.trim() ? classifyTarget(input) : null), [input]);

  return (
    <Card>
      <CardContent className="space-y-6">
        <form action={action} className="space-y-3">
          <Label htmlFor="target">What should we investigate?</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="target"
              name="target"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="https://project.xyz or 0x…"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              className="h-11 min-h-11 flex-1 font-mono text-sm"
              aria-invalid={preview ? !preview.ok : undefined}
              aria-describedby="target-feedback"
            />
            <Button type="submit" size="lg" className="h-11 px-5" disabled={!preview?.ok || starting}>
              {starting ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Play data-icon="inline-start" />}
              {starting ? "Starting…" : "Start investigation"}
            </Button>
          </div>
          <div id="target-feedback" className="min-h-5 text-xs" aria-live="polite">
            {preview && !preview.ok && <span className="text-critical">{preview.error}</span>}
            {preview?.ok && (
              <span className="text-muted-foreground">
                Detected: <span className="text-foreground">{TARGET_KIND_LABELS[preview.target.kind]}</span>
              </span>
            )}
          </div>
          {state.error && (
            <Alert variant="destructive" role="alert">
              <AlertCircle />
              <AlertDescription>{state.error}</AlertDescription>
            </Alert>
          )}
        </form>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-4">
          <span className="mr-1 text-xs text-muted-foreground">Works with</span>
          {EXAMPLES.map((ex) => (
            <span key={ex} className="rounded-md bg-muted px-2 py-1 font-mono text-[11px] text-muted-foreground">
              {ex}
            </span>
          ))}
        </div>

        <p className="flex gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="size-4 shrink-0 text-primary" aria-hidden />
          Passive and non-destructive: pages load in an isolated browser, nothing is submitted, and the test wallet
          refuses every signature and transaction.
        </p>
      </CardContent>
    </Card>
  );
}
