import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { RegisterState } from "../src/lib/types";

test.use({ serviceWorkers: "block" });

async function fixture(page: Page, many = false) {
  await page.addInitScript(() => {
    const fill = CanvasRenderingContext2D.prototype.fillText;
    const output: { text: string; y: number; height: number }[] = [];
    Object.assign(window, { reportDraws: output });
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
      if (this.canvas.width === 1620) output.push({ text, y, height: parseFloat(this.font.match(/([\d.]+)px/)?.[1] ?? "0") });
      if (maxWidth === undefined) fill.call(this, text, x, y);
      else fill.call(this, text, x, y, maxWidth);
    };
  });
  await page.goto(process.env.POS_TEST_APP_URL ?? "http://localhost:3020");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await expect(page.getByRole("button", { name: "Account and settings" })).toBeVisible();
  await page.evaluate((many) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("portable-pos-register", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction("registers", "readwrite"), store = tx.objectStore("registers");
      const get = store.get("demo-register-v2");
      get.onsuccess = () => {
        const state = get.result as RegisterState;
        const items = [
          { id: "milk", name: "Milk", unit: "L", group: "Stock" },
          { id: "syrup", name: "Vanilla syrup", unit: "L", group: "Prep" },
          { id: "pitcher", name: "Milk pitcher", unit: "piece", group: "Equipment" },
          ...Array.from({ length: many ? 77 : 3 }, (_, i) => ({ id: `supply-${i}`, name: `Supply ${String(i + 1).padStart(3, "0")} for the next shift`, unit: "piece", group: ["Stock", "Prep", "Equipment"][i % 3] })),
        ];
        state.business!.settings.stockItems = items;
        const bread = { id: "needed-bread", name: "Bread", category: "Bakery", price: 100, groups: [], stock: true };
        state.menu.push(bread);
        state.shift!.settings.stockItems = items;
        state.shift!.menu = [bread]; state.shift!.openingCash = 0;
        state.shift!.stock = { milk: 10, syrup: 5, pitcher: 1, "needed-bread": 10 };
        state.shift!.stockSets = [
          { stockId: "milk", amount: 2, at: state.shift!.openedAt },
          { stockId: "syrup", amount: 0, at: state.shift!.openedAt },
          { stockId: "needed-bread", amount: 1, at: state.shift!.openedAt },
        ];
        state.shift!.openingPhotos = []; state.shift!.closingPhotos = [];
        if (many) state.shift!.closingNeeds = items.map((item, i) => ({ stockId: item.id, name: item.name, unit: item.unit, group: item.group, amount: i + 1 }));
        state.shifts = [state.shift!]; state.sales = []; state.pending = [];
        state.expenses = [{ id: "rent", label: "Rent", amount: 1, source: "pocket", shiftId: state.shift!.id, createdAt: new Date().toISOString() }];
        state.bookings = state.bookings!.filter((booking) => booking.id === state.shift!.bookingId).map((booking) => ({
          ...booking, place: { name: "Needed list test" }, event: null, organizer: null,
          startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 3600000).toISOString(),
        }));
        store.put(state, "demo-register-v2");
      };
      tx.oncomplete = () => { db.close(); resolve(); }; tx.onabort = () => reject(tx.error);
    };
  }), many);
  await page.reload();
  await page.getByRole("button", { name: "Till", exact: true }).click();
}

async function saveEveryPage(page: Page) {
  const report = page.getByRole("dialog", { name: "Report", exact: true });
  const total = Number((await report.getByRole("navigation", { name: "Report pages" }).innerText()).match(/of (\d+)/)![1]);
  const files: import("@playwright/test").Download[] = [];
  page.on("download", (file) => files.push(file));
  await report.getByRole("button", { name: `Save ${total} photos`, exact: true }).click();
  await expect(report.getByRole("button", { name: "Save again", exact: true })).toBeEnabled({ timeout: 20000 });
  await expect.poll(() => files.length).toBe(total);
  for (const [index, file] of files.entries()) {
    expect(file.suggestedFilename()).toMatch(new RegExp(`page-${String(index + 1).padStart(4, "0")}\\.png$`));
    const bytes = await readFile((await file.path())!);
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1620, 2700]);
  }
  return total;
}

