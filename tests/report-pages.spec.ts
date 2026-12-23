import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { demoBootstrap } from "../src/lib/demo";
import { makeSale } from "../src/lib/domain";
import type { RegisterState } from "../src/lib/types";

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

async function openReport(page: Page, { photos = 3, broken = false, stock = 0, expenses = 0, native = false, short = false, receiptLines = 0, people = 0 } = {}) {
  if (!native) await page.addInitScript(() => {
    Object.defineProperty(navigator, "canShare", { value: () => false, configurable: true });
  });
  await page.goto(process.env.POS_TEST_APP_URL ?? "http://localhost:3010");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await expect(page.getByRole("button", { name: "Account and settings" })).toBeVisible();
  const demo = demoBootstrap("report-pages");
  const item = demo.menu.find((p) => p.name === "Butter Croissant")!;
  const sale = makeSale({ id: "evidence-sale", shift: demo.shift!, sequence: 1, cart: [{ productId: item.id, quantity: 1, optionIds: [] }], tender: "cash", received: item.price, soldOut: [], createdAt: new Date().toISOString() });
  if (receiptLines) {
    sale.lines = Array.from({ length: receiptLines }, (_, i) => ({ ...sale.lines[0], name: `Receipt item ${i + 1}`, options: [] }));
    sale.subtotal = sale.total = sale.received = item.price * receiptLines;
  }
  sale.proofs = Array.from({ length: photos }, (_, i) => broken && i === photos - 1 ? "/missing-proof-export.svg" :
    "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="${i % 2 ? "#e7f2ff" : "#faf1de"}"/><text x="30" y="100" font-family="sans-serif" font-size="24">Sample photo ${i + 1}</text><text x="30" y="145" font-family="sans-serif" font-size="18">Receipt evidence</text></svg>`));
  await page.evaluate(({ sale, stock, expenses, short, people }) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("portable-pos-register", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("registers", "readwrite");
      const store = tx.objectStore("registers");
      const get = store.get("demo-register-v2");
      get.onsuccess = () => {
        const state = get.result as RegisterState;
        sale.shiftId = state.shift!.id;
        state.sales = [sale];
        state.pending = [];
        if (short) {
          state.shift!.settings.stockItems = []; state.shift!.stock = {};
          state.shift!.openingCash = 0; state.expenses = [];
          state.me!.name = "Short report cashier";
          state.bookings = state.bookings!.filter((booking) => booking.id === state.shift!.bookingId).map((booking) => ({
            ...booking, place: null, event: null, organizer: null,
            staff: [{ memberId: state.me!.memberId, name: state.me!.name, role: "cashier" }],
          }));
        }
        if (people) state.bookings = state.bookings!.map((booking) => booking.id !== state.shift!.bookingId ? booking : {
          ...booking, staff: Array.from({ length: people }, (_, i) => ({ memberId: `person-${i}`, name: `Report teammate ${i + 1}`, role: "cashier" })),
        });
        if (stock) {
          state.shift!.settings.stockItems = Array.from({ length: stock }, (_, i) => ({ id: `stock-${i}`, name: `Export stock ${i + 1}`, unit: "piece" }));
          state.shift!.stock = Object.fromEntries(state.shift!.settings.stockItems.map((item) => [item.id, 10]));
        }
        if (expenses) state.expenses = Array.from({ length: expenses }, (_, i) => ({ id: `expense-${i}`, shiftId: state.shift!.id, createdAt: sale.createdAt, label: `Export expense ${i + 1}`, amount: 100, source: "till", by: "Ana Cruz" }));
        state.shifts = [state.shift!];
        store.put(state, "demo-register-v2");
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }), { sale, stock, expenses, short, people });
  await page.reload();
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await page.getByRole("button", { name: "Report so far", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: /report$/i });
  await expect(sheet.locator(".report-preview img")).toBeVisible();
  return sheet;
}

function pageCount(sheet: ReturnType<Page["getByRole"]>) {
  return sheet.getByRole("navigation", { name: "Report pages" }).innerText().then((text) => Number(text.match(/of (\d+)/)![1]));
}

async function trackReportText(page: Page) {
  await page.addInitScript(() => {
    const original = CanvasRenderingContext2D.prototype.fillText;
    const rows: { text: string; y: number }[] = [];
    Object.assign(window, { reportTextDraws: rows });
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
      if (this.canvas.width === 1620) rows.push({ text, y });
      if (maxWidth === undefined) original.call(this, text, x, y);
      else original.call(this, text, x, y, maxWidth);
    };
  });
}

