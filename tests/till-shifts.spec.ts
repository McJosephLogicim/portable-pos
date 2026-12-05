import { expect, test, type Locator, type Page } from "@playwright/test";
import { demoBootstrap } from "../src/lib/demo";
import { makeSale } from "../src/lib/domain";
import type { Booking, RegisterState } from "../src/lib/types";

test.use({ viewport: { width: 390, height: 844 } });

type StaffAccess = "member" | "co-owner" | "owner";

/** Opens a shift sheet's ⋯ menu and returns the item, or the list of items. */
async function shiftMenu(details: Locator) {
  await details.getByRole("button", { name: "Shift options", exact: true }).click();
  const menu = details.page().getByRole("menu");
  await expect(menu).toBeVisible();
  return menu;
}

async function seedTill(
  page: Page,
  withShifts: boolean,
  withSale: boolean | "unscheduled" | "current" = false,
  { opening = false, rankedAs, withExpenses = false, staffAs, linked = false, emptyStock = false, eventName }: { opening?: boolean; rankedAs?: "owner" | "member"; withExpenses?: boolean; staffAs?: StaffAccess; linked?: boolean; emptyStock?: boolean; eventName?: string } = {},
) {
  await page.clock.setFixedTime(new Date("2026-11-21T04:00:00Z"));
  await page.goto(process.env.POS_TEST_APP_URL ?? "http://localhost:3000");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await expect(page.getByRole("button", { name: "Account and settings" })).toBeVisible();
  const demo = demoBootstrap("test-device");
  const espresso = demo.menu.find((item) => item.name === "Espresso")!;
  const sales = withSale ? [makeSale({
    id: "fixture-sale", shift: { ...demo.shift!, id: withSale === "unscheduled" ? "unscheduled" : "past" }, sequence: 1, soldOut: [],
    tender: "cash", received: espresso.price, createdAt: "2026-11-21T01:30:00Z",
    cart: [{ productId: espresso.id, quantity: 1, optionIds: [] }],
  })] : [];
  await page.evaluate(async ({ withShifts, sales, withSale, opening, rankedAs, withExpenses, staffAs, linked, emptyStock, eventName }) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("portable-pos-register", 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("registers", "readwrite");
        const store = tx.objectStore("registers");
        const get = store.get("demo-register-v2");
        get.onsuccess = () => {
          const state = get.result as RegisterState;
          state.business!.timeZone = "Asia/Manila";
          const shift = { ...state.shift!, number: 3, bookingId: linked ? "booking-1" : undefined };
          if (emptyStock) {
            delete shift.stock;
            delete shift.stockSets;
          }
          const booking = (name: string, startsAt: string, endsAt: string): Booking => ({
            id: name, place: { name }, startsAt, endsAt, organizer: null, event: null,
            seats: 1, staff: [], quota: 0, incentive: 0,
          });
          const first = { ...booking("Atrium", "2026-11-21T03:00:00Z", "2026-11-21T09:00:00Z"), id: "booking-1" };
          const second = booking("Garden", "2026-11-21T02:00:00Z", "2026-11-21T08:00:00Z");
          const future = booking("Evening", "2026-11-21T07:00:00Z", "2026-11-21T12:00:00Z");
          const yesterday = booking("Overnight", "2026-11-20T15:30:00Z", "2026-11-21T05:00:00Z");
          const closed = booking("Closed market", "2026-11-21T01:00:00Z", "2026-11-21T03:00:00Z");
          closed.rent = 7000 * 100; // Legacy scheduled rent must not be deducted again.
          if (eventName) first.event = closed.event = { id: "bazaar", name: eventName };
          const past = { ...shift, id: "past", number: 2, bookingId: closed.id, openedAt: closed.startsAt, closedAt: "2026-11-21T02:00:00Z", difference: 0 };
          const unscheduled = { ...past, id: "unscheduled", number: 1, bookingId: undefined, openedAt: "2026-11-20T03:00:00Z", closedAt: "2026-11-20T09:00:00Z" };
          state.shift = opening ? null : shift;
          state.bookings = withShifts ? [first, second, future, yesterday, closed] : [];
          if ((!staffAs || opening) && state.me)
            first.staff = [{ memberId: state.me.memberId, name: state.me.name, role: "cashier" }];
          if (linked) second.staff = first.staff;
          if (staffAs) {
            const person = state.team!.find((person) => person.id === state.me!.memberId)!;
            state.me!.owner = person.owner = staffAs !== "member";
            person.primaryOwner = staffAs === "owner";
            second.staff = [{ memberId: "demo-bea", name: "Bea Santos", role: "cashier" }];
            closed.endsAt = "2026-11-21T06:00:00Z";
          }
          if (rankedAs) {
            const names = ["Mika Reyes", "Bea Cruz", "Paolo Tan", "Jules Lim", "Sam Flores", "Ana Cruz", "Tess Ong", "Lia Uy", "Marco Go", "Nico Lao"];
            state.me = { memberId: "member-5", name: "Ana Cruz", roles: ["cashier"], owner: rankedAs === "owner" };
            const testPhoto = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="240"><rect width="120" height="240" fill="#c1d8ee"/><circle cx="60" cy="120" r="47" fill="#5c7da2"/></svg>');
            state.faces = Object.fromEntries(names.map((_, index) => ["member-" + index, testPhoto]));
            state.bookings = names.map((name, index) => ({
              ...booking("Market " + index, "2026-11-11T01:00:00Z", "2026-11-11T03:00:00Z"),
              staff: [{ memberId: "member-" + index, name, role: "cashier" }],
              sales: (50_000 - index * 2500) * 100,
              rent: 7000 * 100,
              expenses: 7000 * 100,
              hit: index < 3,
            }));
          }
          state.shifts = opening ? [past, unscheduled] : withShifts ? [shift, past, unscheduled] : [shift];
          if (opening) {
            second.staff = first.staff;
            future.staff = first.staff;
            state.business!.settings.checklist = [];
            state.business!.settings.stockItems!.find((i) => i.id === "milk")!.onHand = 5;
            state.menu.find((item) => item.name === "Espresso")!.stock = true;
          }
          state.sales = withSale === "current" ? sales.map((sale) => ({ ...sale, shiftId: shift.id })) : sales;
          if (withExpenses) {
            const entry = { shiftId: past.id, createdAt: past.openedAt, source: "till" as const };
            state.expenses = [
              { ...entry, id: "ice", label: "Ice packs", amount: 2000 },
              { ...entry, id: "fare", label: "Delivery fare", amount: 3000, source: "pocket", by: "Ana" },
              { ...entry, id: "void", label: "Wrong expense", amount: 4000, voidedAt: past.openedAt },
              { ...entry, shiftId: shift.id, id: "other", label: "Other shift expense", amount: 5000 },
            ];
          }
          store.put(state, "demo-register-v2");
        };
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  }, { withShifts, sales, withSale, opening, rankedAs, withExpenses, staffAs, linked, emptyStock, eventName });
  await page.reload();
}

