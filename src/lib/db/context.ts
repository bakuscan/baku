/**
 * Request-scoped database contexts.
 *
 * `asUser` runs queries under the restricted `webaudit_app` role with the
 * caller's identity in transaction-local settings, so Postgres Row Level
 * Security enforces ownership even if an application query forgets to.
 * `asSystem` is for trusted server code (workers, auth, share links).
 */
import { getDb, type Queryable } from "./client";

export interface DbActor {
  id: string;
  role: "user" | "admin";
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(s: string): boolean {
  return UUID_RE.test(s);
}

export async function asUser<T>(actor: DbActor, fn: (q: Queryable) => Promise<T>): Promise<T> {
  if (!isUuid(actor.id)) throw new Error("Invalid actor id");
  const db = await getDb();
  return db.transaction(async (tx) => {
    await tx.query("SET LOCAL ROLE webaudit_app");
    await tx.query("SELECT set_config('app.user_id', $1, true), set_config('app.user_role', $2, true)", [
      actor.id,
      actor.role,
    ]);
    return fn(tx);
  });
}

export async function asSystem<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
  const db = await getDb();
  return db.transaction(fn);
}
