import type { IntegrationStatus } from "@/lib/integrations/registry";
import { STATUS_LABELS } from "@/lib/integrations/registry";
import type { FindingSeverity } from "@/lib/scoring/engine";
import type { Verdict } from "@/lib/scoring/methodology";
import { cn } from "@/lib/utils";

type Tone = "success" | "warning" | "critical" | "unavailable" | "info" | "primary";

const TONE_CLASSES: Record<Tone, string> = {
  success: "bg-success/12 text-success ring-success/25",
  warning: "bg-warning/12 text-warning ring-warning/25",
  critical: "bg-critical/12 text-critical ring-critical/25",
  unavailable: "bg-unavailable/12 text-unavailable ring-unavailable/25",
  info: "bg-info/12 text-info ring-info/25",
  primary: "bg-primary/12 text-primary ring-primary/25",
};

const DOT_CLASSES: Record<Tone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  critical: "bg-critical",
  unavailable: "bg-unavailable",
  info: "bg-info",
  primary: "bg-primary",
};

export function Pill({ tone, children, className }: { tone: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset",
        TONE_CLASSES[tone],
        className,
      )}
    >
      <span className={cn("size-1.5 rounded-full", DOT_CLASSES[tone])} />
      {children}
    </span>
  );
}

const INTEGRATION_TONES: Record<IntegrationStatus, Tone> = {
  connected: "success",
  configured: "info",
  keyless: "info",
  missing_credentials: "warning",
  rate_limited: "warning",
  unavailable: "unavailable",
  error: "critical",
  not_implemented: "unavailable",
};

export function IntegrationStatusPill({ status }: { status: IntegrationStatus }) {
  return <Pill tone={INTEGRATION_TONES[status]}>{STATUS_LABELS[status]}</Pill>;
}

const SEVERITY_TONES: Record<FindingSeverity, Tone> = {
  critical: "critical",
  high: "critical",
  medium: "warning",
  low: "info",
  info: "unavailable",
  positive: "success",
};

export function SeverityPill({ severity }: { severity: FindingSeverity }) {
  return <Pill tone={SEVERITY_TONES[severity]}>{severity[0].toUpperCase() + severity.slice(1)}</Pill>;
}

const VERDICT_TONES: Record<Verdict, Tone> = {
  REAL: "success",
  "LIKELY REAL": "success",
  "PARTLY REAL": "warning",
  "LIKELY LARP": "warning",
  LARP: "critical",
  SCAM: "critical",
  UNCLEAR: "unavailable",
};

export function VerdictPill({ verdict }: { verdict: Verdict }) {
  return <Pill tone={VERDICT_TONES[verdict]}>{verdict}</Pill>;
}
