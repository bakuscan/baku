/** Shared helpers for database tests: a fresh, migrated in-memory PGlite. */
import { createPglite, migrate, setDbForTesting, type Database } from "@/lib/db/client";

export async function freshDb(): Promise<Database> {
  const db = await createPglite();
  await migrate(db);
  setDbForTesting(db);
  return db;
}

export async function insertUser(db: Database, email: string, role: "user" | "admin" = "user"): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "INSERT INTO users (email, password_hash, role) VALUES ($1, 'x', $2) RETURNING id",
    [email, role],
  );
  return rows[0].id;
}
