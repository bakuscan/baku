/**
 * Captures screenshots of key screens for visual review (desktop + mobile)
 * and checks PDF export. Screenshots land in test-results/screens/.
 */
import { expect, test } from "@playwright/test";

import { connectTestWallet } from "./wallet";

const out = (name: string) => `test-results/screens/${name}.png`;

test("key screens render without horizontal overflow", async ({ page }) => {
  await connectTestWallet(page, "/scan");

  await page.getByLabel("What should we investigate?").fill("https://example.com");
  await page.getByRole("button", { name: "Start investigation" }).click();
  await page.waitForURL(/\/scan\/[0-9a-f-]{36}$/);
  await page.getByRole("tab", { name: /Stages/ }).waitFor();
  await page.screenshot({ path: out("live"), fullPage: true });
  await page.getByRole("dialog", { name: "Scan complete" }).waitFor({ timeout: 150_000 });
  await page.screenshot({ path: out("scan-complete") });
  await page.getByRole("link", { name: "View full report" }).click();
  await page.waitForURL(/\/report\//);
  await page.getByRole("heading", { name: "Overview" }).waitFor();
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: out("report"), fullPage: true });

  const pdf = await page.request.get(page.url().replace("/report/", "/api/reports/") + "/pdf");
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");

  for (const [path, name] of [["/", "home"], ["/dashboard", "dashboard"], ["/methodology", "methodology"], ["/settings", "settings"]] as const) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await page.getByRole("heading", { level: 1 }).first().waitFor();
    await page.screenshot({ path: out(name), fullPage: true });
  }

  await page.setViewportSize({ width: 390, height: 844 });
  for (const [path, name] of [["/", "mobile-home"], ["/dashboard", "mobile-dashboard"], ["/history", "mobile-history"]] as const) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow, `${path} overflows at 390px`).toBe(false);
    await page.screenshot({ path: out(name), fullPage: true });
  }
});
