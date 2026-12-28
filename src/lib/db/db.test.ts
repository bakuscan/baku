import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { freshDb, insertUser } from "../../../tests/db";
import { migrate, type Database } from "./client";
import { asUser } from "./context";

let db: Database;
let alice: string;
let bob: string;
let admin: string;

beforeAll(async () => {
  db = await freshDb();
  alice = await insertUser(db, "alice@example.com");
  bob = await insertUser(db, "bob@example.com");
  admin = await insertUser(db, "admin@example.com", "admin");
  for (const [user, target] of [
    [alice, "https://alice.example"],
    [bob, "https://bob.example"],
  ]) {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO investigations (user_id, target_input, target_kind, target_normalized, target)
       VALUES ($1, $2, 'website', $2, '{}') RETURNING id`,
      [user, target],
    );
    await db.query(
      `INSERT INTO findings (investigation_id, module, category, title, severity, status, confidence, explanation)
       VALUES ($1, 'website', 'website', 't', 'low', 'heuristic', 0.5, 'e')`,
      [rows[0].id],
    );
  }
}, 30_000);

afterAll(async () => {
  await db.close();
});

describe("migrations", () => {
  it("are idempotent", async () => {
    expect(await migrate(db)).toEqual([]);
  });

  it("seed blockchain networks from the registry", async () => {
    const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM blockchain_networks");
    expect(rows[0].n).toBeGreaterThanOrEqual(8);
  });
});

describe("row level security", () => {
  it("restricts investigations to their owner", async () => {
    const rows = await asUser({ id: alice, role: "user" }, (q) =>
      q.query<{ target_input: string }>("SELECT target_input FROM investigations"),
    );
    expect(rows.rows.map((r) => r.target_input)).toEqual(["https://alice.example"]);
  });

  it("restricts child tables through the parent investigation", async () => {
    const rows = await asUser({ id: bob, role: "user" }, (q) => q.query("SELECT id FROM findings"));
    expect(rows.rows).toHaveLength(1);
  });

  it("blocks writes on behalf of another user", async () => {
    await expect(
      asUser({ id: alice, role: "user" }, (q) =>
        q.query(
          `INSERT INTO investigations (user_id, target_input, target_kind, target_normalized, target)
           VALUES ($1, 'x', 'website', 'x', '{}')`,
          [bob],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("denies writes to results tables entirely", async () => {
    await expect(
      asUser({ id: alice, role: "user" }, (q) => q.query("DELETE FROM findings")),
    ).rejects.toThrow(/permission denied/);
  });

  it("lets admins read across users", async () => {
    const rows = await asUser({ id: admin, role: "admin" }, (q) => q.query("SELECT id FROM investigations"));
    expect(rows.rows).toHaveLength(2);
  });

  it("hides users' rows from each other", async () => {
    const rows = await asUser({ id: alice, role: "user" }, (q) => q.query<{ email: string }>("SELECT email FROM users"));
    expect(rows.rows.map((r) => r.email)).toEqual(["alice@example.com"]);
  });

  it("rejects non-uuid actor ids", async () => {
    await expect(asUser({ id: "1; DROP TABLE users", role: "user" }, async () => 1)).rejects.toThrow();
  });
});