for (const width of [390, 1280]) test(`${width}px: low and out-of-stock items appear automatically without quantity entry and stay in the saved report`, async ({ page, context }, testInfo) => {
  await page.setViewportSize({ width, height: 844 });
  await fixture(page);
  await page.getByRole("button", { name: "Count drawer and close", exact: true }).click();
  const close = page.getByRole("dialog", { name: "Close shift", exact: true });
  await close.getByRole("button", { name: "Type the total", exact: true }).click();
  await close.getByRole("textbox", { name: "Cash on hand", exact: true }).fill("0");
  await close.getByRole("textbox", { name: "How many piece of Bread", exact: true }).fill("1");
  const needed = close.getByRole("region", { name: "Needed for next shift", exact: true });
  await expect(needed.getByText("Milk", { exact: true })).toBeVisible();
  await expect(needed.getByText("Vanilla syrup", { exact: true })).toBeVisible();
  await expect(needed.getByText("Bread", { exact: true })).toBeVisible();
  await expect(needed.getByText("Milk pitcher", { exact: true })).toHaveCount(0);
  await expect(needed.getByText("Stock · Low stock", { exact: true })).toBeVisible();
  await expect(needed.getByText("Prep · Out of stock", { exact: true })).toBeVisible();
  await expect(needed.getByRole("textbox")).toHaveCount(0);
  await expect(needed.getByRole("spinbutton")).toHaveCount(0);
  await expect(needed.getByRole("button", { name: "Remove needed Milk", exact: true })).toHaveCount(0);
  await needed.getByRole("button", { name: "Add", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Items needed", exact: true });
  const search = picker.getByRole("searchbox");
  await search.fill("Equipment");
  await picker.getByRole("button", { name: /^Milk pitcher / }).click();
  await picker.getByRole("button", { name: "Done · 1 selected", exact: true }).click();
  await expect(needed.getByText("Equipment · Needed", { exact: true })).toBeVisible();
  await needed.getByRole("button", { name: "Remove needed Milk pitcher", exact: true }).click();
  await expect(needed.getByText("Milk pitcher", { exact: true })).toHaveCount(0);
  await needed.getByRole("button", { name: "Add", exact: true }).click();
  await picker.getByRole("button", { name: /^Milk pitcher / }).click();
  await picker.getByRole("button", { name: "Done · 1 selected", exact: true }).click();
  await expect(picker).toBeHidden();
  await needed.getByRole("button", { name: "Add", exact: true }).click();
  await picker.getByRole("searchbox").fill("Ice tongs");
  await picker.getByRole("button", { name: /^Add “Ice tongs”/ }).click();
  const equipment = page.getByRole("dialog", { name: "New equipment", exact: true });
  await expect(equipment.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Ice tongs");
  await equipment.getByRole("button", { name: "Add to needed list", exact: true }).click();
  await expect(equipment).toBeHidden();
  await expect(needed.getByText("Ice tongs", { exact: true })).toBeVisible();
  await expect(needed.getByText("Milk pitcher", { exact: true })).toBeVisible();
  await expect(needed.getByText("Equipment · Needed", { exact: true })).toHaveCount(2);
  await expect(page.locator(".exit-ghost")).toHaveCount(0);
  await needed.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("closing-needed-items.png") });
  await context.setOffline(true);
  await close.getByRole("button", { name: "Close shift and see report", exact: true }).click();
  const pin = page.getByRole("dialog", { name: "Owner PIN", exact: true });
  for (const digit of "1234") await pin.getByRole("button", { name: digit, exact: true }).click();
  await pin.getByRole("button", { name: "Confirm", exact: true }).click();
  const report = page.getByRole("dialog", { name: "Report", exact: true });
  const preview = report.locator(".report-preview img");
  await expect(preview).toBeVisible();
  // The list shares the summary's pages instead of taking one of its own.
  while (await report.getByRole("button", { name: "Next report page" }).isEnabled()) {
    await report.getByRole("button", { name: "Next report page" }).click();
    await expect(preview).toBeVisible();
  }
  await expect(preview).toHaveAttribute("alt", /Shift report/);
  await page.screenshot({ path: testInfo.outputPath("needed-report-page.png") });
  await saveEveryPage(page);
  await report.getByRole("button", { name: "Close", exact: true }).click();
  await context.setOffline(false);
  await page.reload();
  await page.getByRole("button", { name: "Shifts", exact: true }).click();
  await page.getByRole("button", { name: /Needed list test/ }).click();
  const saved = page.getByRole("region", { name: "Needed for next shift", exact: true });
  await expect(saved.getByText("Low stock", { exact: true })).toHaveCount(2);
  await expect(saved.getByText("Out of stock", { exact: true })).toBeVisible();
  await expect(saved.getByText("Needed", { exact: true })).toHaveCount(2);
  await expect(saved.getByText("Ice tongs", { exact: true })).toBeVisible();
  await expect(saved.getByText("Milk pitcher", { exact: true })).toBeVisible();
});

test("long needed lists continue across bounded report images without dropping items", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page, true);
  await page.getByRole("button", { name: "Report so far", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Report", exact: true }).locator(".report-preview img")).toBeVisible();
  const total = await saveEveryPage(page);
  expect(total).toBeGreaterThan(3);
  const draws = await page.evaluate(() => (window as unknown as { reportDraws: { text: string; y: number; height: number }[] }).reportDraws);
  for (let i = 1; i <= 77; i++) expect(draws.some((row) => row.text === `Supply ${String(i).padStart(3, "0")} for the next shift`)).toBe(true);
  expect(draws.every((row) => row.y >= 0 && row.y + row.height <= 900)).toBe(true);
});

test("physical closing counts refresh automatic menu-stock needs without a requested quantity", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page);
  await page.getByRole("button", { name: "Count drawer and close", exact: true }).click();
  const close = page.getByRole("dialog", { name: "Close shift", exact: true });
  await close.getByRole("button", { name: "Type the total", exact: true }).click();
  await close.getByRole("textbox", { name: "Cash on hand", exact: true }).fill("0");
  const needed = close.getByRole("region", { name: "Needed for next shift", exact: true });
  const count = close.getByRole("textbox", { name: "How many piece of Bread", exact: true });
  await expect(needed.getByText("Bread", { exact: true })).toBeVisible();
  await count.fill("10");
  await expect(needed.getByText("Bread", { exact: true })).toHaveCount(0);
  await count.fill("0");
  await expect(needed.getByText("Menu items · Out of stock", { exact: true })).toBeVisible();
  await expect(needed.getByRole("textbox")).toHaveCount(0);
  await context.setOffline(true);
  await close.getByRole("button", { name: "Close shift and see report", exact: true }).click();
  const pin = page.getByRole("dialog", { name: "Owner PIN", exact: true });
  for (const digit of "1234") await pin.getByRole("button", { name: digit, exact: true }).click();
  await pin.getByRole("button", { name: "Confirm", exact: true }).click();
  const report = page.getByRole("dialog", { name: "Report", exact: true });
  const preview = report.locator(".report-preview img");
  await expect(preview).toBeVisible();
  while (await report.getByRole("button", { name: "Next report page" }).isEnabled()) {
    await report.getByRole("button", { name: "Next report page" }).click();
    await expect(preview).toBeVisible();
  }
  const drawn = await page.evaluate(() => (window as unknown as { reportDraws: { text: string }[] }).reportDraws.map((row) => row.text));
  expect(drawn).toContain("Menu items");
  expect(drawn).toContain("Bread");
  expect(drawn).toContain("Out of stock");
  expect(drawn).not.toContain("12 pieces");
  await saveEveryPage(page);
});