function reportTextDraws(page: Page) {
  return page.evaluate(() => (window as unknown as { reportTextDraws: { text: string; y: number }[] }).reportTextDraws);
}

async function downloadsFrom(page: Page, count: number, action: () => Promise<unknown>) {
  const downloads: import("@playwright/test").Download[] = [];
  const collect = (download: import("@playwright/test").Download) => downloads.push(download);
  page.on("download", collect);
  try {
    await action();
    await expect.poll(() => downloads.length, { timeout: 15000 }).toBe(count);
    for (const download of downloads) {
      expect(download.suggestedFilename()).toMatch(/page-\d+\.png$/);
      const image = await readFile((await download.path())!);
      expect(image.subarray(1, 4).toString()).toBe("PNG");
      expect(image.readUInt32BE(16)).toBe(1620);
      expect(image.readUInt32BE(20)).toBe(2700);
    }
    return downloads.map((download) => download.suggestedFilename());
  } finally { page.off("download", collect); }
}

for (const width of [390, 1280]) test(`${width}px: clear preview and one Save downloads every image`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 844 });
  const sheet = await openReport(page);
  await expect(sheet.getByRole("heading", { name: "Report", exact: true })).toBeVisible();
  await expect(sheet.locator(".sheet-foot").getByRole("button")).toHaveCount(1);
  const count = await pageCount(sheet);
  const next = sheet.getByRole("button", { name: "Next report page" });
  while (!await sheet.locator(".report-preview img").getAttribute("alt").then((alt) => alt?.includes("Photo 1 of 3"))) {
    await next.click();
    await expect(sheet.locator(".report-preview img")).toBeVisible();
  }
  const image = sheet.locator(".report-preview img");
  await expect(image).toHaveCSS("object-fit", "contain");
  const imageBox = (await image.boundingBox())!;
  const footerBox = (await sheet.locator(".sheet-foot").boundingBox())!;
  expect(imageBox.y + imageBox.height).toBeLessThanOrEqual(footerBox.y);
  await expect(sheet).toHaveCSS("opacity", "1");
  await page.screenshot({ path: testInfo.outputPath("report.png") });
  await page.context().setOffline(true);
  const save = sheet.getByRole("button", { name: `Save ${count} photos`, exact: true });
  const names = await downloadsFrom(page, count, () => save.click());
  expect(names.every((name, i) => name.endsWith(`page-${String(i + 1).padStart(4, "0")}.png`))).toBe(true);
  await expect(sheet.getByRole("button", { name: "Save again", exact: true })).toBeEnabled();
});

test("one click downloads all pages even beyond twelve photos", async ({ page }) => {
  const sheet = await openReport(page, { photos: 15 });
  const count = await pageCount(sheet);
  const names = await downloadsFrom(page, count, () => sheet.getByRole("button", { name: `Save ${count} photos`, exact: true }).click());
  expect(names.length).toBeGreaterThan(15);
  expect(new Set(names).size).toBe(count);
  expect(names.at(-1)).toMatch(new RegExp(`page-${String(count).padStart(4, "0")}\\.png$`));
});

test("Save downloads PNGs even when device sharing is available", async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { shareCalls: 0 });
    Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
    Object.defineProperty(navigator, "share", { configurable: true, value: async () => {
      (window as unknown as { shareCalls: number }).shareCalls++;
    } });
  });
  const sheet = await openReport(page, { native: true });
  const count = await pageCount(sheet);
  await downloadsFrom(page, count, () => sheet.getByRole("button", { name: `Save ${count} photos`, exact: true }).click());
  expect(await page.evaluate(() => (window as unknown as { shareCalls: number }).shareCalls)).toBe(0);
});

