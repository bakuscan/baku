/**
 * Exercises the production `pg` driver path (pool, transactions, role
 * switching, RLS) against PGlite served over the Postgres wire protocol.
 */
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getDb, migrate, setDbForTesting, type Database } from "./client";
import { asUser } from "./context";

let server: PGLiteSocketServer;
let raw: PGlite;
let db: Database;
const PORT = 55_000 + Math.floor(Math.random() * 1000);

beforeAll(async () => {
  raw = await PGlite.create();
  server = new PGLiteSocketServer({ db: raw, port: PORT, host: "127.0.0.1" });
  await server.start();
  setDbForTesting(null);
  process.env.DATABASE_URL = `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres?sslmode=disable`;
  process.env.DATABASE_POOL_MAX = "1";
  db = await getDb();
  await migrate(db);
}, 60_000);

afterAll(async () => {
  delete process.env.DATABASE_URL;
  await db.close();
  await server.stop();
  await raw.close();
  setDbForTesting(null);
});

describe("pg driver", () => {
  it("connects with the pg driver and applies migrations", async () => {
    expect(db.driver).toBe("pg");
    const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM schema_migrations");
    expect(rows[0].n).toBeGreaterThanOrEqual(1);
  });

  it("rolls back failed transactions", async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.query("INSERT INTO users (email, password_hash) VALUES ('rollback@example.com','x')");
        throw new Error("abort");
      }),
    ).rejects.toThrow("abort");
    const { rows } = await db.query("SELECT 1 FROM users WHERE email='rollback@example.com'");
    expect(rows).toHaveLength(0);
  });

  it("enforces row level security through role switching", async () => {
    const ins = async (email: string) =>
      (await db.query<{ id: string }>("INSERT INTO users (email, password_hash) VALUES ($1,'x') RETURNING id", [email])).rows[0].id;
    const a = await ins("a@example.com");
    const b = await ins("b@example.com");
    await db.query("INSERT INTO investigations (user_id, target_input, target_kind, target_normalized, target) VALUES ($1,'t','website','t','{}')", [b]);
    const seen = await asUser({ id: a, role: "user" }, (q) => q.query("SELECT id FROM investigations"));
    expect(seen.rows).toHaveLength(0);
    // Role switch is transaction-local: the pooled connection is back to the owner afterwards.
    const after = await db.query<{ current_user: string }>("SELECT current_user");
    expect(after.rows[0].current_user).not.toBe("webaudit_app");
  });
});
