import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Check } from "lucide-react";

import { PayWithToken } from "@/components/billing/pay-with-token";

import { PageHeader } from "@/components/common/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth/server";
import type { SessionUser } from "@/lib/auth/users";
import { PLANS, type PlanDefinition, type PlanId } from "@/lib/config/plans";
import { claimConfig } from "@/lib/payments/claims";
import { paidUntil } from "@/lib/payments/service";
import { TOKEN_SYMBOL, tokenPaymentConfig } from "@/lib/payments/token";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Pricing" };

const fmt = (n: number | null, unit: string) => (n === null ? `Unlimited ${unit}` : `${n.toLocaleString("en-US")} ${unit}`);

function limitLines(p: PlanDefinition): string[] {
  return [
    fmt(p.limits.investigationsPerMonth, "investigations / month"),
    `${p.limits.concurrentInvestigations} concurrent ${p.limits.concurrentInvestigations === 1 ? "scan" : "scans"}`,
    fmt(p.limits.watchlistItems, "watchlist items"),
    p.limits.reportRetentionDays === null ? "Unlimited report retention" : `${p.limits.reportRetentionDays}-day report retention`,
  ];
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" });

/** Pro is bought with the project token once one is configured; Free needs nothing and Enterprise is arranged directly. */
function PlanAction({ plan, user, until, open, treasury }: { plan: PlanDefinition; user: SessionUser | null; until: string | null; open: boolean; treasury?: string }) {
  const isCurrent = user?.plan === plan.id;
  if (plan.id !== "pro" || user?.plan === "enterprise") {
    return (
      <Button className="w-full" variant="outline" disabled>
        {isCurrent ? "Current plan" : plan.priceMonthlyUsd === null ? "Contact us" : "Included"}
      </Button>
    );
  }
  if (!open) {
    return (
      <Button className="w-full" disabled>
        Coming soon
      </Button>
    );
  }
  if (!user) {
    return (
      <Button asChild className="w-full">
        <Link href="/login?next=%2Fpricing">Connect wallet to pay</Link>
      </Button>
    );
  }
  if (user.wallet.toLowerCase() === treasury?.toLowerCase()) {
    return (
      <div className="w-full space-y-2">
        <Button className="w-full" variant="outline" disabled>
          This wallet receives payments
        </Button>
        <p className="text-center text-xs text-muted-foreground">Sign in with another wallet to pay.</p>
      </div>
    );
  }
  return (
    <div className="w-full space-y-2">
      {/* Keyed by account: a price quoted to one wallet must not survive a switch to another. */}
      <PayWithToken key={user.wallet} wallet={user.wallet} label={isCurrent ? `Add a month with ${TOKEN_SYMBOL}` : `Pay with ${TOKEN_SYMBOL}`} />
      {isCurrent && until && <p className="text-center text-xs text-muted-foreground">Paid until {fmtDate(until)}</p>}
    </div>
  );
}

function Plans({ user, until, open, treasury }: { user: SessionUser | null; until: string | null; open: boolean; treasury?: string }) {
  const current: PlanId | null = user?.plan ?? null;
  return (
    <div className="grid gap-3.5 md:grid-cols-3">
      {PLANS.map((p) => {
        const featured = p.id === "pro";
        const isCurrent = current === p.id;
        return (
          <Card key={p.id} className={cn(featured && "ring-1 ring-primary/50")}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {p.name}
                {isCurrent && <span className="rounded-full bg-success/15 px-2 py-0.5 text-[11px] text-success">Your plan</span>}
                {!isCurrent && featured && <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] text-primary">Popular</span>}
              </CardTitle>
              <CardDescription>{p.tagline}</CardDescription>
            </CardHeader>
            <CardContent className="flex-1 space-y-5">
              <div className="text-5xl font-bold tracking-tight tabular">
                {p.priceMonthlyUsd === null ? "Custom" : `$${p.priceMonthlyUsd}`}
                {p.priceMonthlyUsd !== null && <span className="text-sm font-normal text-muted-foreground"> / month</span>}
              </div>
              <ul className="space-y-2 text-sm">
                {[...limitLines(p), ...p.features].map((f) => (
                  <li key={f} className="flex gap-2">
                    <Check className="mt-0.5 size-4 shrink-0 text-success" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
            <CardFooter>
              <PlanAction plan={p} user={user} until={until} open={open} treasury={treasury} />
            </CardFooter>
          </Card>
        );
      })}
    </div>
  );
}

/** "50%", from the configured burn share. */
const share = (bps: number) => `${bps / 100}%`;

async function PlansWithUser() {
  const user = await getCurrentUser();
  const until = user ? await paidUntil(user.id) : null;
  const pay = tokenPaymentConfig();
  const open = pay !== null;
  return (
    <>
      <Plans user={user} until={until} open={open} treasury={pay?.treasury} />
      {pay && (
        <p className="mx-auto mt-6 max-w-2xl text-center text-xs text-muted-foreground">
          Pro is paid in {TOKEN_SYMBOL} at the USD price, from the wallet you signed in with. {share(pay.burnBps)} of every payment is
          burned as you pay, which lowers the total supply; the rest goes to the treasury. Each month is paid upfront and nothing renews on its own.
          {claimConfig() && (
            <>
              {" "}
              <Link href="/claim" className="text-primary underline">
                Claim your monthly reward
              </Link>
            </>
          )}
        </p>
      )}
    </>
  );
}

export default function PricingPage() {
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader title="Pricing" description="Every plan runs the same evidence-based methodology. Plans differ in volume, monitoring and access." />
      <Suspense fallback={<Plans user={null} until={null} open={false} />}>
        <PlansWithUser />
      </Suspense>
    </div>
  );
}
