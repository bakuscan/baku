import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { HealthCheckButton, LimitsEditor, RetryButton, TokenEditor, UserControls } from "@/components/admin/admin-controls";
import { getTokenInfo } from "@/lib/token-info";
import { PageHeader } from "@/components/common/page-header";
import { Pill } from "@/components/common/status";
import { IntegrationList, IntegrationListSkeleton } from "@/components/integrations/integration-list";
import { BurnControls, ClaimPayoutControls } from "@/components/admin/treasury";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { requireUser } from "@/lib/auth/server";
import { shortAddress } from "@/lib/auth/wallet";
import { getPlanLimits } from "@/lib/config/limits";
import type { PlanId } from "@/lib/config/plans";
import { asUser } from "@/lib/db/context";
import { claimConfig, pendingClaims } from "@/lib/payments/claims";
import { treasuryStats } from "@/lib/payments/service";
import { TOKEN_SYMBOL, formatTokenAmount } from "@/lib/payments/token";

export const metadata: Metadata = { title: "Admin" };

const t = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-US", { dateStyle: "short", timeStyle: "short" }) : "—");

/** $BAKU received for plans, the share buyers burned and what the treasury kept. */
async function Treasury() {
  const t = await treasuryStats();
  const cfg = t.config;
  if (!cfg) return null;
  const dec = t.decimals ?? 18;
  const pending = BigInt(t.burnOwed) - BigInt(t.burned);
  const kept = BigInt(t.received) - BigInt(t.burnOwed);
  const amt = (v: bigint | string) => `${formatTokenAmount(v, dec)}`;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Treasury</CardTitle>
        <CardDescription>
          {cfg
            ? `${TOKEN_SYMBOL} on ${cfg.chainName}. ${cfg.burnBps / 100}% of each payment is burned by the buyer while paying; the rest comes to the treasury.`
            : `${TOKEN_SYMBOL} payments are off. Set BAKU_CHAIN, BAKU_TOKEN_ADDRESS and BAKU_TREASURY_ADDRESS to open them.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {[
            ["Payments", String(t.payments)],
            ["Paid in total", amt(t.received)],
            ["Kept", amt(kept > BigInt(0) ? kept : BigInt(0))],
            ["Burned", amt(t.burned)],
            ["Left to burn", amt(pending > BigInt(0) ? pending : BigInt(0))],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg border border-border p-3">
              <dt className="text-[11px] text-muted-foreground">{k}</dt>
              <dd className="mt-1 text-lg font-semibold tabular">{v}</dd>
            </div>
          ))}
        </dl>
        {cfg && (
          <BurnControls
            pending={(pending > BigInt(0) ? pending : BigInt(0)).toString()}
            decimals={dec}
            token={cfg.token}
            treasury={cfg.treasury}
            evmChainId={cfg.evmChainId}
            chainName={cfg.chainName}
          />
        )}
        {t.recent.length > 0 && (
          <div>
            <h3 className="mb-2 text-sm font-medium">Recent payments</h3>
            <ul className="divide-y divide-border text-xs">
              {t.recent.map((p) => (
                <li key={p.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="font-mono">{p.wallet ? shortAddress(p.wallet) : "—"}</span>
                  <span className="tabular">
                    {amt(p.amount)} {TOKEN_SYMBOL} (${p.usd})
                  </span>
                  <span className="max-w-48 truncate font-mono text-muted-foreground">{p.tx}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Subscriber claims waiting for a payout from the treasury. */
async function Claims() {
  const p = await pendingClaims();
  const cfg = claimConfig();
  if (!cfg) return null;
  const dec = p.decimals ?? 18;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Subscriber claims</CardTitle>
        <CardDescription>
          {cfg
            ? `Subscribers claim ${cfg.amount} ${TOKEN_SYMBOL} a month. Pay pending claims from the treasury; each payout is verified on-chain.`
            : `Claims are closed. Configure the token and set BAKU_CLAIM_AMOUNT to open them.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {[
            ["Pending claims", String(p.count)],
            ["Left to pay", formatTokenAmount(p.total, dec)],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg border border-border p-3">
              <dt className="text-[11px] text-muted-foreground">{k}</dt>
              <dd className="mt-1 text-lg font-semibold tabular">{v}</dd>
            </div>
          ))}
        </dl>
        {cfg && (
          <ClaimPayoutControls
            claims={p.claims.map((c) => ({ id: c.id, wallet: c.wallet, amount: c.amount }))}
            decimals={dec}
            token={cfg.token}
            treasury={cfg.treasury}
            evmChainId={cfg.evmChainId}
          />
        )}
      </CardContent>
    </Card>
  );
}