test("reopen today's closed shift with the owner PIN and keep its sales after reload", async ({ page }) => {
  await seedTill(page, true, true, { opening: true });
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("portable-pos-register", 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("registers", "readwrite");
        const store = tx.objectStore("registers");
        const get = store.get("demo-register-v2");
        get.onsuccess = () => {
          const state = get.result as RegisterState;
          state.bookings!.find((booking) => booking.id === "Closed market")!.staff = [
            { memberId: state.me!.memberId, name: state.me!.name, role: "cashier" },
          ];
          const till = state.shifts.find((shift) => shift.id === "past")!;
          till.closingStock = { milk: 3 };
          till.countedCash = 1000;
          till.closingCount = { "100": 10 };
          store.put(state, "demo-register-v2");
        };
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  });
  await page.reload();
  await page.getByRole("button", { name: "Shifts", exact: true }).click();
  await page.getByRole("button", { name: /Closed market/ }).click();
  const details = page.getByRole("dialog", { name: /^Closed market/ });
  await (await shiftMenu(details)).getByRole("menuitem", { name: "Reopen shift", exact: true }).click();
  const pin = page.getByRole("dialog", { name: "Owner PIN", exact: true });
  await expect(pin).toBeVisible();
  await pin.getByRole("button", { name: "Close", exact: true }).click();
  const reopen = (await shiftMenu(details)).getByRole("menuitem", { name: "Reopen shift", exact: true });
  await expect(reopen).not.toHaveAttribute("aria-disabled", "true");
  await reopen.click();
  for (const digit of "1234") await pin.getByRole("button", { name: digit, exact: true }).click();
  await pin.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(pin).toBeHidden();
  const menu = await shiftMenu(details);
  await expect(menu.getByRole("menuitem", { name: "Reopen shift", exact: true })).toHaveCount(0);
  await details.getByRole("button", { name: "Shift options", exact: true }).click();
  await expect(menu).toBeHidden();
  await details.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await expect(page.getByRole("button", { name: "Count drawer and close", exact: true })).toBeVisible();
  await expect(page.getByText("3 L left", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await expect(page.getByRole("button", { name: "Count drawer and close", exact: true })).toBeVisible();
  await expect(page.getByText("None reversed", { exact: true })).toBeVisible();
  await expect(page.getByText("3 L left", { exact: true })).toBeVisible();
});

test("a closed shift cannot reopen after midnight in the business timezone", async ({ page }) => {
  await seedTill(page, true, false, { opening: true });
  await page.clock.setFixedTime(new Date("2026-11-21T16:00:00Z"));
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await page.getByRole("button", { name: /^Past shifts/ }).click();
  await page.getByRole("button", { name: /Closed market/ }).click();
  const details = page.getByRole("dialog", { name: /^Closed market/ });
  const reopen = (await shiftMenu(details)).getByRole("menuitem", { name: "Reopen shift", exact: true });
  await expect(reopen).toHaveAttribute("aria-disabled", "true");
  await reopen.click({ force: true });
  await expect(page.getByRole("dialog", { name: "Owner PIN", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Dismiss notification: A shift can only be reopened/ })).toBeVisible();
});

for (const staffAs of ["member", "co-owner", "owner"] as const) {
  test(`claim an open shift seat as ${staffAs}`, async ({ page }) => {
    await seedTill(page, true, false, { staffAs });
    await page.getByRole("button", { name: "Shifts", exact: true }).click();
    await page.getByRole("button", { name: /Atrium/ }).click();
    const details = page.getByRole("dialog", { name: "Atrium • Nov 21 • Shift 1", exact: true });
    await details.getByRole("button", { name: "Join shift", exact: true }).click();
    const role = page.getByRole("dialog", { name: "Join shift", exact: true });
    await role.getByRole("button", { name: "Cashier", exact: true }).click();
    await role.getByRole("button", { name: "Join as server", exact: true }).click();
    await expect(details.getByText("Ana Cruz (you)")).toBeVisible();
    await expect(details.getByText(/^Server(?: · |$)/)).toBeVisible();
    await expect(details.getByRole("button", { name: "Join shift", exact: true })).toHaveCount(0);
    await details.getByRole("button", { name: "Close", exact: true }).click();

    await page.getByRole("button", { name: /Garden/ }).click();
    const full = page.getByRole("dialog", { name: "Garden • Nov 21 • Shift 1", exact: true });
    await expect(full.getByRole("button", { name: "Join shift", exact: true })).toHaveCount(0);
    await full.getByRole("button", { name: "Close", exact: true }).click();

    await page.getByRole("button", { name: /Closed market/ }).click();
    const ended = page.getByRole("dialog", { name: "Closed market • Nov 21 • Shift 1", exact: true });
    await expect(ended.getByRole("button", { name: "Join shift", exact: true })).toHaveCount(0);
  });
}

test("Starting a shift is the only primary action when a member can also change roles", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await seedTill(page, true, false, { staffAs: "member", opening: true });
  await page.getByRole("button", { name: "Shifts", exact: true }).click();
  await page.getByRole("button", { name: /Atrium/ }).click();
  const details = page.getByRole("dialog", { name: /^Atrium/ });
  const primary = details.locator("button.btn:not(.secondary, .ghost, .destructive)");
  await expect(primary).toHaveCount(1);
  await expect(primary).toHaveText("Start shift");
  await expect(details.locator(".sheet-foot").getByRole("button")).toHaveText(["Start shift"]);
  // Everything else is one tap away in the ⋯ menu, so the sheet has a single next step.
  const menu = await shiftMenu(details);
  await expect(menu.getByRole("menuitem")).toHaveText(["Share", "Change role", "Leave"]);
  await menu.getByRole("menuitem", { name: "Share", exact: true }).click();
  const shareSheet = page.getByRole("dialog", { name: "Share this shift" });
  await expect(shareSheet.locator("button.btn:not(.secondary)")).toHaveText("Copy");
  await shareSheet.getByRole("button", { name: "Close", exact: true }).click();
  await (await shiftMenu(details)).getByRole("menuitem", { name: "Change role", exact: true }).click();
  await expect(page.getByRole("dialog", { name: /role/i }).last()).toBeVisible();
});

