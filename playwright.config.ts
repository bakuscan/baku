import os from "node:os";
import path from "node:path";

import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3287);
const dataDir = path.join(os.tmpdir(), `webaudit-e2e-${Date.now()}`);

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 180_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // Requires `npm run build` first.
    command: `npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    timeout: 120_000,
    reuseExistingServer: false,
    env: { WEBAUDIT_DATA_DIR: dataDir, WORKER_MODE: "inline", ADMIN_WALLETS: "", X_BOT_ENABLED: "off" },
  },
});