async function AdminConsole() {
  const user = await requireUser("/admin");
  // Non-admins see a plain 404: the console is not advertised.
  if (user.role !== "admin") notFound();
  const actor = { id: user.id, role: "admin" as const };
  const data = await asUser(actor, async (q) => {
    const [stats, users, jobs, failed, errors, auditRows, limits] = await Promise.all([
      q.query<{ users: number; inv_total: number; inv_running: number; inv_queued: number; inv_failed_24h: number; inv_24h: number }>(
        `SELECT (SELECT count(*)::int FROM users) AS users,
                count(*)::int AS inv_total,
                count(*) FILTER (WHERE status='running')::int AS inv_running,
                count(*) FILTER (WHERE status='queued')::int AS inv_queued,
                count(*) FILTER (WHERE status='failed' AND created_at > now() - interval '24 hours')::int AS inv_failed_24h,
                count(*) FILTER (WHERE created_at > now() - interval '24 hours')::int AS inv_24h
           FROM investigations`,
      ),
      q.query<{ id: string; wallet: string | null; role: "user" | "admin"; disabled_at: string | null; created_at: string; plan: PlanId | null; investigations: number }>(
        `SELECT u.id, coalesce(u.wallet_address, u.email) AS wallet, u.role, u.disabled_at, u.created_at, s.plan,
                (SELECT count(*)::int FROM investigations i WHERE i.user_id = u.id) AS investigations
           FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id ORDER BY u.created_at DESC LIMIT 100`,
      ),
      q.query<{ id: string; type: string; status: string; attempts: number; locked_by: string | null; run_after: string; last_error: string | null; investigation_id: string | null }>(
        "SELECT id, type, status, attempts, locked_by, run_after, last_error, investigation_id FROM investigation_jobs WHERE status IN ('queued','running') OR updated_at > now() - interval '24 hours' ORDER BY updated_at DESC LIMIT 25",
      ),
      q.query<{ id: string; target_normalized: string; error: string | null; completed_at: string | null }>(
        "SELECT id, target_normalized, error, completed_at FROM investigations WHERE status='failed' ORDER BY completed_at DESC NULLS LAST LIMIT 15",
      ),
      q.query<{ id: number; source: string; message: string; created_at: string }>("SELECT id, source, message, created_at FROM error_logs ORDER BY created_at DESC LIMIT 25"),
      q.query<{ id: number; action: string; entity_id: string | null; ip: string | null; created_at: string; wallet: string | null }>(
        "SELECT a.id, a.action, a.entity_id, a.ip, a.created_at, coalesce(u.wallet_address, u.email) AS wallet FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.created_at DESC LIMIT 30",
      ),
      getPlanLimits(q),
    ]);
    return { stats: stats.rows[0], users: users.rows, jobs: jobs.rows, failed: failed.rows, errors: errors.rows, audit: auditRows.rows, limits };
  });

  const s = data.stats;
  const token = await getTokenInfo();
  return (
    <div className="space-y-6">
      <PageHeader title="Admin" description="Users, job queue, integration health, usage limits and error review." />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          ["Users", s.users],
          ["Investigations", s.inv_total],
          ["Last 24h", s.inv_24h],
          ["Running", s.inv_running],
          ["Queued", s.inv_queued],
          ["Failed (24h)", s.inv_failed_24h],
        ].map(([label, v]) => (
          <div key={label} className="rounded-3xl border border-border bg-card px-3 py-3">
            <div className="text-[11px] text-muted-foreground">{label}</div>
            <div className="mt-1 text-2xl font-semibold tabular">{v}</div>
          </div>
        ))}
      </div>

      <Suspense fallback={<Skeleton className="h-56 rounded-3xl" />}>
        <Treasury />
      </Suspense>

      <Suspense fallback={<Skeleton className="h-40 rounded-3xl" />}>
        <Claims />
      </Suspense>

      <Card>
        <CardHeader>
          <CardTitle>Users</CardTitle>
          <CardDescription>A plan set here overrides a paid one and does not expire.</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th className="py-2 pr-3 font-medium">Wallet</th>
                <th className="py-2 pr-3 font-medium">Joined</th>
                <th className="py-2 pr-3 text-right font-medium">Investigations</th>
                <th className="py-2 text-right font-medium">Plan · role</th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.id} className="border-b border-border/60">
                  <td className="py-2 pr-3">
                    <span className="font-mono text-xs" title={u.wallet ?? undefined}>{u.wallet ? shortAddress(u.wallet) : "—"}</span>
                    {u.disabled_at && <Pill tone="critical" className="ml-2">disabled</Pill>}
                  </td>
                  <td className="py-2 pr-3 text-xs text-muted-foreground">{t(u.created_at)}</td>
                  <td className="py-2 pr-3 text-right tabular">{u.investigations}</td>
                  <td className="py-2">
                    <UserControls id={u.id} plan={u.plan ?? "free"} role={u.role} disabled={Boolean(u.disabled_at)} self={u.id === user.id} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Job queue</CardTitle>
            <CardDescription>Active jobs and jobs updated in the last 24 hours.</CardDescription>
          </CardHeader>
          <CardContent>
            {data.jobs.length === 0 ? (
              <p className="text-sm text-muted-foreground">Queue is empty.</p>
            ) : (
              <ul className="space-y-2 text-xs">
                {data.jobs.map((j) => (
                  <li key={j.id} className="flex flex-wrap items-center gap-2">
                    <Pill tone={j.status === "failed" ? "critical" : j.status === "running" ? "info" : j.status === "completed" ? "success" : "unavailable"}>{j.status}</Pill>
                    <span>{j.type}</span>
                    <span className="text-muted-foreground">attempt {j.attempts}</span>
                    {j.locked_by && <span className="truncate font-mono text-muted-foreground">{j.locked_by}</span>}
                    {j.last_error && <span className="w-full text-critical">{j.last_error}</span>}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Failed investigations</CardTitle>
          </CardHeader>
          <CardContent>
            {data.failed.length === 0 ? (
              <p className="text-sm text-muted-foreground">No failures.</p>
            ) : (
              <ul className="space-y-2 text-xs">
                {data.failed.map((f) => (
                  <li key={f.id} className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <Link href={`/scan/${f.id}`} className="block truncate font-mono hover:text-primary">
                        {f.target_normalized}
                      </Link>
                      <div className="text-critical">{f.error}</div>
                    </div>
                    <RetryButton id={f.id} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Token on the website</CardTitle>
          <CardDescription>The CA and buy link shown on the homepage. Saving updates the site right away, no redeploy.</CardDescription>
        </CardHeader>
        <CardContent>
          <TokenEditor initial={token} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Usage limits</CardTitle>
          <CardDescription>Overrides the defaults in code. Applies immediately to new investigations.</CardDescription>
        </CardHeader>
        <CardContent>
          <LimitsEditor initial={data.limits} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Integration health</CardTitle>
          <CardDescription>Statuses come from configuration, live checks and real investigation traffic.</CardDescription>
          <CardAction>
            <HealthCheckButton />
          </CardAction>
        </CardHeader>
        <CardContent>
          <Suspense fallback={<IntegrationListSkeleton />}>
            <IntegrationList />
          </Suspense>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Recent errors</CardTitle>
          </CardHeader>
          <CardContent>
            {data.errors.length === 0 ? (
              <p className="text-sm text-muted-foreground">No errors recorded.</p>
            ) : (
              <ul className="space-y-1.5 text-xs">
                {data.errors.map((e) => (
                  <li key={e.id}>
                    <span className="text-muted-foreground">{t(e.created_at)} · {e.source}</span>
                    <div className="break-words text-critical/90">{e.message}</div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Audit log</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1.5 text-xs">
              {data.audit.map((a) => (
                <li key={a.id} className="flex flex-wrap gap-x-2">
                  <span className="text-muted-foreground">{t(a.created_at)}</span>
                  <span className="font-medium">{a.action}</span>
                  <span className="text-muted-foreground">{a.wallet ? shortAddress(a.wallet) : "anonymous"}</span>
                  {a.ip && <span className="text-muted-foreground">{a.ip}</span>}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function AdminPage() {
  return (
    <div className="mx-auto max-w-[1400px]">
      <Suspense fallback={<Skeleton className="h-96 rounded-3xl" />}>
        <AdminConsole />
      </Suspense>
    </div>
  );
}
