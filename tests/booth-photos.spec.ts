import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import type { RegisterState } from "../src/lib/types";

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

async function readyToOpen(page: Page) {
  await page.goto(process.env.POS_TEST_APP_URL ?? "http://localhost:3010");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await expect(page.getByRole("button", { name: "Account and settings" })).toBeVisible();
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("portable-pos-register", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction("registers", "readwrite"), store = tx.objectStore("registers");
      const get = store.get("demo-register-v2");
      get.onsuccess = () => {
        const state = get.result as RegisterState;
        state.shift = null; state.shifts = []; state.sales = []; state.expenses = []; state.pending = [];
        state.business!.settings.checklist = []; state.business!.settings.stockItems = [];
        state.menu = state.menu.filter((item) => item.name === "Butter Croissant");
        state.bookings = [{ ...state.bookings![0], id: "booth-photo-test", place: { name: "Booth photo test" }, event: null, organizer: null,
          startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 7200000).toISOString(),
          staff: [{ memberId: state.me!.memberId, name: state.me!.name, role: "cashier" }], rent: 0 }];
        store.put(state, "demo-register-v2");
      };
      tx.oncomplete = () => { db.close(); resolve(); }; tx.onabort = () => reject(tx.error);
    };
  }));
  await page.reload();
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await page.getByRole("button", { name: /^Booth photo test/ }).click();
  await page.getByRole("button", { name: "Type the total", exact: true }).click();
  await page.getByRole("textbox", { name: "Starting cash", exact: true }).fill("0");
}

const firstPhoto = path.resolve("public/menu/butter-croissant.webp");
const secondPhoto = path.resolve("public/menu/caffe-latte.webp");

test("opening and closing booth photos survive offline capture and appear in the saved report", async ({ page, context }, testInfo) => {
  await readyToOpen(page);
  const opening = page.getByRole("region", { name: "Booth photos", exact: true });
  await expect(opening.getByRole("button", { name: "Take booth photo" })).toBeVisible();
  await expect(opening.getByLabel("Camera for booth photo", { exact: true })).toHaveAttribute("capture", "environment");
  await opening.getByLabel("Choose booth photos", { exact: true }).setInputFiles([firstPhoto, secondPhoto]);
  await expect(opening.getByRole("button", { name: "View booth photos 2", exact: true })).toBeVisible();
  await opening.getByRole("button", { name: "View booth photos 1", exact: true }).click();
  const viewer = page.getByRole("dialog", { name: "Booth photos", exact: true });
  await expect(viewer).toBeVisible();
  await viewer.getByRole("button", { name: "Next photo" }).click();
  await expect(viewer.getByRole("img", { name: "Booth photos 2", exact: true })).toBeVisible();
  await viewer.getByRole("button", { name: "Close", exact: true }).click();
  await opening.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("opening-booth-photos.png") });
  await context.setOffline(true);
  await page.getByRole("button", { name: "Open till", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Add Butter Croissant/ })).toBeVisible();
  await context.setOffline(false);
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("portable-pos-register", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction("registers", "readwrite"), store = tx.objectStore("registers");
      const get = store.get("demo-register-v2");
      get.onsuccess = () => {
        const state = get.result as RegisterState;
        if (state.shift!.openingPhotos?.length !== 2) throw Error("Opening photos were not saved");
        state.expenses = [{ id: "rent", shiftId: state.shift!.id, createdAt: new Date().toISOString(), label: "Rent", amount: 1, source: "pocket" }];
        store.put(state, "demo-register-v2");
      };
      tx.oncomplete = () => { db.close(); resolve(); }; tx.onabort = () => reject(tx.error);
    };
  }));
  await page.reload();
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await page.getByRole("button", { name: "Count drawer and close", exact: true }).click();
  const closing = page.getByRole("dialog", { name: "Close shift", exact: true });
  const photos = closing.getByRole("region", { name: "Booth photos", exact: true });
  await photos.getByLabel("Camera for booth photo", { exact: true }).setInputFiles(firstPhoto);
  await expect(photos.getByRole("button", { name: "View booth photos 1", exact: true })).toBeVisible();
  await closing.getByRole("button", { name: "Type the total", exact: true }).click();
  await closing.getByRole("textbox", { name: "Cash on hand", exact: true }).fill("0");
  await photos.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("closing-booth-photos.png") });
  await context.setOffline(true);
  await closing.getByRole("button", { name: "Close shift and see report", exact: true }).click();
  const pin = page.getByRole("dialog", { name: "Owner PIN", exact: true });
  for (const digit of "1234") await pin.getByRole("button", { name: digit, exact: true }).click();
  await pin.getByRole("button", { name: "Confirm", exact: true }).click();
  const report = page.getByRole("dialog", { name: "Report", exact: true });
  const next = report.getByRole("button", { name: "Next report page" });
  await expect(report.locator(".report-preview img")).toBeVisible();
  while (!await report.locator(".report-preview img").getAttribute("alt").then((alt) => alt?.includes("Opening booth"))) {
    await next.click(); await expect(report.locator(".report-preview img")).toBeVisible();
  }
  await expect(report.locator(".report-preview img")).toHaveAttribute("alt", /Opening booth · Photo 1 of 2/);
  await next.click();
  await expect(report.locator(".report-preview img")).toHaveAttribute("alt", /Opening booth · Photo 2 of 2/);
  await next.click();
  await expect(report.locator(".report-preview img")).toHaveAttribute("alt", /Closing booth · Photo 1 of 1/);
  await page.screenshot({ path: testInfo.outputPath("booth-photo-report.png") });
  await expect(next).toBeDisabled();
  const count = Number((await report.getByRole("navigation", { name: "Report pages" }).innerText()).match(/of (\d+)/)![1]);
  const downloads: string[] = [];
  page.on("download", (file) => downloads.push(file.suggestedFilename()));
  await report.getByRole("button", { name: `Save ${count} photos`, exact: true }).click();
  await expect(report.getByRole("button", { name: "Save again", exact: true })).toBeEnabled({ timeout: 15000 });
  expect(downloads).toHaveLength(count);
  expect(downloads.every((name) => name.endsWith(".png"))).toBe(true);
  await report.getByRole("button", { name: "Close", exact: true }).click();
  await context.setOffline(false);
  await page.reload();
  await page.getByRole("button", { name: "Shifts", exact: true }).click();
  await page.getByRole("button", { name: /Booth photo test/ }).click();
  const savedOpening = page.getByRole("region", { name: "Opening booth photos", exact: true });
  const savedClosing = page.getByRole("region", { name: "Closing booth photos", exact: true });
  await expect(savedOpening.getByRole("button", { name: /^View opening booth photos/ })).toHaveCount(2);
  await expect(savedClosing.getByRole("button", { name: /^View closing booth photos/ })).toHaveCount(1);
});