test("a missing photo resumes without re-downloading earlier images", async ({ page }) => {
  const sheet = await openReport(page, { photos: 3, broken: true });
  const count = await pageCount(sheet);
  const before = await downloadsFrom(page, count - 1, () => sheet.getByRole("button", { name: `Save ${count} photos`, exact: true }).click());
  await expect(sheet.getByRole("alert")).toContainText("photo 3 of 3 for receipt #1-001");
  await page.route("**/missing-proof-export.svg", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="blue"/></svg>' }));
  const after = await downloadsFrom(page, 1, () => sheet.getByRole("button", { name: "Resume saving", exact: true }).click());
  expect(new Set([...before, ...after]).size).toBe(count);
  await expect(sheet.getByRole("button", { name: "Save again", exact: true })).toBeEnabled();
});

test("Stop leaves a resume action and continues from the next image", async ({ page }) => {
  const sheet = await openReport(page, { photos: 15 });
  const count = await pageCount(sheet);
  const started: string[] = [];
  const collect = (download: import("@playwright/test").Download) => started.push(download.suggestedFilename());
  page.on("download", collect);
  await sheet.getByRole("button", { name: `Save ${count} photos`, exact: true }).click();
  await expect.poll(() => started.length).toBeGreaterThan(0);
  await sheet.getByRole("button", { name: "Stop", exact: true }).click();
  const resume = sheet.getByRole("button", { name: "Resume saving", exact: true });
  await expect(resume).toBeEnabled();
  const stopped = started.length;
  expect(stopped).toBeLessThan(count);
  await resume.click();
  await expect(sheet.getByRole("button", { name: "Save again", exact: true })).toBeEnabled({ timeout: 15000 });
  expect(started).toHaveLength(count);
  expect(new Set(started).size).toBe(count);
  page.off("download", collect);
});

test("overflow options retain saving one photo, copy, and the text view", async ({ page }) => {
  const sheet = await openReport(page, { photos: 2 });
  await sheet.getByRole("button", { name: "Next report page" }).click();
  await expect(sheet.locator(".report-preview img")).toBeVisible();
  const options = sheet.getByRole("button", { name: "Report options", exact: true });
  await options.click();
  await downloadsFrom(page, 1, () => page.getByRole("menuitem", { name: "Save this photo", exact: true }).click());
  await options.click();
  await page.getByRole("menuitem", { name: "View as text", exact: true }).click();
  await expect(sheet.locator("pre")).toContainText("POP POS");
  await expect(sheet.getByRole("navigation", { name: "Report pages" })).toHaveCount(0);
  await options.click();
  await expect(page.getByRole("menuitem", { name: "Copy text", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "View photos", exact: true }).click();
  await expect(sheet.locator(".report-preview img")).toBeVisible();
});

test("long stock and expense sections remain bounded pages", async ({ page }) => {
  await trackReportText(page);
  const sheet = await openReport(page, { photos: 0, stock: 30, expenses: 40, people: 12 });
  const count = await pageCount(sheet);
  expect(count).toBeGreaterThan(6);
  const next = sheet.getByRole("button", { name: "Next report page" });
  for (let i = 0; i < count; i++) {
    const image = sheet.locator(".report-preview img");
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalHeight)).toBe(2700);
    if (i < count - 1) await next.click();
  }
  await expect(next).toBeDisabled();
  const rows = await reportTextDraws(page);
  for (let i = 1; i <= 12; i++) expect(rows.some((row) => row.text === `Report teammate ${i}`)).toBe(true);
  for (let i = 1; i <= 30; i++) expect(rows.some((row) => row.text === `Export stock ${i}`)).toBe(true);
  for (let i = 1; i <= 40; i++) expect(rows.some((row) => row.text === `Export expense ${i}`)).toBe(true);
  expect(rows.every((row) => row.y >= 0 && row.y < 900)).toBe(true);
});

test("a short report retains cashier, item and cash details on one HD image", async ({ page }, testInfo) => {
  await trackReportText(page);
  const sheet = await openReport(page, { photos: 0, short: true });
  expect(await pageCount(sheet)).toBe(1);
  const rows = await reportTextDraws(page);
  for (const text of ["On shift", "Short report cashier", "Cashier", "What sold", "Butter Croissant", "Expected in the drawer", "Float", "cash", "sales"])
    expect(rows.some((row) => row.text.trim() === text)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("short-report-hd.png") });
  const exported = page.waitForEvent("download");
  await downloadsFrom(page, 1, () => sheet.getByRole("button", { name: "Save 1 photo", exact: true }).click());
  await (await exported).saveAs(testInfo.outputPath("short-report-hd-export.png"));
});

for (const [receiptLines, photos] of [[9, 1], [20, 2]]) test(`a ${receiptLines}-item receipt keeps full details with its ${photos} photos`, async ({ page }, testInfo) => {
  await trackReportText(page);
  const sheet = await openReport(page, { photos, short: true, receiptLines });
  expect(await pageCount(sheet)).toBe(photos + 1);
  for (let photo = 1; photo <= photos; photo++) {
    await sheet.getByRole("button", { name: "Next report page" }).click();
    await expect(sheet.locator(".report-preview img")).toHaveAttribute("alt", new RegExp(`Photo ${photo} of ${photos}`));
  }
  const rows = await reportTextDraws(page);
  for (let i = 1; i <= receiptLines; i++) expect(rows.some((row) => row.text === `Receipt item ${i}`)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("receipt-details-hd.png") });
  const exported: import("@playwright/test").Download[] = [];
  page.on("download", (file) => exported.push(file));
  await downloadsFrom(page, photos + 1, () => sheet.getByRole("button", { name: `Save ${photos + 1} photos`, exact: true }).click());
  await exported[1].saveAs(testInfo.outputPath("receipt-details-hd-export.png"));
});

