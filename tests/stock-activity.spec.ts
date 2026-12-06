import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

async function sellCroissant(page: Page) {
  await page.getByRole("button", { name: "Sell", exact: true }).click();
  await page.getByRole("button", { name: /^Add Butter Croissant,/ }).click();
  await page.getByRole("button", { name: /^Charge .* for 1 item/ }).click();
  await page.getByRole("dialog", { name: "Charge", exact: true }).getByRole("button", { name: "Exact", exact: true }).click();
  await page.getByRole("button", { name: "Slide to confirm sale", exact: true }).press("Enter");
  await page.getByRole("dialog", { name: "Sale complete" }).getByRole("button", { name: "New sale" }).click();
}

test("a stock item's activity lists the latest first and a Sale row opens those sales", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(process.env.POS_TEST_APP_URL ?? "http://localhost:3000");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await sellCroissant(page);
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await page.getByRole("button", { name: /Croissant/ }).first().click();
  const sheet = page.getByRole("dialog").last();
  const rows = sheet.locator(".card-list").last().locator(".list-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText(/Sale|Sold/);
  await expect(rows.last()).not.toContainText(/Sale|Sold/);
  await rows.first().click();
  await expect(page.getByRole("button", { name: "Remove item Butter Croissant" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Receipt .*Butter Croissant/ })).toHaveCount(1);
});