test("booth photos are optional, removable, and reject non-images", async ({ page, context }) => {
  await readyToOpen(page);
  const photos = page.getByRole("region", { name: "Booth photos", exact: true });
  await expect(photos.getByText("Optional", { exact: true })).toBeVisible();
  await photos.getByLabel("Choose booth photos", { exact: true }).setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("not a photo") });
  await expect(photos.getByRole("alert")).toContainText("Choose a photo");
  await photos.getByLabel("Choose booth photos", { exact: true }).setInputFiles(firstPhoto);
  await expect(photos.getByRole("button", { name: "Remove booth photo 1" })).toBeEnabled();
  await photos.getByRole("button", { name: "Remove booth photo 1" }).click();
  await expect(photos.getByRole("button", { name: /^View booth photos/ })).toHaveCount(0);
  await context.setOffline(true);
  await page.getByRole("button", { name: "Open till", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Add Butter Croissant/ })).toBeVisible();
});

test("new evidence retains HD detail without enlarging small originals", async ({ page }) => {
  await readyToOpen(page);
  const [large, small] = await page.evaluate(() => {
    return [3000, 200].map((width) => {
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = Math.round(width * 2 / 3);
      const ctx = canvas.getContext("2d")!;
      const pixels = ctx.createImageData(canvas.width, canvas.height);
      let seed = 12345;
      for (let i = 0; i < pixels.data.length; i += 4) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        pixels.data[i] = seed & 255; pixels.data[i + 1] = (seed >>> 8) & 255; pixels.data[i + 2] = (seed >>> 16) & 255; pixels.data[i + 3] = 255;
      }
      ctx.putImageData(pixels, 0, 0);
      return canvas.toDataURL("image/jpeg", 0.98).split(",")[1];
    });
  });
  const photos = page.getByRole("region", { name: "Booth photos", exact: true });
  await photos.getByLabel("Choose booth photos", { exact: true }).setInputFiles([
    { name: "booth-hd.jpg", mimeType: "image/jpeg", buffer: Buffer.from(large, "base64") },
    { name: "small.jpg", mimeType: "image/jpeg", buffer: Buffer.from(small, "base64") },
  ]);
  const hd = photos.getByRole("button", { name: "View booth photos 1", exact: true }).locator("img");
  await expect(hd).toBeVisible();
  expect(await hd.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([2048, 1365]);
  const bytes = await hd.evaluate((img: HTMLImageElement) => atob(img.src.split(",")[1]).length);
  expect(bytes).toBeGreaterThan(400_000);
  expect(bytes).toBeLessThan(2_000_000);
  const original = photos.getByRole("button", { name: "View booth photos 2", exact: true }).locator("img");
  expect(await original.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(200);
});
