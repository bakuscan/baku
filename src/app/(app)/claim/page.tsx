import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Gift, Lock, Wallet } from "lucide-react";

import { ClaimButton } from "@/components/billing/claim-button";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/common/page-header";
import { Pill } from "@/components/common/status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { getCurrentUser } from "@/lib/auth/server";
import { shortAddress } from "@/lib/auth/wallet";
import { claimConfig, claimPeriod, isSubscriber, listClaims, type Claim } from "@/lib/payments/claims";
import { TOKEN_SYMBOL, formatTokenAmount } from "@/lib/payments/token";

export const metadata: Metadata = { title: "Claim rewards" };

const monthName = (period: string) =>
  new Date(`${period}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

function ClaimHistory({ claims }: { claims: Claim[] }) {
  if (!claims.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Your claims</CardTitle>
        <CardDescription>Pending claims are sent from the treasury to the wallet shown.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-border text-sm">
          {claims.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="w-36 font-medium">{monthName(c.period)}</span>
              <span className="tabular">
                {formatTokenAmount(c.amount, c.decimals)} {TOKEN_SYMBOL}
              </span>
              <span className="max-w-40 truncate font-mono text-xs text-muted-foreground" title={c.tx ?? undefined}>
                {c.tx ?? shortAddress(c.wallet)}
              </span>
              {c.status === "paid" ? <Pill tone="success">Paid</Pill> : <Pill tone="warning">Pending</Pill>}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

async function ClaimPanel() {
  const user = await getCurrentUser();
  const cfg = claimConfig();
  if (!cfg) notFound();

  if (!user) {
    return (
      <EmptyState
        icon={Wallet}
        title="Connect your wallet"
        description={`Sign in with the wallet you subscribed with to claim your monthly ${TOKEN_SYMBOL}.`}
        action={
          <Button asChild size="sm">
            <Link href="/login?next=%2Fclaim">Connect wallet</Link>
          </Button>
        }
      />
    );
  }

  const claims = await listClaims(user.id);
  const period = claimPeriod();
  const current = claims.find((c) => c.period === period);

  let panel: React.ReactNode;
  if (!isSubscriber(user)) {
    panel = (
      <EmptyState
        icon={Lock}
        title="For subscribers"
        description={`Every month on a paid plan earns ${cfg.amount} ${TOKEN_SYMBOL}. Upgrade to Pro to start claiming.`}
        action={
          <Button asChild size="sm">
            <Link href="/pricing">See plans</Link>
          </Button>
        }
      />
    );
  } else if (current) {
    panel = (
      <EmptyState
        icon={Gift}
        title={current.status === "paid" ? `${monthName(period)} paid out` : `${monthName(period)} claimed`}
        description={
          current.status === "paid"
            ? `${formatTokenAmount(current.amount, current.decimals)} ${TOKEN_SYMBOL} was sent to ${shortAddress(current.wallet)}. Come back next month.`
            : `${formatTokenAmount(current.amount, current.decimals)} ${TOKEN_SYMBOL} will be sent to ${shortAddress(current.wallet)} from the treasury.`
        }
      />
    );
  } else {
    panel = (
      <Card>
        <CardHeader>
          <CardTitle>{monthName(period)} reward</CardTitle>
          <CardDescription>
            As a {user.plan === "enterprise" ? "Enterprise" : "Pro"} subscriber you can claim once this month. Tokens go to the wallet you signed in with, on {cfg.chainName}.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col items-start gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-3xl font-semibold tabular">
              {Number(cfg.amount).toLocaleString("en-US")} <span className="text-base font-normal text-muted-foreground">{TOKEN_SYMBOL}</span>
            </div>
            <div className="mt-1 font-mono text-xs text-muted-foreground">to {shortAddress(user.wallet)}</div>
          </div>
          <ClaimButton label={`Claim ${TOKEN_SYMBOL}`} />
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {panel}
      <ClaimHistory claims={claims} />
    </div>
  );
}

/** Rewards exist only once an operator configures a token; until then this page is a 404. */
async function ClaimGate() {
  await connection();
  if (!claimConfig()) notFound();
  return (
    <>
      <PageHeader
        title={`Claim ${TOKEN_SYMBOL}`}
        description={`Subscribers on a paid plan can claim a ${TOKEN_SYMBOL} reward once every calendar month (UTC). Claims are paid from the treasury to your signed-in wallet.`}
      />
      <ClaimPanel />
    </>
  );
}

export default function ClaimPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <Suspense fallback={<Skeleton className="h-48 rounded-3xl" />}>
        <ClaimGate />
      </Suspense>
    </div>
  );
}