test("Opening and closing tills can review stock, with expenses available after opening", async ({ page }) => {
  await seedTill(page, true, false, { opening: true });
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await page.getByRole("button", { name: /Atrium/ }).click();

  const reviewStock = async (title: string) => {
    const stock = page.getByRole("region", { name: title });
    await expect(stock.getByRole("switch", { name: "Count stock and prep" })).not.toBeChecked();
    const disclosure = stock.locator("summary").filter({ hasText: /^Stock and prep$/ });
    const milk = stock.getByText("Fresh milk", { exact: true });
    await expect(milk).toBeHidden();
    await disclosure.click();
    await expect(milk).toBeVisible();
    await expect(stock.getByText("5 L", { exact: true })).toBeVisible();
    await disclosure.click();
    await expect(milk).toBeHidden();
    await stock.getByRole("textbox", { name: /How many .* of Espresso/ }).fill("5");
  };
  const pickPayer = async (form: Locator) => {
    await form.getByRole("button", { name: "From team", exact: true }).click();
    const teammates = form.getByRole("combobox", { name: "Teammate", exact: true });
    await teammates.click();
    const options = form.getByRole("listbox", { name: "Teammate" });
    await expect(options.getByRole("option", { name: "Ana Cruz Owner" })).toBeVisible();
    await expect(options.getByRole("option", { name: /Kim Dela Cruz/ })).toHaveCount(0);
    await options.getByRole("option", { name: "Bea Santos Member" }).click();
    await expect(teammates).toHaveValue("Bea Santos");
  };
  const logExpense = async (label: string, amount: string, source: "cash" | "gcash" | "team" | "other", within: Page | Locator = page) => {
    const add = within.getByRole("region", { name: "Expenses" }).getByRole("button", { name: "Add", exact: true });
    await expect(add).toHaveAttribute("aria-haspopup", "dialog");
    await add.click();
    const form = page.getByRole("dialog", { name: "Log an expense" });
    await expect(form.getByRole("button", { name: "Remove expense" })).toHaveCount(0);
    await form.getByRole("combobox", { name: "What for" }).fill(label);
    await form.getByRole("textbox", { name: "Amount" }).fill(amount);
    if (source === "team") await pickPayer(form);
    else if (source === "other") {
      // Nothing to pick: no payment method or teammate dropdown.
      await form.getByRole("button", { name: "Other", exact: true }).click();
      await expect(form.getByRole("button", { name: "Other", exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(form.getByRole("combobox", { name: "Payment method" })).toHaveCount(0);
      await expect(form.getByRole("combobox", { name: "Teammate" })).toHaveCount(0);
    } else if (source === "gcash") {
      const method = form.getByRole("combobox", { name: "Payment method", exact: true });
      await method.fill("Not a payment method");
      await method.press("Escape");
      await expect(method).toHaveValue("Cash");
      await method.fill("GCash");
      const option = form.getByRole("listbox", { name: "Payment method" }).getByRole("option", { name: "GCash", exact: true });
      await expect(option).toBeInViewport({ ratio: 0.8 });
      await method.press("ArrowDown");
      await method.press("Enter");
      await expect(form.getByRole("listbox", { name: "Payment method" })).toBeHidden();
    }
    await form.getByRole("button", { name: /^Log ₱/ }).click();
    await expect(form).toBeHidden();
  };
  const removeExpense = async (label: string, within: Page | Locator = page) => {
    const list = within.getByRole("region", { name: "Expenses" });
    const row = list.getByRole("button").filter({ hasText: label });
    await expect(list.getByRole("button", { name: /Remove/ })).toHaveCount(0);
    await row.click();
    const editor = page.getByRole("dialog", { name: "Edit expense" });
    const remove = editor.getByRole("button", { name: "Remove expense" });
    const confirm = page.getByRole("dialog", { name: "Remove expense?" });
    await remove.click();
    await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(editor).toBeVisible();
    await remove.click();
    await confirm.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(editor).toBeHidden();
    await expect(confirm).toBeHidden();
    await expect(row).toHaveCount(0);
  };
  await reviewStock("Opening stock");
  await expect(page.getByRole("region", { name: "Expenses" })).toHaveCount(0);
  await page.getByRole("button", { name: "Type the total" }).click();
  await page.getByRole("textbox", { name: "Starting cash" }).fill("100");
  await page.getByRole("button", { name: "Open till", exact: true }).click();
  await expect(page.getByRole("button", { name: /Selling for Atrium/ })).toBeVisible();
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await logExpense("Till supplies", "20", "cash");
  await page.getByRole("button", { name: /^Till supplies/ }).click();
  const edit = page.getByRole("dialog", { name: "Edit expense" });
  await expect(edit.getByRole("combobox", { name: "What for" })).toHaveValue("Till supplies");
  await expect(edit.getByRole("textbox", { name: "Amount" })).toHaveValue("20.00");
  await expect(edit.getByRole("button", { name: "From till" })).toHaveAttribute("aria-pressed", "true");
  await expect(edit.getByRole("combobox", { name: "Payment method" })).toHaveValue("Cash");
  await edit.getByRole("combobox", { name: "What for" }).fill("Ice packs");
  await edit.getByRole("textbox", { name: "Amount" }).fill("25.50");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  await page.reload();
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Ice packs.*25\.50/ })).toBeVisible();

  await page.getByRole("button", { name: /^Selling for Atrium/ }).click();
  const activeShift = page.getByRole("dialog", { name: "Atrium • Nov 21 • Shift 1", exact: true });
  await activeShift.getByRole("button", { name: /Expenses.*25\.50/ }).click();
  const shiftExpenses = page.getByRole("dialog", { name: "Expenses", exact: true });
  await shiftExpenses.getByRole("button", { name: /^Ice packs/ }).click();
  await expect(edit.getByRole("textbox", { name: "Amount" })).toHaveValue("25.50");
  await expect(edit.getByRole("button", { name: "Remove expense" })).toBeVisible();
  await edit.getByRole("button", { name: "Close", exact: true }).click();
  await shiftExpenses.getByRole("button", { name: "Close", exact: true }).click();
  await activeShift.getByRole("button", { name: "Close", exact: true }).click();

  await page.getByRole("button", { name: "Count drawer and close" }).click();
  const closing = page.getByRole("dialog", { name: /^Close shift/ });
  const drawer = closing.locator(".tile").filter({ hasText: "Expected in the drawer" });
  await expect(drawer.getByText("₱74.50", { exact: true })).toBeVisible();
  await reviewStock("Closing stock");
  await logExpense("Closing fare", "30", "team", closing);
  await expect(drawer.getByText("₱74.50", { exact: true })).toBeVisible();
  await logExpense("Supplier transfer", "15", "gcash", closing);
  await expect(drawer.getByText("₱74.50", { exact: true })).toBeVisible();
  await logExpense("Rent", "10", "cash", closing);
  await expect(drawer.getByText("₱64.50", { exact: true })).toBeVisible();
  // Other is a cost with no source, so the drawer and pay-back amounts don't move.
  await logExpense("Booth decor", "40", "other", closing);
  await expect(closing.getByRole("button", { name: /^Booth decor.*40/ })).toContainText("Other");
  await expect(drawer.getByText("₱64.50", { exact: true })).toBeVisible();
  await closing.getByRole("button", { name: /^Ice packs/ }).click();
  await pickPayer(edit);
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  await expect(drawer.getByText("₱90", { exact: true })).toBeVisible();
  await removeExpense("Closing fare", closing);

  await closing.getByRole("button", { name: "Type the total" }).click();
  await closing.getByRole("textbox", { name: "Cash on hand" }).fill("90");
  await closing.getByRole("button", { name: "Close shift and see report" }).click();
  const pin = page.getByRole("dialog", { name: "Owner PIN" });
  for (const digit of "1234") await pin.getByRole("button", { name: digit, exact: true }).click();
  await pin.getByRole("button", { name: "Confirm" }).click();
  const report = page.getByRole("dialog", { name: "Report", exact: true });
  await report.getByRole("button", { name: "Report options" }).click();
  await page.getByRole("menuitem", { name: "View as text", exact: true }).click();
  await expect(report.locator("pre")).toContainText("Rent");
  await expect(report.locator("pre")).toContainText("Ice packs");
  await expect(report.locator("pre")).toContainText("Booth decor");
  await expect(report.locator("pre")).toContainText("from till · GCash");
  await expect(report.locator("pre")).toContainText("Pay back Bea Santos ₱25.50");
  await expect(report.locator("pre")).not.toContainText("Closing fare");
});

