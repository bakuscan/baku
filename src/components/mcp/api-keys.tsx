"use client";

import { useState, useTransition } from "react";
import { Check, Copy, KeyRound, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { createApiKeyAction, revokeApiKeyAction } from "@/app/actions";
import { RelativeTime } from "@/components/common/relative-time";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ApiKeyRow } from "@/lib/auth/api-keys";

function CopyBlock({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg border border-border bg-background/60 p-3 pr-12 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all">
        {text}
      </pre>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="absolute top-1.5 right-1.5 size-8"
        aria-label={`Copy ${label}`}
        onClick={async () => {
          await navigator.clipboard.writeText(text).catch(() => {});
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  );
}

/** API keys for agents plus copy-paste setup for the common MCP clients. */
export function ApiKeys({
  keys,
  endpoint,
}: {
  keys: ApiKeyRow[];
  endpoint: string;
}) {
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const key = fresh ?? "<your API key>";

  const claudeCode = `claude mcp add --transport http baku ${endpoint} --header "Authorization: Bearer ${key}"`;
  const json = JSON.stringify(
    {
      mcpServers: {
        baku: {
          type: "http",
          url: endpoint,
          headers: { Authorization: `Bearer ${key}` },
        },
      },
    },
    null,
    2,
  );

  return (
    <div className="space-y-6">
      <form
        className="flex flex-col gap-2 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await createApiKeyAction(name);
            if (r.error) toast.error(r.error);
            else {
              setFresh(r.key ?? null);
              setName("");
              toast.success(r.ok);
            }
          });
        }}
      >
        <div className="flex-1 space-y-2">
          <Label htmlFor="key-name">Key name</Label>
          <Input
            id="key-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Claude Code on my laptop"
            maxLength={60}
          />
        </div>
        <Button type="submit" className="h-10 px-4" disabled={pending}>
          {pending ? (
            <Loader2 className="animate-spin" data-icon="inline-start" />
          ) : (
            <KeyRound data-icon="inline-start" />
          )}
          Create key
        </Button>
      </form>

      {fresh && (
        <div className="space-y-2 rounded-xl border border-primary/40 bg-primary/8 p-4">
          <p className="text-sm font-medium">
            Your new key. Copy it now; it won&apos;t be shown again.
          </p>
          <CopyBlock text={fresh} label="API key" />
        </div>
      )}

      {keys.length > 0 && (
        <ul className="divide-y divide-border rounded-[20px] bg-popover inset-ring inset-ring-border">
          {keys.map((k) => (
            <li
              key={k.id}
              className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
            >
              <div className="min-w-0">
                <div className="truncate font-medium">{k.name}</div>
                <div className="text-xs text-muted-foreground">
                  <span className="font-mono">{k.key_prefix}…</span> created{" "}
                  <RelativeTime iso={k.created_at} />
                  {k.last_used_at ? (
                    <>
                      , last used <RelativeTime iso={k.last_used_at} />
                    </>
                  ) : (
                    ", never used"
                  )}
                </div>
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await revokeApiKeyAction(k.id);
                    if (r.error) toast.error(r.error);
                    else toast.success(r.ok);
                  })
                }
              >
                <Trash2 data-icon="inline-start" /> Revoke
              </Button>
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-4">
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-sm font-medium">
            {/* eslint-disable-next-line @next/next/no-img-element -- static brand mark */}
            <img src="/brand/claude.svg" alt="" width={16} height={16} />
            Claude Code
          </div>
          <CopyBlock text={claudeCode} label="Claude Code command" />
        </div>
        <div className="space-y-2">
          <div className="text-sm font-medium">
            Claude Desktop, Cursor and other MCP clients
          </div>
          <CopyBlock text={json} label="MCP config" />
        </div>
      </div>
    </div>
  );
}
