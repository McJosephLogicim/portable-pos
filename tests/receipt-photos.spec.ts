import { expect, test, type Page } from "@playwright/test";
import { demoBootstrap } from "../src/lib/demo";
import { makeSale } from "../src/lib/domain";
import type { RegisterState } from "../src/lib/types";

test.use({ serviceWorkers: "block" });

async function openReceipt(page: Page, single = false) {
  await page.goto(process.env.POS_TEST_APP_URL ?? "http://localhost:3000");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await expect(page.getByRole("button", { name: "Account and settings" })).toBeVisible();
  const demo = demoBootstrap("receipt-photos");
  const items = demo.menu.filter((item) => item.image && !item.groups.some((group) => group.required)).slice(0, 3);
  const sale = makeSale({
    id: "receipt-photos-sale", shift: demo.shift!, sequence: 1, soldOut: [], tender: "cash", received: 100000,
    createdAt: new Date().toISOString(),
    cart: (single ? items.slice(0, 1) : [...items, items[0]]).map((item) => ({ productId: item.id, quantity: 1, optionIds: [] })),
    proofs: single ? ["/menu/espresso.webp"] : ["/menu/espresso.webp", "/missing-receipt-proof.webp", "/menu/caffe-latte.webp"],
  });
  await page.evaluate(({ sale, missingId }) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("portable-pos-register", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("registers", "readwrite");
      const store = tx.objectStore("registers");
      const read = store.get("demo-register-v2");
      read.onsuccess = () => {
        const state = read.result as RegisterState;
        sale.shiftId = state.shift!.id;
        state.sales = [sale];
        for (const menu of [state.menu, state.shift!.menu, ...state.shifts.map((shift) => shift.menu)]) {
          for (const item of menu) if (item.id === missingId) delete item.image;
        }
        store.put(state, "demo-register-v2");
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }), { sale, missingId: items[2].id });
  await page.reload();
  await page.getByRole("button", { name: "Sales", exact: true }).click();
  await page.getByRole("button", { name: /^Receipt #/ }).click();
  return page.getByRole("dialog", { name: "Receipt", exact: true });
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test.describe(`${viewport.width}px`, () => {
    test.use({ viewport });

    test("receipt photos are rectangular and open a full-screen gallery with bounded navigation", async ({ page }, testInfo) => {
      const receipt = await openReceipt(page);
      await expect(receipt).toHaveCSS("opacity", "1");
      const trigger = receipt.getByRole("button", { name: "View Butter Croissant photo", exact: true }).first();
      const thumb = trigger.locator(".item-preview");
      await expect(thumb).toHaveCSS("mask-image", "none");
      await expect(thumb).toHaveCSS("border-radius", "6px");
      const size = (await thumb.boundingBox())!;
      expect(size.width / size.height).toBeCloseTo(4 / 3);
      await expect(receipt.getByRole("button", { name: "View Cold Brew photo" })).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath("receipt.png") });

      await trigger.focus();
      await page.keyboard.press("Enter");
      const viewer = page.getByRole("dialog", { name: "Receipt photos", exact: true });
      await expect(viewer).toBeVisible();
      expect(await viewer.evaluate((node) => node.matches(":modal"))).toBe(true);
      expect(await viewer.boundingBox()).toEqual({ x: 0, y: 0, ...viewport });
      await expect(viewer.getByRole("img", { name: "Butter Croissant", exact: true })).toBeVisible();
      await expect(viewer.getByRole("button", { name: "Previous photo" })).toHaveCount(0);
      const close = viewer.getByRole("button", { name: "Close", exact: true });
      const closeBox = (await close.boundingBox())!;
      expect(closeBox.x).toBeLessThan(24);
      expect(closeBox.y).toBeLessThan(24);
      await viewer.getByRole("button", { name: "Next photo" }).click();
      await expect(viewer.getByRole("img", { name: "Cinnamon Roll", exact: true })).toBeVisible();
      await expect(viewer.getByRole("button", { name: "Next photo" })).toHaveCount(0);
      await expect(viewer.getByRole("status")).toHaveText("Cinnamon Roll · 2 of 2");
      await page.keyboard.press("ArrowRight");
      await expect(viewer.getByRole("status")).toHaveText("Cinnamon Roll · 2 of 2");
      await page.keyboard.press("ArrowLeft");
      await expect(viewer.getByRole("img", { name: "Butter Croissant", exact: true })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("viewer.png") });
      await close.focus();
      await page.keyboard.press("ArrowRight");
      await expect(viewer.getByRole("img", { name: "Cinnamon Roll", exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(viewer).toHaveCount(0);
      await expect(receipt).toBeVisible();
      await expect(trigger).toBeFocused();

      const proof = receipt.getByRole("button", { name: "Proof photo 3", exact: true });
      await expect(proof).toHaveCSS("mask-image", "none");
      await expect(proof).toHaveCSS("border-radius", "10px");
      await proof.click();
      const proofs = page.getByRole("dialog", { name: "Proof photos", exact: true });
      await expect(proofs.getByRole("img", { name: "Proof photo 3", exact: true })).toBeVisible();
      await expect(proofs.getByRole("button", { name: "Next photo" })).toHaveCount(0);
      await proofs.getByRole("button", { name: "Previous photo" }).click();
      await expect(proofs.getByText("Photo not available", { exact: true })).toBeVisible();
      await proofs.getByRole("button", { name: "Previous photo" }).click();
      await expect(proofs.getByRole("img", { name: "Proof photo 1", exact: true })).toBeVisible();
      await expect(proofs.getByRole("button", { name: "Previous photo" })).toHaveCount(0);
      await proofs.getByRole("button", { name: "Close", exact: true }).click();
      await expect(receipt).toBeVisible();
    });

    test("a single photo opens without navigation arrows", async ({ page }) => {
      const receipt = await openReceipt(page, true);
      await receipt.getByRole("button", { name: "View Butter Croissant photo", exact: true }).click();
      const viewer = page.getByRole("dialog", { name: "Receipt photos", exact: true });
      await expect(viewer.getByRole("button")).toHaveCount(1);
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowRight");
      await expect(viewer.getByRole("img", { name: "Butter Croissant", exact: true })).toBeVisible();
      await viewer.getByRole("button", { name: "Close", exact: true }).click();
      await receipt.getByRole("button", { name: "Proof photo 1", exact: true }).click();
      const proof = page.getByRole("dialog", { name: "Proof photos", exact: true });
      await expect(proof.getByRole("button")).toHaveCount(1);
      await proof.getByRole("button", { name: "Close", exact: true }).click();
      await expect(receipt).toBeVisible();
    });
  });
}