test("on a computer, Save says where the photos went", async ({ page }) => {
  const sheet = await openReport(page, { photos: 1 });
  const count = await pageCount(sheet);
  await downloadsFrom(page, count, () => sheet.getByRole("button", { name: `Save ${count} photos`, exact: true }).click());
  await expect(sheet.getByRole("status").filter({ hasText: `Saved ${count} photos to Downloads` })).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1" });

  async function stubShare(page: Page, outcome: "save" | "cancel" = "save") {
    await page.addInitScript((outcome) => {
      const calls: { names: string[]; types: string[]; sizes: number[]; heights: number[]; activated: boolean }[] = [];
      Object.assign(window, { shareCalls: calls });
      Object.defineProperty(navigator, "canShare", { configurable: true, value: (data: ShareData) => Boolean(data.files?.length) });
      Object.defineProperty(navigator, "share", { configurable: true, value: async (data: ShareData) => {
        const files = data.files ?? [];
        // The share sheet only opens while the tap is still active, as on iPhone.
        const activated = navigator.userActivation.isActive;
        const heights = await Promise.all(files.map(async (file) => new DataView(await file.slice(16, 24).arrayBuffer()).getUint32(4)));
        calls.push({ names: files.map((f) => f.name), types: files.map((f) => f.type), sizes: files.map((f) => f.size), heights, activated });
        if (outcome === "cancel") throw new DOMException("Share canceled", "AbortError");
      } });
    }, outcome);
  }
  const shareCalls = (page: Page) => page.evaluate(() => (window as unknown as { shareCalls: { names: string[]; types: string[]; sizes: number[]; heights: number[]; activated: boolean }[] }).shareCalls);

  test("Save hands every report photo to the share sheet in one tap, with no downloads", async ({ page }) => {
    await stubShare(page);
    const sheet = await openReport(page, { photos: 15, native: true });
    const count = await pageCount(sheet);
    const downloads: string[] = [];
    page.on("download", (download) => downloads.push(download.suggestedFilename()));
    const save = sheet.getByRole("button", { name: `Save ${count} photos`, exact: true });
    await expect(save).toBeEnabled({ timeout: 30000 });
    await save.click();
    await expect(sheet.getByRole("status").filter({ hasText: `Saved ${count} photos` })).toBeVisible();
    const calls = await shareCalls(page);
    expect(calls).toHaveLength(1);
    expect(calls[0].activated).toBe(true);
    expect(calls[0].names).toEqual(Array.from({ length: count }, (_, i) => expect.stringMatching(new RegExp(`page-${String(i + 1).padStart(4, "0")}\\.png$`))));
    expect(calls[0].types.every((type) => type === "image/png")).toBe(true);
    expect(calls[0].heights.every((height) => height === 2700)).toBe(true);
    expect(downloads).toHaveLength(0);
    await expect(sheet.getByRole("button", { name: "Save again", exact: true })).toBeEnabled();
  });

  test("closing the share sheet saves nothing and claims nothing", async ({ page }) => {
    await stubShare(page, "cancel");
    const sheet = await openReport(page, { photos: 1, native: true });
    const count = await pageCount(sheet);
    const save = sheet.getByRole("button", { name: `Save ${count} photos`, exact: true });
    await expect(save).toBeEnabled({ timeout: 30000 });
    await save.click();
    await expect.poll(async () => (await shareCalls(page)).length).toBe(1);
    await expect(sheet.getByRole("alert")).toHaveCount(0);
    await expect(sheet.getByText(/Shared|Saved/)).toHaveCount(0);
    await expect(save).toBeEnabled();
  });

  test("Save this photo shares just the page on screen", async ({ page }) => {
    await stubShare(page);
    const sheet = await openReport(page, { photos: 2, native: true });
    await sheet.getByRole("button", { name: "Next report page" }).click();
    await expect(sheet.locator(".report-preview img")).toBeVisible();
    await sheet.getByRole("button", { name: "Report options", exact: true }).click();
    await page.getByRole("menuitem", { name: "Save this photo", exact: true }).click();
    await expect(sheet.getByRole("status").filter({ hasText: "Saved 1 photo" })).toBeVisible();
    const calls = await shareCalls(page);
    expect(calls).toHaveLength(1);
    expect(calls[0].names).toEqual([expect.stringMatching(/page-0002\.png$/)]);
    expect(calls[0].activated).toBe(true);
  });
});