test("Stock left replaces its illustrated empty state with the first count and keeps a zero-count row", async ({ page }) => {
  await seedTill(page, true, false, { linked: true, emptyStock: true });
  await page.getByRole("button", { name: "Till", exact: true }).click();
  const stock = page.getByRole("region", { name: "Stock left" });
  const empty = stock.locator(".card-list .empty-row");
  await expect(empty).toContainText("No stock tracked yet");
  const art = empty.locator("img");
  await expect(art).toHaveAttribute("src", "/empty-states/supply-box.webp");
  await expect.poll(() => art.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

  await stock.getByRole("button", { name: "Add", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Adjust stock" });
  await editor.getByLabel("Stock item").selectOption({ label: "Fresh milk" });
  await editor.getByLabel("Quantity to add").fill("2");
  await editor.getByRole("button", { name: "Save changes" }).click();
  const milk = stock.getByRole("button", { name: /Fresh milk/ });
  await expect(milk).toContainText("2 L left");
  await expect(empty).toHaveCount(0);

  await milk.click();
  await editor.getByLabel("New count").fill("0");
  await editor.getByRole("button", { name: "Save changes" }).click();
  await expect(milk).toContainText("Ran out");
  await expect(empty).toHaveCount(0);
});

test("an open till can add and correct stock and float, then share each payment deduction once", async ({ page }) => {
  await seedTill(page, true, false, { linked: true, withExpenses: true });
  const till = page.getByRole("button", { name: "Till", exact: true });
  await till.click();
  const stock = page.getByRole("dialog", { name: "Adjust stock" });
  const stockSection = page.getByRole("region", { name: "Stock left" });
  const add = stockSection.getByRole("button", { name: "Add", exact: true });
  const expenseAdd = page.getByRole("region", { name: "Expenses" }).getByRole("button", { name: "Add", exact: true });
  expect(await add.getAttribute("class")).toBe(await expenseAdd.getAttribute("class"));
  await add.click();
  await stock.getByLabel("Stock item").selectOption({ label: "New item for this till" });
  await stock.getByLabel("Item name").fill("Paper cups");
  await stock.getByLabel("Quantity to add").fill("8");
  await stock.getByRole("button", { name: "Save changes" }).click();
  await expect(stock).toBeHidden();
  await stockSection.getByRole("button", { name: /Show .* more/ }).click();
  await stockSection.getByRole("button", { name: /Paper cups/ }).click();
  await expect(stock.getByRole("button", { name: "Set total" })).toHaveAttribute("aria-pressed", "true");
  await expect(stock.getByLabel("New count")).toHaveValue("8");
  // The sheet lists what happened to this item on the shift.
  await expect(stock.getByText("Added", { exact: true })).toBeVisible();
  await expect(stock.getByText("+8", { exact: true })).toBeVisible();
  await stock.getByRole("button", { name: "Remove", exact: true }).click();
  await stock.getByLabel("Quantity to remove").fill("9");
  await expect(stock.getByRole("button", { name: "Save changes" })).toHaveAttribute("data-blocked", "Only 8 pieces on hand.");
  await stock.getByLabel("Quantity to remove").fill("1");
  await stock.getByRole("button", { name: "Save changes" }).click();
  await expect(stock).toBeHidden();
  await stockSection.getByRole("button", { name: /Paper cups/ }).click();
  await expect(stock.getByText("Removed", { exact: true })).toBeVisible();
  await expect(stock.getByLabel("New count")).toHaveValue("7");
  await stock.getByLabel("New count").fill("5");
  await stock.getByRole("button", { name: "Save changes" }).click();
  await expect(stock).toBeHidden();

  const float = page.getByRole("dialog", { name: "Cash float" });
  await page.getByRole("button", { name: "Edit cash float" }).click();
  await float.getByRole("button", { name: "Add", exact: true }).click();
  await float.getByLabel("Cash to add").fill("50");
  await expect(float.getByRole("combobox", { name: "Payment method" })).toHaveValue("Cash");
  await float.getByRole("button", { name: "From team", exact: true }).click();
  const teammate = float.getByRole("combobox", { name: "Teammate" });
  await teammate.click();
  const teamOptions = float.getByRole("listbox", { name: "Teammate" });
  await expect(teamOptions.getByRole("option", { name: "Ana Cruz Owner" })).toBeVisible();
  await expect(teamOptions.getByRole("option", { name: /Kim Dela Cruz/ })).toHaveCount(0);
  await teamOptions.getByRole("option", { name: "Bea Santos Member" }).click();
  await float.getByRole("button", { name: "Save changes" }).click();
  await expect(float).toBeHidden();
  await page.getByRole("button", { name: "Edit cash float" }).click();
  await expect(float.getByRole("textbox", { name: "Cash float" })).toHaveValue("2550.00");
  await float.getByLabel("Cash float", { exact: true }).fill("3000");
  await float.getByRole("button", { name: "Save changes" }).click();
  await expect(float).toBeHidden();
  await page.reload();
  await till.click();
  await expect(page.getByText("₱3,000 float", { exact: false })).toBeVisible();
  const cashRow = page.getByRole("region", { name: "By payment" }).getByRole("button", { name: /Cash/ });
  await expect(cashRow).toHaveAccessibleName(/−₱50 total/);
  await page.setViewportSize({ width: 768, height: 844 });
  await expect(cashRow.locator("strong")).toContainText("= −₱50");
  const deduction = cashRow.getByText("− ₱50", { exact: false }).last();
  await expect(deduction).toBeVisible();
  const red = await deduction.evaluate((node) => getComputedStyle(node).color);
  expect(red).toMatch(/^rgb\(\d+, /);
  const [r, g, b] = red.match(/\d+/g)!.map(Number);
  expect(r).toBeGreaterThan(g);
  expect(r).toBeGreaterThan(b);
  await cashRow.click();
  const cashSheet = page.getByRole("dialog", { name: "Cash", exact: true });
  await expect(cashSheet.locator("strong").filter({ hasText: "= −₱50" })).toBeVisible();
  await expect(cashSheet.getByText("− ₱50", { exact: false }).last()).toHaveCSS("color", red);
  await cashSheet.getByRole("button", { name: "Close", exact: true }).click();
  // The shareable report draws onto a canvas. Capture the ink used for this deduction.
  await page.evaluate(() => {
    const drawText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      if (args[0].trim() === "− ₱50") document.body.dataset.reportExpenseInk = String(this.fillStyle);
      if (args[0].trim() === "= −₱50") document.body.dataset.reportPaymentTotal = args[0].trim();
      drawText.apply(this, args);
    };
  });
  await page.getByRole("button", { name: "Report so far" }).click();
  const report = page.getByRole("dialog", { name: /report$/i });
  await expect(report.locator(".report-preview img")).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-report-payment-total", "= −₱50");
  expect(await page.locator("body").getAttribute("data-report-expense-ink")).toBe(
    "#" + [r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join(""),
  );
  await report.getByRole("button", { name: "Report options" }).click();
  await page.getByRole("menuitem", { name: "View as text", exact: true }).click();
  const text = report.locator("pre");
  await expect(text).toContainText("Cash ₱0 − ₱50 = −₱50");
  expect((await text.innerText()).match(/^Cash ₱0 − ₱50 = −₱50$/gm)).toHaveLength(1);
  await expect(text.getByText("− ₱50", { exact: true })).toHaveCSS("color", red);
  await expect(text).toContainText("Paper cups: Started 0 pieces · +8 added · −1 removed · −2 set by hand · 0 sold · 5 pieces left");
  await expect(text).toContainText("· −1 removed · Ana Cruz");
  await expect(text).toContainText("= Expected ₱2,950");
  await expect(text).toContainText("CASH ADDED (included in float)");
  await expect(text).toContainText("₱50 · From team · Bea Santos");
  await expect(text).toContainText("Pay back Bea Santos ₱50");
});

test("phone payment rows show only net, with the calculation in the sheet and on desktop", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await seedTill(page, true, "current", { linked: true, withExpenses: true });
  await page.getByRole("button", { name: "Till", exact: true }).click();
  const row = page.getByRole("region", { name: "By payment" }).getByRole("button", { name: /Cash/ });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(row).toHaveAccessibleName(/Cash.*₱60 total/);
    await expect(row).not.toHaveAccessibleName(/₱110|₱50|=/);
    await expect(row.getByText("Cash", { exact: true })).toBeVisible();
    if (width === 390) await row.screenshot({ path: testInfo.outputPath("payment-phone.png") });
  }
  await page.setViewportSize({ width: 768, height: 844 });
  await expect(row).toHaveAccessibleName(/Sales ₱110.*− ₱50.*= ₱60/);
  await page.setViewportSize({ width: 320, height: 780 });
  await row.click();
  const sheet = page.getByRole("dialog", { name: "Cash", exact: true });
  await expect(sheet).toContainText(/Sales ₱110.*− ₱50.*= ₱60/);
  await expect(sheet.getByText("Espresso", { exact: true })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "See in Sales" })).toBeVisible();
  expect(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: /Selling for Atrium/ }).click();
  const shift = page.getByRole("dialog", { name: /^Atrium/ });
  const shiftCash = shift.getByRole("region", { name: "By payment" }).getByRole("button", { name: /Cash/ });
  await expect(shiftCash).toHaveAccessibleName(/Cash.*₱60 total/);
  await page.setViewportSize({ width: 768, height: 844 });
  await expect(shiftCash).toHaveAccessibleName(/Sales ₱110.*− ₱50.*= ₱60/);
});

