/**
 * Browser end-to-end tests against a production build. The investigation
 * test fetches https://example.com (a stable, IANA-reserved demo site).
 */
import { expect, test } from "@playwright/test";

import { connectTestWallet } from "./wallet";

const register = (page: Parameters<typeof connectTestWallet>[0]) => connectTestWallet(page, "/scan");

test.describe.configure({ mode: "serial" });

test("the theme button switches to light and the choice survives a reload", async ({ page }) => {
  await page.goto("/");
  const html = page.locator("html");
  await expect(html).toHaveClass(/\bdark\b/);
  await page.locator(".hm-dock").getByRole("button", { name: /light and dark theme/ }).click();
  await expect(html).not.toHaveClass(/\bdark\b/);
  await page.reload();
  await expect(html).not.toHaveClass(/\bdark\b/);
});

test("protected pages redirect anonymous visitors to connect a wallet", async ({ page }) => {
  await page.goto("/history");
  await expect(page).toHaveURL(/\/login\?next=%2Fhistory/);
  await expect(page.getByRole("heading", { name: "Connect wallet" })).toBeVisible();
});

test("without a wallet extension the page explains what to install", async ({ page }) => {
  await page.goto("/register");
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByText("No browser wallet found.")).toBeVisible();
});

test("the dashboard shows Community to visitors", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Community" })).toBeVisible();
  await expect(page.getByText("@bakubots is not switched on yet")).toBeVisible();
});

let reportUrl = "";

test("a user can run an investigation and read the report", async ({ page }) => {
  await register(page);

  // Client-side + server-side validation, including SSRF rejection.
  const input = page.getByLabel("What should we investigate?");
  await input.fill("http://169.254.169.254/latest/meta-data");
  await expect(page.getByText(/not publicly routable/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Start investigation" })).toBeDisabled();

  await input.fill("https://example.com");
  await page.getByRole("button", { name: "Start investigation" }).click();

  // Live view driven by real job state over SSE.
  await page.waitForURL(/\/scan\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Validating target").first()).toBeVisible({ timeout: 30_000 });
  // Finishing opens the score popup; its link leads to the report.
  const popup = page.getByRole("dialog", { name: "Scan complete" });
  await expect(popup).toBeVisible({ timeout: 150_000 });
  await expect(popup.getByText(/^\d+$/).first()).toBeVisible();
  await popup.getByRole("link", { name: "View full report" }).click();

  await page.waitForURL(/\/report\/[0-9a-f-]{36}$/);
  reportUrl = page.url();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Website analysis" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Evidence references/ })).toBeVisible();
  // Not every module applies to a plain website; skipped modules say so instead of scoring zero.
  await expect(page.getByText(/Missing data is excluded from scoring/).first()).toBeVisible();

  const json = await page.request.get(reportUrl.replace("/report/", "/api/reports/") + "/json");
  expect(json.status()).toBe(200);
  const body = await json.json();
  expect(body.schema).toBe("webaudit.report/v1");
  expect(body.investigation.user_id).toBeUndefined();

  // History lists it.
  await page.goto("/history");
  await expect(page.getByRole("link", { name: "https://example.com" })).toBeVisible();
});

test("reports are private to their owner", async ({ page }) => {
  test.skip(!reportUrl, "depends on the previous test");
  await register(page);
  await page.goto(reportUrl);
  await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
  const json = await page.request.get(reportUrl.replace("/report/", "/api/reports/") + "/json");
  expect(json.status()).toBe(404);
});

test("cookie-authenticated API rejects cross-origin writes", async ({ page }) => {
  await register(page);
  const res = await page.request.post("/api/investigations", {
    data: { target: "https://example.com" },
    headers: { origin: "https://evil.example" },
  });
  expect(res.status()).toBe(403);
});

test("security headers are set on pages", async ({ page }) => {
  const res = await page.goto("/");
  const h = res!.headers();
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["x-content-type-options"]).toBe("nosniff");
});
