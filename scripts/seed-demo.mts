/**
 * Seeds a demo account with ONE report produced from the TEST DATA fixture
 * (fictional "Testcoin"). The report carries a permanent TEST DATA banner.
 *   npm run seed:demo -- 0xYourWalletAddress
 * Connect that wallet in the app to see the report.
 */
import { findOrCreateWalletUser } from "@/lib/auth/users";
import { isEvmAddress } from "@/lib/auth/wallet";
import { getDb } from "@/lib/db/client";
import { asSystem } from "@/lib/db/context";
import { runInvestigation } from "@/lib/investigation/engine";
import { createInvestigation } from "@/lib/investigation/service";

import { TEST_SITE, mockHttp } from "../tests/fixtures/test-project";

process.env.WEBAUDIT_BROWSER = "off"; // the fixture has no real website to render

const wallet = process.argv[2]?.trim() ?? "";
if (!isEvmAddress(wallet)) {
  console.error("Usage: npm run seed:demo -- 0xYourWalletAddress");
  process.exit(1);
}
const userId = await findOrCreateWalletUser({ address: wallet, displayName: "Demo (TEST DATA)" });
const user = { id: userId, wallet, role: "user" as const, displayName: "Demo", plan: "free" as const };
const id = await createInvestigation(user, TEST_SITE);
await asSystem((q) => q.query("UPDATE investigation_jobs SET status='completed' WHERE investigation_id=$1", [id]));
await runInvestigation(id, { http: mockHttp(), testData: true });
console.log(`TEST DATA report: /report/${id}`);
await (await getDb()).close();