test("long shift names fit the schedule cards, till strip and sheets", async ({ page }, testInfo) => {
  const eventName = "Christmas Bazaar at Gateway Mall North Entrance and Festival Hall";
  await seedTill(page, true, false, { linked: true, eventName });
  await page.getByRole("button", { name: "Shifts", exact: true }).click();
  const card = page.locator("article.booking").filter({ hasText: "Started" });
  const checkTitle = async (title: Locator) => {
    await expect(title).toHaveCSS("text-overflow", "ellipsis");
    await expect(title).toHaveCSS("white-space", "nowrap");
    expect(await title.evaluate((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth)).toBe(true);
  };
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await card.screenshot({ path: testInfo.outputPath("shift-card-" + width + ".png") });
    await checkTitle(card.getByText(eventName, { exact: false }));
    expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await card.getByRole("button").click();
  const details = page.getByRole("dialog", { name: new RegExp(eventName) });
  await checkTitle(details.getByRole("heading", { level: 2 }).first());
  await details.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await checkTitle(page.getByRole("button", { name: /^Selling for/ }).getByText(eventName, { exact: false }));
  await page.getByRole("button", { name: /^Past shifts/ }).click();
  const history = page.getByRole("dialog", { name: "Past shifts" });
  await checkTitle(history.locator("article.booking").getByText(eventName, { exact: false }));
  await page.setViewportSize({ width: 1024, height: 800 });
  expect(await history.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("Delete shakes and shows an error for an open till on both Shifts and Till", async ({ page }) => {
  await seedTill(page, true, false, { linked: true });
  const reason = "Close the till before deleting this shift.";
  const details = page.getByRole("dialog", { name: /^Atrium/ });
  const remove = page.getByRole("menuitem", { name: "Delete", exact: true });
  const toast = page.locator(".toast:not(.exit-ghost)");

  for (const tab of ["Till", "Shifts"] as const) {
    const nav = page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: tab, exact: true });
    await nav.press("Enter");
    await expect(nav).toHaveAttribute("aria-current", "page");
    const entry = tab === "Till" ? page.getByRole("button", { name: /^Selling for Atrium/ })
      : page.getByRole("article").filter({ hasText: "Atrium" }).getByRole("button");
    await entry.click();
    await shiftMenu(details);
    await expect(remove).toHaveClass(/\bdanger-text\b/);
    await expect(remove).toHaveAttribute("aria-disabled", "true");
    const feedback = await remove.evaluate((button: HTMLElement) => {
      button.click();
      const frames = button.getAnimations().flatMap((animation) => (animation.effect as KeyframeEffect).getKeyframes());
      return {
        tint: frames.some((frame) => "backgroundColor" in frame),
        shake: frames.some((frame) => frame.transform === "translateX(-5px)"),
      };
    });
    expect(feedback).toEqual({ tint: true, shake: true });
    await expect(toast).toContainText(reason);
    await expect(page.getByRole("dialog", { name: "Delete shift?" })).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "Owner PIN" })).toHaveCount(0);
    await details.getByRole("button", { name: "Shift options", exact: true }).click();
    await expect(remove).toBeHidden();
    await details.getByRole("button", { name: "Close", exact: true }).click();
  }
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Selling for Atrium/ })).toBeVisible();
});

