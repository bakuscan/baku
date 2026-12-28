"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TARGET_KIND_LABELS, classifyTarget } from "@/lib/targets/classify";

export function QuickScan({ placeholder = "Website, X, GitHub, contract address or token…" }: { placeholder?: string }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const result = value.trim() ? classifyTarget(value) : null;

  return (
    <form
      className="w-full"
      onSubmit={(e) => {
        e.preventDefault();
        if (result?.ok) router.push(`/scan?target=${encodeURIComponent(value.trim())}`);
        else e.currentTarget.querySelector("input")?.focus();
      }}
    >
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          aria-label="Investigation target"
          autoComplete="off"
          spellCheck={false}
          className="h-11 min-h-11 flex-1 bg-background/60 font-mono text-sm"
          aria-invalid={result ? !result.ok : undefined}
        />
        <Button type="submit" size="lg" className="h-11 px-4">
          Investigate
          <ArrowRight data-icon="inline-end" />
        </Button>
      </div>
      <p className="mt-2 min-h-4 text-xs" aria-live="polite">
        {result && !result.ok && <span className="text-critical">{result.error}</span>}
        {result?.ok && <span className="text-muted-foreground">Detected {TARGET_KIND_LABELS[result.target.kind].toLowerCase()}</span>}
      </p>
    </form>
  );
}
