/** Apply database migrations: `npm run db:migrate`. */
import { getDb, migrate } from "@/lib/db/client";

const db = await getDb();
const ran = db.driver === "pglite" ? [] : await migrate(db);
console.log(db.driver === "pglite" ? "Embedded database migrated on open." : ran.length ? `Applied: ${ran.join(", ")}` : "Database is up to date.");
await db.close();
