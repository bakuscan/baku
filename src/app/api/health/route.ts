import { connection } from "next/server";

import packageJson from "../../../../package.json";

export async function GET() {
  // Health must reflect the live process, never a build-time snapshot.
  await connection();
  return Response.json({
    status: "ok",
    service: "webaudit-ai",
    version: packageJson.version,
    time: new Date().toISOString(),
  });
}