test("Today and the Till picker reuse shift details and link only after confirmation", async ({ page }) => {
  await seedTill(page, true, true);
  await page.getByRole("button", { name: "Shifts", exact: true }).click();
  const headerActions = page.getByRole("button", { name: /^(Add|Share the schedule|Leaderboard)$/ });
  await expect(headerActions.nth(0)).toHaveAccessibleName("Add");
  await expect(headerActions.nth(1)).toHaveAccessibleName("Share the schedule");
  await expect(headerActions.nth(2)).toHaveAccessibleName("Leaderboard");
  const today = page.getByRole("article").filter({ hasText: "Atrium" });
  await expect(today.getByRole("button")).toHaveCount(1);
  const todayCard = await today.innerText();
  const details = page.getByRole("dialog", { name: "Atrium • Nov 21 • Shift 1", exact: true });
  await today.getByRole("button", { name: /Atrium/ }).click();
  // No till yet, so there is no report to offer.
  await expect(details.getByRole("button", { name: /^Report/ })).toHaveCount(0);
  const actions = (await shiftMenu(details)).getByRole("menuitem");
  await expect(actions).toHaveText(["Edit", "Share", "Delete"]);
  await details.getByRole("button", { name: "Shift options", exact: true }).click();
  await expect(actions).toHaveCount(0);

  const peopleRow = details.getByRole("button", { name: /Ana Cruz.*Cashier/ });
  const addPerson = details.getByRole("button", { name: "Add someone", exact: true });
  await expect(peopleRow).toHaveCSS("box-shadow", "none");
  await expect(addPerson).toHaveClass("list-row");
  await expect(addPerson).toHaveText("Add");
  await expect(peopleRow.locator("..").getByRole("button", { name: "Add someone" })).toHaveCount(1);
  await (await shiftMenu(details)).getByRole("menuitem", { name: "Share", exact: true }).click();
  const share = page.getByRole("dialog", { name: "Share this shift" });
  await expect(share.getByText(/View shift:/)).toBeVisible();
  await expect(share.locator("pre")).toHaveText(/POP POS$/);
  await share.getByRole("button", { name: "Close", exact: true }).click();
  await (await shiftMenu(details)).getByRole("menuitem", { name: "Delete", exact: true }).click();
  await page.getByRole("dialog", { name: "Delete shift?" }).getByRole("button", { name: "Cancel" }).click();
  await details.getByRole("button", { name: "Close", exact: true }).click();

  await page.getByRole("button", { name: "Till", exact: true }).click();
  await expect(page.getByRole("button", { name: "Count drawer and close" })).toBeDisabled();
  await page.getByRole("button", { name: /Not on a shift yet/ }).click();
  const shifts = page.getByRole("dialog", { name: "Shifts", exact: true });
  await expect(shifts.getByRole("article")).toHaveCount(2);
  await expect(shifts.getByRole("button", { name: "Add", exact: true })).toHaveCount(0);
  await shifts.getByRole("button", { name: "Go to Shifts", exact: true }).click();
  await expect(shifts).toBeHidden();
  await expect(page.getByRole("heading", { name: "Shifts", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await page.getByRole("button", { name: /Not on a shift yet/ }).click();
  const choice = shifts.getByRole("article").filter({ hasText: "Atrium" });
  expect(await choice.innerText()).toBe(todayCard);
  await choice.getByRole("button", { name: /Atrium/ }).click();
  await expect(details.locator(".sheet-foot").getByRole("button")).toHaveText(["Add till"]);
  await expect(details.getByRole("button", { name: /^Report/ })).toHaveCount(0);

  await details.getByRole("button", { name: "Add till", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "Add till to this shift?" });
  await expect(confirmation.getByText("Atrium • Nov 21 • Shift 1", { exact: true })).toBeVisible();
  await expect(confirmation.locator(".sheet-foot").getByRole("button")).toHaveText(["Add till", "Cancel"]);
  await confirmation.getByRole("button", { name: "Cancel" }).click();
  await details.getByRole("button", { name: "Close", exact: true }).click();
  await shifts.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("button", { name: /Not on a shift yet/ })).toBeVisible();

  await page.getByRole("button", { name: /Not on a shift yet/ }).click();
  await choice.getByRole("button", { name: /Atrium/ }).click();
  await details.getByRole("button", { name: "Add till", exact: true }).click();
  await confirmation.getByRole("button", { name: "Add till", exact: true }).click();
  await expect(page.getByRole("button", { name: /Selling for Atrium/ })).toBeVisible();
  await page.getByRole("button", { name: "Sales", exact: true }).click();
  const activeShift = page.getByRole("button", { name: "Remove shift Atrium • Nov 21 • Shift 1", exact: true });
  await expect(activeShift).toBeVisible();
  await page.getByRole("button", { name: "Filters · 1", exact: true }).click();
  const filters = page.getByRole("dialog", { name: "Filter sales" });
  await expect(filters.getByRole("button", { name: /Atrium.*0/ })).toHaveAttribute("aria-pressed", "true");
  await filters.getByRole("button", { name: "Close", exact: true }).click();
  await activeShift.click();
  await expect(page.getByRole("button", { name: /Receipt .* Espresso/ })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await expect(page.getByRole("button", { name: /Selling for Atrium/ })).toBeVisible();
  await page.getByRole("button", { name: "Shifts", exact: true }).click();
  await today.getByRole("button", { name: /Atrium/ }).click();
  await expect(details.locator(".sheet-foot").getByRole("button")).toHaveText(["Report so far"]);
  await details.getByRole("button", { name: "Report so far", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Report", exact: true })).toBeVisible();
});

test("Past shift cards open details for both scheduled and unscheduled tills", async ({ page }) => {
  await seedTill(page, true, "unscheduled");
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await page.getByRole("button", { name: /Past shifts/ }).click();
  const past = page.getByRole("dialog", { name: "Past shifts" });
  await expect(past.getByRole("article")).toHaveCount(2);
  await past.getByRole("button", { name: /Closed market/ }).click();
  const scheduled = page.getByRole("dialog", { name: "Closed market • Nov 21 • Shift 1", exact: true });
  // An empty payment list stays out of the way instead of showing an empty card.
  await expect(scheduled.getByRole("region", { name: "By payment" })).toHaveCount(0);
  await expect(scheduled.locator(".sheet-foot").getByRole("button")).toHaveText(["Report"]);
  await expect((await shiftMenu(scheduled)).getByRole("menuitem")).toHaveText(["Edit", "Share", "Reopen shift", "Delete"]);
  await scheduled.getByRole("button", { name: "Shift options", exact: true }).click();
  await scheduled.getByRole("button", { name: "Report", exact: true }).click();
  const report = page.getByRole("dialog", { name: "Report", exact: true });
  await expect(report.getByRole("img", { name: "Closed market • Nov 21 • Shift 1 report" })).toBeVisible();
  const reportButtons = report.locator(".sheet-foot").getByRole("button");
  await expect(reportButtons).toHaveText([/^Save \d+ photos?$/]);
  await report.getByRole("button", { name: "Report options" }).click();
  await page.getByRole("menuitem", { name: "View as text", exact: true }).click();
  await expect(report.locator("pre")).toHaveText(/POP POS$/);
  await report.getByRole("button", { name: "Close", exact: true }).click();
  await page.evaluate(() => {
    HTMLCanvasElement.prototype.toBlob = (callback) => callback(null);
  });
  await scheduled.getByRole("button", { name: "Report", exact: true }).click();
  await expect(report.getByRole("alert")).toContainText("Couldn't draw the report");
  await report.getByRole("button", { name: "Report options" }).click();
  await expect(page.getByRole("menuitem", { name: "Copy text", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await report.getByRole("button", { name: "Close", exact: true }).click();
  await scheduled.getByRole("button", { name: "Close", exact: true }).click();
  await past.getByRole("button", { name: /Sunday Supply • Nov 20 • 11:00 AM/ }).click();
  const unscheduled = page.getByRole("dialog", { name: "Sunday Supply • Nov 20 • 11:00 AM", exact: true });
  await unscheduled.getByRole("region", { name: "By payment" }).getByRole("button", { name: /Cash.*1 sale/ }).click();
  const cash = page.getByRole("dialog", { name: "Cash", exact: true });
  await expect(cash.getByText("Espresso", { exact: true })).toBeVisible();
  await cash.getByRole("button", { name: "Close", exact: true }).click();
  await unscheduled.getByRole("button", { name: "All 1 sale" }).click();
  const sales = page.getByRole("dialog", { name: "Sales", exact: true });
  await expect(sales.getByText("Espresso", { exact: true })).toBeVisible();
  await sales.getByRole("button", { name: "Close", exact: true }).click();
  await expect(unscheduled.locator(".sheet-foot").getByRole("button")).toHaveText(["Report"]);
  await expect((await shiftMenu(unscheduled)).getByRole("menuitem")).toHaveText(["Share", "Reopen shift"]);
  await unscheduled.getByRole("button", { name: "Shift options", exact: true }).click();
  await unscheduled.getByRole("button", { name: "Report", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Report", exact: true })).toBeVisible();
});

test("Leaderboard Share keeps its accessible name when the visible label collapses", async ({ page }) => {
  await seedTill(page, true);
  await page.getByRole("button", { name: "Shifts", exact: true }).click();
  await page.getByRole("button", { name: "Leaderboard", exact: true }).click();
  const category = page.getByRole("combobox", { name: "Leaderboard category" });
  await expect(category).toHaveValue("people");
  await category.selectOption("place");
  const share = page.getByRole("button", { name: "Share", exact: true });
  const label = share.getByText("Share", { exact: true });
  await page.setViewportSize({ width: 320, height: 844 });
  await expect(label).toHaveCSS("clip-path", "inset(50%)");
  await share.click();
  const sheet = page.getByRole("dialog", { name: "Share places leaderboard" });
  await expect(sheet.getByRole("img", { name: "Share places leaderboard" })).toBeVisible();
  await sheet.getByText("Show as text", { exact: true }).click();
  await expect(sheet.locator("pre")).toHaveText(/POP POS$/);
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await page.setViewportSize({ width: 768, height: 844 });
  await expect(label).toHaveCSS("clip-path", "none");
});

test("Blue Halo raises first place and can jump to your row on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 660 });
  await seedTill(page, true, false, { rankedAs: "owner" });
  await page.getByRole("button", { name: "Shifts", exact: true }).click();
  await page.getByRole("button", { name: "Leaderboard", exact: true }).click();

  const podium = page.getByRole("list", { name: "Top ranks" });
  const top = podium.getByRole("listitem");
  await expect(top).toHaveCount(3);
  await expect(top.nth(0)).toContainText("Mika Reyes");
  const [winner, second, third] = await Promise.all([0, 1, 2].map((index) => top.nth(index).boundingBox()));
  expect(winner!.y).toBeLessThan(second!.y - 70);
  expect(second!.x).toBeLessThan(winner!.x);
  expect(third!.x).toBeGreaterThan(winner!.x);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();

  const myRank = page.getByRole("list", { name: "Remaining ranks" }).getByRole("listitem").filter({ hasText: "Ana Cruz" });
  const jump = page.getByRole("button", { name: "Jump to your rank, number 6" });
  const crown = podium.locator('img[src$="/leaderboard-crown.webp"]');
  await expect(crown).toBeVisible();
  await expect.poll(() => crown.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  for (const photo of [top.nth(0), top.nth(1), myRank, jump].map((element) => element.locator(".avatar img"))) {
    await expect(photo.locator("..")).toHaveCSS("border-radius", "50%");
    await expect(photo).toHaveCSS("object-fit", "cover");
    await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalHeight)).toBe(240);
    const size = await photo.boundingBox();
    expect(size!.width).toBeCloseTo(size!.height, 1);
  }
  await expect(top.nth(0)).not.toContainText("Profit");
  await top.nth(0).getByRole("button", { name: "View rank 1 details for Mika Reyes" }).click();
  const rankDetails = page.getByRole("dialog", { name: "Mika Reyes" });
  await expect(rankDetails.getByRole("region", { name: "Totals" })).toContainText(/Profit.*₱43,000/);
  await rankDetails.getByRole("button", { name: "Close", exact: true }).click();
  await expect(rankDetails).toBeHidden();

  await jump.click();
  await expect(myRank).toBeFocused();
  await expect(myRank).toBeInViewport();

  await page.getByRole("combobox", { name: "Date range" }).selectOption("week");
  await expect(page.getByRole("heading", { name: "No rankings yet" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Share", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: /Jump to your rank/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Back to shifts" }).click();
  await expect(page.getByRole("button", { name: "Leaderboard", exact: true })).toBeFocused();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("Blue Halo displays quotas and shifts for team members", async ({ page }) => {
  await seedTill(page, true, false, { rankedAs: "member" });
  await page.getByRole("button", { name: "Shifts", exact: true }).click();
  await page.getByRole("button", { name: "Leaderboard", exact: true }).click();

  const podium = page.getByRole("list", { name: "Top ranks" });
  await expect(podium).toHaveAccessibleDescription("Ranked by quotas hit, then shifts worked");
  await expect(podium.getByText("1 quota hit", { exact: true })).toHaveCount(3);
  await expect(page.getByRole("main")).not.toContainText(/₱|Profit|Loss/);
});

test("Leaderboard tells events apart by organizer and ranks single shifts", async ({ page }) => {
  await page.goto(process.env.POS_TEST_APP_URL ?? "http://localhost:3000");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await page.getByRole("button", { name: "Shifts", exact: true }).click();
  await page.getByRole("button", { name: "Leaderboard", exact: true }).click();
  await page.getByRole("combobox", { name: "Date range" }).selectOption("all");
  await page.getByRole("combobox", { name: "Leaderboard category" }).selectOption("event");

  const podium = page.getByRole("list", { name: "Top ranks" });
  await expect(podium.getByRole("listitem").filter({ hasText: "BGC Night Market" })).toContainText("Mercato Centrale");
  await expect(podium.locator(`[class*="categoryIcon"]`).first()).toHaveCSS("border-radius", "50%");
  await podium.getByRole("button", { name: "View rank 1 details for Legazpi Sunday Market" }).click();
  const event = page.getByRole("dialog", { name: "Legazpi Sunday Market", exact: true });
  await expect(event.getByRole("region", { name: "Totals" })).toContainText(/Organizer\s*Weekend Market Co\./);
  await event.getByRole("button", { name: /Nov|Dec/ }).last().click();
  const nested = page.getByRole("dialog", { name: "Legazpi Sunday Market", exact: true }).last();
  await expect(nested.getByText("People · 2", { exact: true })).toBeVisible();
  await nested.getByRole("button", { name: "Close", exact: true }).click();
  await expect(event.getByRole("region", { name: "Totals" })).toBeVisible();
  await event.getByRole("button", { name: "Close", exact: true }).click();

  await page.getByRole("combobox", { name: "Leaderboard category" }).selectOption("shift");
  await podium.getByRole("button", { name: /View rank 1 details/ }).click();
  const shift = page.getByRole("dialog", { name: "Legazpi Sunday Market", exact: true });
  await expect(shift).toContainText(/Organizer\s*Weekend Market Co\./);
  await expect(shift).toContainText("Rank 1");
  await expect(shift.getByRole("region", { name: "Money" })).toContainText(/Sales\s*₱9,420/);
  await expect(shift.getByText("Paolo Reyes", { exact: true })).toBeVisible();
});

test("The Shifts header keeps Add when selecting a day with no shifts", async ({ page }) => {
  await seedTill(page, true);
  await page.getByRole("button", { name: "Shifts", exact: true }).click();
  const header = page.locator(".page-top").filter({ has: page.getByRole("heading", { name: "Shifts", exact: true }) });
  const add = header.getByRole("button", { name: "Add", exact: true });
  await expect(add).toBeInViewport();
  await page.getByRole("button", { name: "Sunday, November 22", exact: true }).click();
  await expect(page.getByText("Nothing scheduled", { exact: true })).toBeVisible();
  await expect(add).toBeInViewport();
  await add.click();
  await page.getByRole("menuitem", { name: "Add a shift", exact: true }).click();
  const single = page.getByRole("dialog", { name: "New shift", exact: true });
  await expect(single.getByLabel("Date", { exact: true })).toHaveValue("2026-11-22");
});

test("The Till Shifts sheet offers both Add actions in the empty state", async ({ page }) => {
  await seedTill(page, false);
  await page.getByRole("button", { name: "Shifts", exact: true }).click();
  const emptyText = await page.locator(".empty.card").filter({ hasText: "Nothing scheduled" }).locator(".empty-text").innerText();
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await page.getByRole("button", { name: /Not on a shift yet/ }).click();
  const shifts = page.getByRole("dialog", { name: "Shifts", exact: true });
  const empty = shifts.locator(".empty.card").filter({ hasText: "Nothing scheduled" });
  await expect(empty.locator(".empty-text")).toHaveText(emptyText);
  await expect(shifts.getByRole("button", { name: "Go to Shifts", exact: true })).toBeVisible();
  await expect(shifts.getByRole("button", { name: "Add", exact: true })).toHaveCount(1);
  const add = empty.getByRole("button", { name: "Add", exact: true });
  await add.click();
  await page.getByRole("menuitem", { name: "Add a shift" }).click();
  const single = page.getByRole("dialog", { name: "New shift", exact: true });
  await expect(single).toBeVisible();
  await expect(single.getByRole("textbox", { name: /rent/i })).toBeVisible();
  await single.getByRole("button", { name: "Close" }).click();
  await add.click();
  await page.getByRole("menuitem", { name: "Add bulk" }).click();
  const bulk = page.getByRole("dialog", { name: "Add many shifts", exact: true });
  await expect(bulk).toBeVisible();
  await expect(bulk.getByRole("textbox", { name: /rent/i })).toBeVisible();
});

test("Back from Sales restores the item sheet, then each underlying shift view", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await seedTill(page, true, true);
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await page.getByRole("button", { name: /^Past shifts/ }).click();
  const past = page.getByRole("dialog", { name: "Past shifts" });
  await past.getByRole("button", { name: /Closed market/ }).click();
  const details = page.getByRole("dialog", { name: "Closed market • Nov 21 • Shift 1", exact: true });
  const seller = details.getByRole("button", { name: /Espresso.*1 sold/ });
  await seller.scrollIntoViewIfNeeded();
  const body = details.locator(".sheet-body").first();
  const scroll = await body.evaluate((node) => node.scrollTop);
  expect(scroll).toBeGreaterThan(0);
  await (await shiftMenu(details)).getByRole("menuitem", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit shift", exact: true });
  await edit.getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBe(scroll);
  await seller.click();
  const item = page.getByRole("dialog", { name: "Espresso", exact: true });
  await item.getByRole("button", { name: "See in Sales" }).click();
  await expect(page.getByRole("button", { name: /Remove item Espresso/ })).toBeVisible();
  await page.getByRole("button", { name: "Back to till" }).click();
  await expect(item).toBeFocused();
  await item.getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBe(scroll);
  await details.getByRole("button", { name: "Close", exact: true }).click();
  await expect(past).toBeVisible();
  await past.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("button", { name: "Back to selling" })).toBeVisible();
});

test("Change from till opening restores the same spot in the shift list", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 480 });
  await seedTill(page, true, false, { opening: true });
  await page.getByRole("button", { name: "Till", exact: true }).click();
  const shift = page.getByRole("button", { name: /Atrium/ });
  await shift.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 40));
  const scroll = await page.evaluate(() => window.scrollY);
  expect(scroll).toBeGreaterThan(0);
  await shift.click();
  await expect(page.getByRole("heading", { name: "Open till" })).toBeVisible();
  await page.getByRole("button", { name: "Change", exact: true }).click();
  await expect(shift).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scroll);
});

test("Shift profitability opens the sales and expenses behind its totals", async ({ page }) => {
  await seedTill(page, true, true, { withExpenses: true });
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await page.getByRole("button", { name: /^Past shifts/ }).click();
  await page.getByRole("dialog", { name: "Past shifts" }).getByRole("button", { name: /Closed market/ }).click();
  const shift = page.getByRole("dialog", { name: "Closed market" });
  const espresso = demoBootstrap("test-device").menu.find((item) => item.name === "Espresso")!;
  const php = (amount: number) => "₱" + (amount / 100);
  await expect(shift.getByRole("region", { name: "Money" })).toBeVisible();
  await expect(shift.getByText("Rent", { exact: true })).toHaveCount(0);
  await expect(shift.locator(".list-row").filter({ hasText: /^(Profit|Loss)/ })).toContainText(php(Math.abs(espresso.price - 5000)));
  await (await shiftMenu(shift)).getByRole("menuitem", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit shift", exact: true });
  await expect(edit.getByRole("textbox", { name: /rent/i })).toBeVisible();
  await edit.getByRole("button", { name: "Close", exact: true }).click();

  const payment = shift.getByRole("region", { name: "By payment" });
  await payment.getByRole("button", { name: /Cash.*1 sale.*₱90 total/ }).click();
  const cash = page.getByRole("dialog", { name: "Cash", exact: true });
  await expect(cash).toContainText(/Sales ₱110.*− ₱20.*= ₱90/);
  await expect(cash.getByText("Espresso", { exact: true })).toBeVisible();
  await cash.getByRole("button", { name: "See in Sales" }).click();
  await expect(page.getByRole("button", { name: "Remove payment Cash" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Remove shift Closed market/ })).toBeVisible();
  await page.getByRole("button", { name: "Back to till" }).click();
  await cash.getByRole("button", { name: "Close", exact: true }).click();

  const salesRow = shift.getByRole("button", { name: /^Sales ₱/ });
  await expect(salesRow).toHaveCSS("box-shadow", "none");
  await salesRow.click();
  const sales = page.getByRole("dialog", { name: "Sales", exact: true });
  await expect(sales.getByText("Espresso", { exact: true })).toBeVisible();
  await expect(sales.getByText(php(espresso.price), { exact: true })).toHaveCount(2);
  await sales.getByRole("button", { name: "Close", exact: true }).click();

  await shift.getByRole("button", { name: "All 1 sale" }).click();
  await expect(sales.getByText("Espresso", { exact: true })).toBeVisible();
  await expect(sales.getByText(php(espresso.price), { exact: true })).toHaveCount(2);
  await sales.getByRole("button", { name: "Close", exact: true }).click();

  const salariesRow = shift.getByRole("button", { name: /^Salaries/ });
  await salariesRow.click();
  const salariesSheet = page.getByRole("dialog", { name: "Salaries", exact: true });
  await expect(salariesSheet.getByText("No one on this shift")).toBeVisible();
  await salariesSheet.getByRole("button", { name: "Close", exact: true }).click();

  const expensesRow = shift.getByRole("button", { name: /Expenses.*₱50/ });
  await expect(expensesRow).toHaveCSS("box-shadow", "none");
  await expensesRow.click();
  const expenses = page.getByRole("dialog", { name: "Expenses", exact: true });
  await expect(expenses.getByText("Ice packs")).toBeVisible();
  await expect(expenses.getByText("Delivery fare")).toBeVisible();
  await expect(expenses.getByText(/Wrong expense|Other shift expense/)).toHaveCount(0);

  // The owner can still fix an expense after the till closed, with the PIN.
  await expenses.getByRole("button", { name: /^Ice packs/ }).click();
  const editor = page.getByRole("dialog", { name: "Edit expense", exact: true });
  await editor.getByRole("textbox", { name: "Amount" }).fill("45");
  await editor.getByRole("button", { name: "Save changes", exact: true }).click();
  const pin = page.getByRole("dialog", { name: "Owner PIN", exact: true });
  for (const digit of "1234") await pin.getByRole("button", { name: digit, exact: true }).click();
  await pin.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(expenses.getByRole("button", { name: /^Ice packs.*₱45/ })).toBeVisible();
  await expenses.getByRole("button", { name: /^Delivery fare/ }).click();
  await editor.getByRole("button", { name: "Remove expense" }).click();
  // The PIN entered a moment ago still covers this.
  await page.getByRole("dialog", { name: "Remove expense?" }).getByRole("button", { name: "Remove", exact: true }).click();
  await expect(expenses.getByText("Delivery fare")).toHaveCount(0);
  await expenses.getByRole("button", { name: "Close", exact: true }).click();
  await expect(shift.getByRole("button", { name: /Expenses.*₱45/ })).toBeVisible();
  // Amounts share one column: the chevron sits in its own gutter, not beside the number.
  const amountRight = (row: Locator) => row.locator(":scope > :not(svg)").last().evaluate((node) => Math.round(node.getBoundingClientRect().right));
  const salaries = shift.locator(".list-row").filter({ hasText: /^Salaries/ });
  const spent = shift.getByRole("button", { name: /Expenses.*₱45/ });
  expect(await amountRight(spent)).toBe(await amountRight(salaries));
  await expect(shift).toBeVisible();
});

test("an owner can fix and remove expenses from the shift sheet while the shift is live", async ({ page }) => {
  await seedTill(page, true, "current", { linked: true, withExpenses: true });
  await page.getByRole("button", { name: "Till", exact: true }).click();
  await page.getByRole("button", { name: /Selling for Atrium/ }).click();
  const shift = page.getByRole("dialog", { name: /^Atrium/ });
  await shift.getByRole("button", { name: /Expenses.*₱50/ }).click();
  const expenses = page.getByRole("dialog", { name: "Expenses", exact: true });
  await expect(expenses.getByText("Other shift expense")).toBeVisible();
  await expenses.getByRole("button", { name: /^Other shift expense/ }).click();
  const editor = page.getByRole("dialog", { name: "Edit expense", exact: true });
  await editor.getByRole("textbox", { name: "Amount" }).fill("70");
  await editor.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(expenses.getByRole("button", { name: /^Other shift expense.*₱70/ })).toBeVisible();
  await expenses.getByRole("button", { name: /^Other shift expense/ }).click();
  await editor.getByRole("button", { name: "Remove expense" }).click();
  await page.getByRole("dialog", { name: "Remove expense?" }).getByRole("button", { name: "Remove", exact: true }).click();
  await expect(expenses.getByText("Other shift expense")).toHaveCount(0);
});
