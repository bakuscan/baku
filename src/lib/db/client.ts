/**
 * Database access. One interface, two drivers:
 * - `pg` Pool when DATABASE_URL is set (Postgres / Supabase in production).
 * - Embedded PGlite (real Postgres compiled to WASM) for local development
 *   and tests. Data lives in WEBAUDIT_DATA_DIR (default `.data/pglite`).
 *
 * The client is a process-wide singleton on globalThis so separate module
 * graphs inside one Next.js server never open the same PGlite directory twice.
 */
import { AsyncResource } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";

/**
 * Database work runs in an async context captured at server start, outside
 * any request. Next.js instruments the request context (e.g. it flags
 * Date.now() during prerendering) and the embedded WASM database reads the
 * clock internally; isolating driver calls keeps the two from interfering.
 */
type Runner = <T>(fn: () => Promise<T>) => Promise<T>;
const ROOT_KEY = Symbol.for("webaudit.db.rootRunner");
type GlobalWithRunner = typeof globalThis & { [ROOT_KEY]?: Runner };

export function captureRootContext() {
  const g = globalThis as GlobalWithRunner;
  g[ROOT_KEY] ??= AsyncResource.bind(<T,>(fn: () => Promise<T>) => fn()) as Runner;
}

function inRoot<T>(fn: () => Promise<T>): Promise<T> {
  const run = (globalThis as GlobalWithRunner)[ROOT_KEY];
  return run ? run(fn) : fn();
}

export interface QueryResult<T> {
  rows: T[];
}

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export interface Database extends Queryable {
  readonly driver: "pg" | "pglite";
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

async function createPg(url: string): Promise<Database> {
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: url, max: Number(process.env.DATABASE_POOL_MAX ?? 10) });
  return {
    driver: "pg",
    async query<T>(sql: string, params?: unknown[]) {
      const r = await inRoot(() => pool.query(sql, params as unknown[]));
      return { rows: r.rows as T[] };
    },
    async exec(sql) {
      await inRoot(() => pool.query(sql));
    },
    transaction: (fn) => inRoot(async () => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const tx: Queryable = {
          async query<T>(sql: string, params?: unknown[]) {
            const r = await client.query(sql, params as unknown[]);
            return { rows: r.rows as T[] };
          },
        };
        const out = await fn(tx);
        await client.query("COMMIT");
        return out;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    }),
    async close() {
      await pool.end();
    },
  };
}

export async function createPglite(dataDir?: string): Promise<Database> {
  const { PGlite } = await import("@electric-sql/pglite");
  if (dataDir) fs.mkdirSync(dataDir, { recursive: true });
  const db = dataDir ? await PGlite.create(dataDir) : await PGlite.create();
  return {
    driver: "pglite",
    async query<T>(sql: string, params?: unknown[]) {
      const r = await inRoot(() => db.query<T>(sql, params as unknown[]));
      return { rows: r.rows };
    },
    async exec(sql) {
      await inRoot(() => db.exec(sql));
    },
    async transaction(fn) {
      return inRoot(() => db.transaction(async (tx) =>
        fn({
          async query<T>(sql: string, params?: unknown[]) {
            const r = await tx.query<T>(sql, params as unknown[]);
            return { rows: r.rows };
          },
        }),
      ));
    },
    async close() {
      await db.close();
    },
  };
}

// ---------------------------------------------------------------- migrations

export function migrationsDir(): string {
  return path.join(process.cwd(), "db", "migrations");
}

export async function migrate(db: Database, dir = migrationsDir()): Promise<string[]> {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const applied = new Set(
    (await db.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name),
  );
  // Migrations are shipped as files next to the app (see Dockerfile), not bundled.
  const files = fs
    .readdirSync(/* turbopackIgnore: true */ dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const ran: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ dir, file), "utf8");
    await db.exec(`BEGIN;\n${sql}\n;INSERT INTO schema_migrations(name) VALUES ('${file.replace(/'/g, "''")}');\nCOMMIT;`);
    ran.push(file);
  }
  await seedReferenceData(db);
  return ran;
}

async function seedReferenceData(db: Database) {
  const { CHAINS } = await import("@/lib/chains/registry");
  for (const c of CHAINS) {
    await db.query(
      `INSERT INTO blockchain_networks (id, name, family, evm_chain_id, native_symbol, explorer_url)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, family = EXCLUDED.family,
         evm_chain_id = EXCLUDED.evm_chain_id, native_symbol = EXCLUDED.native_symbol, explorer_url = EXCLUDED.explorer_url`,
      [c.id, c.name, c.family, c.evmChainId ?? null, c.nativeSymbol, c.explorer.baseUrl],
    );
  }
}

// ---------------------------------------------------------------- singleton

const globalKey = Symbol.for("webaudit.db");
type GlobalWithDb = typeof globalThis & { [globalKey]?: Promise<Database> };

export function dataDir(): string {
  return process.env.WEBAUDIT_DATA_DIR?.trim() || path.join(process.cwd(), ".data");
}

export function getDb(): Promise<Database> {
  const g = globalThis as GlobalWithDb;
  if (!g[globalKey]) {
    g[globalKey] = (async () => {
      const url = process.env.DATABASE_URL;
      const db = url ? await createPg(url) : await createPglite(path.join(dataDir(), "pglite"));
      // Embedded databases migrate on boot; managed Postgres runs `npm run db:migrate`.
      if (db.driver === "pglite" || process.env.DATABASE_AUTO_MIGRATE === "true") await migrate(db);
      return db;
    })().catch((e) => {
      delete g[globalKey];
      throw e;
    });
  }
  return g[globalKey]!;
}

/** Test helper: install a specific database as the process singleton. */
export function setDbForTesting(db: Database | null) {
  const g = globalThis as GlobalWithDb;
  if (db) g[globalKey] = Promise.resolve(db);
  else delete g[globalKey];
}
