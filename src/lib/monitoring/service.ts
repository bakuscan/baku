import { audit, type SessionUser } from "@/lib/auth/users";
import { getPlanLimits } from "@/lib/config/limits";
import { asSystem, asUser, isUuid } from "@/lib/db/context";
import { enqueue } from "@/lib/jobs/queue";
import { ServiceError } from "@/lib/investigation/service";
import type { InvestigationResult } from "@/lib/investigation/types";

import { DEFAULT_PREFS, watchTargetFromResult, type MonitorPrefs, type Snapshot, type WatchTarget } from "./monitor";

export interface WatchlistRow {
  id: string;
  name: string;
  investigation_id: string | null;
  target_normalized: string;
  target: WatchTarget;
  monitors: Partial<MonitorPrefs>;
  interval_hours: number;
  last_checked_at: string | null;
  last_snapshot: Snapshot | null;
  created_at: string;
  verdict: string | null;
  overall_score: string | null;
}

export async function addToWatchlist(user: SessionUser, investigationId: string) {
  if (!isUuid(investigationId)) throw new ServiceError("Not found.", "not_found");
  const actor = { id: user.id, role: user.role };
  const id = await asUser(actor, async (q) => {
    const { rows } = await q.query<{ target_normalized: string; result: InvestigationResult | null; status: string }>(
      "SELECT target_normalized, result, status FROM investigations WHERE id=$1 AND user_id=$2",
      [investigationId, user.id],
    );
    const inv = rows[0];
    if (!inv) throw new ServiceError("Investigation not found.", "not_found");
    if (inv.status !== "completed" || !inv.result) throw new ServiceError("Only completed investigations can be watched.", "conflict");
    const limits = (await getPlanLimits(q))[user.plan];
    const { rows: count } = await q.query<{ n: number }>("SELECT count(*)::int AS n FROM watchlists WHERE user_id=$1", [user.id]);
    if (limits.watchlistItems !== null && count[0].n >= limits.watchlistItems) {
      throw new ServiceError(`Your ${user.plan} plan allows ${limits.watchlistItems} watchlist items.`, "limit");
    }
    const tokenData = inv.result.modules.token?.data as { chainId: string; address: string; symbol: string | null; name: string | null } | null | undefined;
    const tokenRef = inv.result.graph.nodes.find((n) => n.type === "token");
    const token = tokenData && tokenRef?.family ? { chainId: tokenData.chainId, family: tokenRef.family, address: tokenData.address, symbol: tokenData.symbol, name: tokenData.name } : null;
    const target = watchTargetFromResult(inv.result as never, token);
    const name = token?.symbol ? `$${token.symbol}` : inv.target_normalized.replace(/^https?:\/\//, "").slice(0, 60);
    const { rows: ins } = await q.query<{ id: string }>(
      `INSERT INTO watchlists (user_id, investigation_id, name, target_normalized, target, monitors) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (user_id, target_normalized) DO UPDATE SET investigation_id=EXCLUDED.investigation_id, target=EXCLUDED.target RETURNING id`,
      [user.id, investigationId, name, inv.target_normalized, JSON.stringify(target), JSON.stringify(DEFAULT_PREFS)],
    );
    await audit(q, { userId: user.id, action: "watchlist.add", entityType: "watchlist", entityId: ins[0].id });
    return ins[0].id;
  });
  // First check establishes the baseline snapshot.
  await asSystem((q) => enqueue(q, { type: "monitor", watchlistId: id, maxAttempts: 1 }));
  return id;
}

export async function listWatchlist(user: SessionUser): Promise<WatchlistRow[]> {
  return asUser({ id: user.id, role: user.role }, async (q) => {
    const { rows } = await q.query<WatchlistRow>(
      `SELECT w.id, w.name, w.investigation_id, w.target_normalized, w.target, w.monitors, w.interval_hours, w.last_checked_at, w.last_snapshot, w.created_at,
              i.verdict, i.overall_score
         FROM watchlists w LEFT JOIN investigations i ON i.id = w.investigation_id
        WHERE w.user_id=$1 ORDER BY w.created_at DESC`,
      [user.id],
    );
    return rows;
  });
}

export async function updateWatchlist(user: SessionUser, id: string, patch: { monitors?: Partial<MonitorPrefs>; intervalHours?: number }) {
  if (!isUuid(id)) throw new ServiceError("Not found.", "not_found");
  await asUser({ id: user.id, role: user.role }, async (q) => {
    const monitors = patch.monitors ? Object.fromEntries(Object.entries(patch.monitors).filter(([k]) => k in DEFAULT_PREFS)) : null;
    const interval = patch.intervalHours ? Math.min(168, Math.max(1, Math.round(patch.intervalHours))) : null;
    const { rows } = await q.query(
      "UPDATE watchlists SET monitors = COALESCE(monitors || $3::jsonb, monitors), interval_hours = COALESCE($4, interval_hours) WHERE id=$1 AND user_id=$2 RETURNING id",
      [id, user.id, monitors ? JSON.stringify(monitors) : null, interval],
    );
    if (!rows.length) throw new ServiceError("Not found.", "not_found");
  });
}

export async function removeFromWatchlist(user: SessionUser, id: string) {
  if (!isUuid(id)) throw new ServiceError("Not found.", "not_found");
  await asUser({ id: user.id, role: user.role }, async (q) => {
    await q.query("DELETE FROM watchlists WHERE id=$1 AND user_id=$2", [id, user.id]);
    await audit(q, { userId: user.id, action: "watchlist.remove", entityType: "watchlist", entityId: id });
  });
}

export async function checkNow(user: SessionUser, id: string) {
  if (!isUuid(id)) throw new ServiceError("Not found.", "not_found");
  const owned = await asUser({ id: user.id, role: user.role }, async (q) => (await q.query("SELECT 1 FROM watchlists WHERE id=$1 AND user_id=$2", [id, user.id])).rows.length > 0);
  if (!owned) throw new ServiceError("Not found.", "not_found");
  await asSystem(async (q) => {
    const pending = await q.query("SELECT 1 FROM investigation_jobs WHERE watchlist_id=$1 AND status IN ('queued','running')", [id]);
    if (!pending.rows.length) await enqueue(q, { type: "monitor", watchlistId: id, maxAttempts: 1 });
  });
}

export interface AlertRow {
  id: string;
  watchlist_id: string | null;
  type: string;
  severity: string;
  title: string;
  body: string;
  read_at: string | null;
  created_at: string;
}

export async function listAlerts(user: SessionUser, opts: { unreadOnly?: boolean; limit?: number } = {}): Promise<AlertRow[]> {
  return asUser({ id: user.id, role: user.role }, async (q) => {
    const { rows } = await q.query<AlertRow>(
      `SELECT id, watchlist_id, type, severity, title, body, read_at, created_at FROM alerts
        WHERE user_id=$1 ${opts.unreadOnly ? "AND read_at IS NULL" : ""} ORDER BY created_at DESC LIMIT $2`,
      [user.id, Math.min(opts.limit ?? 100, 500)],
    );
    return rows;
  });
}

export async function unreadAlertCount(user: SessionUser): Promise<number> {
  return asUser({ id: user.id, role: user.role }, async (q) => (await q.query<{ n: number }>("SELECT count(*)::int AS n FROM alerts WHERE user_id=$1 AND read_at IS NULL", [user.id])).rows[0].n);
}

export async function markAlertsRead(user: SessionUser, ids: string[] | "all") {
  await asUser({ id: user.id, role: user.role }, async (q) => {
    if (ids === "all") await q.query("UPDATE alerts SET read_at=now() WHERE user_id=$1 AND read_at IS NULL", [user.id]);
    else await q.query("UPDATE alerts SET read_at=now() WHERE user_id=$1 AND id = ANY($2::uuid[])", [user.id, ids.filter(isUuid)]);
  });
}
