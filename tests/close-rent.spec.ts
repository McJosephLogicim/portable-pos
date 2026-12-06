import { expect, test } from "@playwright/test";
import type { RegisterState } from "../src/lib/types";

test.use({ viewport: { width: 390, height: 844 } });

test("closing stays blocked until Rent is logged, and reacts to edits and removal", async ({ page }) => {
  await page.goto(process.env.POS_TEST_APP_URL ?? "http://localhost:3000");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await expect(page.getByRole("button", { name: "Account and settings" })).toBeVisible();
  await page.evaluate(async () => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("portable-pos-register", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("registers", "readwrite");
      const store = tx.objectStore("registers");
      const get = store.get("demo-register-v2");
      get.onsuccess = () => {
        const state = get.result as RegisterState;
        state.shift!.menu = [];
        state.shift!.stock = {};
        state.shift!.settings.stockItems = [];
        state.shifts = [state.shift!];
        state.expenses = [
          { id: "removed", shiftId: state.shift!.id, createdAt: state.shift!.openedAt, label: "Rent", amount: 100, source: "till", voidedAt: state.shift!.openedAt },
          { id: "other", shiftId: "another-till", createdAt: state.shift!.openedAt, label: "Rent", amount: 100, source: "till" },
        ];
        store.put(state, "demo-register-v2");
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }));
  await page.reload();
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await expect(page.getByRole("button", { name: "Log rent", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Count drawer and close" }).click();
  const close = page.getByRole("dialog", { name: "Close shift", exact: true });
  await close.getByRole("button", { name: "Type the total" }).click();
  await close.getByRole("textbox", { name: "Cash on hand", exact: true }).fill("2400");
  const submit = close.getByRole("button", { name: "Close shift and see report", exact: true });
  await expect(submit).toHaveAttribute("aria-disabled", "true");
  await expect(close.getByText("Log Rent in Expenses before closing this till.")).toBeVisible();
  const logRent = async () => {
    await close.getByRole("region", { name: "Expenses" }).getByRole("button", { name: "Add", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Log an expense", exact: true });
    await form.getByRole("combobox", { name: "What for", exact: true }).fill("rEnT");
    await form.getByRole("textbox", { name: "Amount", exact: true }).fill("100");
    await form.getByRole("button", { name: /^Log ₱/ }).click();
    await expect(form).toBeHidden();
  };
  await logRent();
  await expect(submit).not.toHaveAttribute("aria-disabled", "true");
  await close.getByRole("button", { name: /^rEnT / }).click();
  const edit = page.getByRole("dialog", { name: "Edit expense", exact: true });
  await edit.getByRole("combobox", { name: "What for", exact: true }).fill("Supplies");
  await edit.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(submit).toHaveAttribute("aria-disabled", "true");
  await close.getByRole("button", { name: /^Supplies / }).click();
  await edit.getByRole("combobox", { name: "What for", exact: true }).fill("Rent");
  await edit.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(submit).not.toHaveAttribute("aria-disabled", "true");
  await close.getByRole("button", { name: /^Rent / }).click();
  await edit.getByRole("button", { name: "Remove expense", exact: true }).click();
  await page.getByRole("dialog", { name: "Remove expense?", exact: true }).getByRole("button", { name: "Remove", exact: true }).click();
  await expect(submit).toHaveAttribute("aria-disabled", "true");
  await logRent();
  await submit.click();
  const pin = page.getByRole("dialog", { name: "Owner PIN", exact: true });
  for (const digit of "1234") await pin.getByRole("button", { name: digit, exact: true }).click();
  await pin.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(close).toBeHidden();
});

test("closing doesn't ask for Rent when the shift has no rent set", async ({ page }) => {
  await page.goto(process.env.POS_TEST_APP_URL ?? "http://localhost:3000");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await expect(page.getByRole("button", { name: "Account and settings" })).toBeVisible();
  await page.evaluate(async () => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("portable-pos-register", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("registers", "readwrite");
      const store = tx.objectStore("registers");
      const get = store.get("demo-register-v2");
      get.onsuccess = () => {
        const state = get.result as RegisterState;
        state.shift!.menu = [];
        state.shift!.stock = {};
        state.shift!.settings.stockItems = [];
        state.shifts = [state.shift!];
        state.expenses = [];
        state.bookings = state.bookings!.map((b) => b.id === state.shift!.bookingId ? { ...b, rent: 0 } : b);
        store.put(state, "demo-register-v2");
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }));
  await page.reload();
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await page.getByRole("button", { name: "Count drawer and close" }).click();
  const close = page.getByRole("dialog", { name: "Close shift", exact: true });
  await close.getByRole("button", { name: "Type the total" }).click();
  await close.getByRole("textbox", { name: "Cash on hand", exact: true }).fill("2400");
  await expect(close.getByText(/Log Rent/)).toHaveCount(0);
  await expect(close.getByRole("button", { name: "Close shift and see report", exact: true })).not.toHaveAttribute("aria-disabled", "true");
});
