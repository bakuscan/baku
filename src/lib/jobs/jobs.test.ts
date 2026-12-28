import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { freshDb, insertUser } from "../../../tests/db";
import type { Database } from "../db/client";
import { claimJob, enqueue, failJob, recoverStaleJobs } from "./queue";
import { purgeExpiredInvestigations, scheduleMonitors } from "./worker";

let db: Database;
let user: string;

beforeAll(async () => {
  process.env.WEBAUDIT_DATA_DIR = `${process.env.TEMP ?? "/tmp"}/webaudit-jobs-${Date.now()}`;
  db = await freshDb();
  user = await insertUser(db, "jobs@example.com");
}, 30_000);
afterAll(() => db.close());

async function investigation(createdDaysAgo = 0, status = "queued") {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO investigations (user_id, target_input, target_kind, target_normalized, target, status, created_at)
     VALUES ($1,'x','website','x','{}',$2, now() - ($3 || ' days')::interval) RETURNING id`,
    [user, status, String(createdDaysAgo)],
  );
  return rows[0].id;
}

describe("job queue", () => {
  it("claims each job exactly once", async () => {
    const id = await investigation();
    await enqueue(db, { type: "investigation", investigationId: id });
    const [a, b] = await Promise.all([claimJob("w1"), claimJob("w2")]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect(await claimJob("w3")).toBeNull();
  });

  it("retries with backoff, then fails permanently", async () => {
    await enqueue(db, { type: "investigation", investigationId: await investigation(), maxAttempts: 2 });
    const job = (await claimJob("w"))!;
    expect(await failJob(job, "boom")).toBe("retrying");
    expect(await claimJob("w")).toBeNull(); // backoff delays the retry
    await db.query("UPDATE investigation_jobs SET run_after = now() WHERE id=$1", [job.id]);
    const again = (await claimJob("w"))!;
    expect(again.attempts).toBe(2);
    expect(await failJob(again, "boom")).toBe("failed");
  });

  it("recovers jobs abandoned by crashed workers", async () => {
    await enqueue(db, { type: "investigation", investigationId: await investigation() });
    const job = (await claimJob("dead-worker"))!;
    await db.query("UPDATE investigation_jobs SET locked_at = now() - interval '1 hour' WHERE id=$1", [job.id]);
    expect(await recoverStaleJobs(20)).toBe(1);
    expect((await claimJob("w"))?.id).toBe(job.id);
  });

  it("schedules due watchlist checks once", async () => {
    await db.query("INSERT INTO watchlists (user_id, name, target_normalized, target) VALUES ($1,'w','t','{}')", [user]);
    expect(await scheduleMonitors()).toBe(1);
    expect(await scheduleMonitors()).toBe(0);
  });

  it("purges finished investigations past plan retention", async () => {
    const old = await investigation(40, "completed");
    const recent = await investigation(5, "completed");
    const running = await investigation(40, "running");
    expect(await purgeExpiredInvestigations()).toBeGreaterThanOrEqual(1);
    const { rows } = await db.query<{ id: string }>("SELECT id FROM investigations WHERE id = ANY($1::uuid[])", [[old, recent, running]]);
    expect(rows.map((r) => r.id).sort()).toEqual([recent, running].sort());
  });
});
