import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { lastClosedShift, makeSale, openingOrigin, stockActivity } from "../src/lib/domain";
import { reportText, shiftReport } from "../src/lib/report";
import { stockSummaryText } from "../src/lib/stock-activity";
import type { Booking, Business, Shift, StockItem } from "../src/lib/types";
import { runCommand } from "../src/server/register";
import { logRent, shiftNow } from "./schedule";

const milk: StockItem = { id: "milk", name: "Milk", unit: "L", onHand: 10 };
const night = { id: "o1", name: "Night Owl Markets" };
const fair = { id: "e1", name: "Holiday fair" };
const other = { id: "o2", name: "Weekend Bazaar" };

const booking = (id: string, organizer: Booking["organizer"], event: Booking["event"]) =>
  ({ id, organizer, event, startsAt: "2026-12-01T02:00:00Z", endsAt: "2026-12-01T10:00:00Z", place: null, seats: 1, staff: [], quota: 0, incentive: 0 }) as Booking;

test("stock carries over only from the same organizer and event", () => {
  const bookings = [booking("a", night, fair), booking("b", other, fair), booking("c", night, null), booking("next", night, fair)];
  const closed = (id: string, number: number, bookingId?: string) =>
    ({ id, number, bookingId, closedAt: "2026-12-01T10:00:00Z", closingStock: { milk: number } }) as unknown as Shift;
  const shifts = [closed("A", 1, "a"), closed("B", 2, "b"), closed("C", 3, "c"), closed("legacy", 4)];
  // The newer shifts belong to another organizer, the same organizer without the event, and no booking.
  assert.equal(lastClosedShift(shifts, bookings, bookings[3])?.id, "A");
  assert.equal(lastClosedShift(shifts, bookings, booking("x", other, fair))?.id, "B");
  assert.equal(lastClosedShift(shifts, bookings, booking("y", other, null)), undefined);
  assert.equal(lastClosedShift(shifts, bookings, undefined), undefined);
});

test("opening amounts remember whether they were carried, counted or saved", () => {
  const origin = openingOrigin({ carried: { milk: 3, ice: 2 } }, { ice: 5, cups: 40 }, { milk: 3, ice: 5, cups: 40, straws: 100 },
    { id: "A", number: 7, bookingId: "a" });
  assert.deepEqual(origin, {
    items: { milk: "carried", ice: "counted", cups: "counted", straws: "saved" },
    from: { id: "A", number: 7, bookingId: "a" },
  });
  assert.deepEqual(openingOrigin({ carried: {} }, {}, { straws: 100 }), { items: { straws: "saved" } });
  assert.equal(openingOrigin({ carried: {} }, {}, {}), undefined);
});

test("stock activity lists the start, additions, removals, totals set by hand, sales and the closing count", () => {
  const shift: Shift = {
    id: "s1", number: 8, businessId: "b", deviceId: "d", openedAt: "2026-12-01T02:00:00.000Z", closedAt: "2026-12-01T10:00:00.000Z",
    openingCash: 0, settings: { currency: "PHP", payments: [{ id: "cash", name: "Cash", kind: "cash", on: true }], discounts: [], stockItems: [{ id: "milk", name: "Milk", unit: "L" }] } as unknown as Shift["settings"],
    menu: [{ id: "latte", name: "Latte", category: "", price: 12000, groups: [], uses: [{ stockId: "milk", amount: 0.5 }] }],
    stock: { milk: 10 },
    stockOrigin: { items: { milk: "carried" }, from: { id: "s0", number: 7 } },
    stockSets: [
      { stockId: "milk", amount: 4, addition: true, at: "2026-12-01T04:00:00.000Z", by: "Ana", eventId: "e1" },
      { stockId: "milk", amount: -1.5, addition: true, at: "2026-12-01T05:00:00.000Z", by: "Ben", eventId: "e2" },
      { stockId: "milk", amount: 10, at: "2026-12-01T06:00:00.000Z", by: "Ana", eventId: "e3" },
    ],
    closingStock: { milk: 8 },
  };
  const sale = (at: string, quantity: number, sequence: number) => makeSale({
    id: randomUUID(), shift: { ...shift, closedAt: null }, sequence, cart: [{ productId: "latte", quantity, optionIds: [] }],
    soldOut: [], tender: "cash", received: 12000 * quantity, createdAt: at,
  });
  const sales = [sale("2026-12-01T03:00:00.000Z", 2, 1), sale("2026-12-01T03:30:00.000Z", 1, 2), sale("2026-12-01T07:00:00.000Z", 3, 3)];
  const { entries, summary } = stockActivity(shift, sales);
  assert.deepEqual(entries.milk.map((e) => e.kind), ["start", "sold", "added", "removed", "set", "sold", "counted"]);
  assert.deepEqual(entries.milk[0], { kind: "start", amount: 10, at: shift.openedAt, origin: "carried" });
  assert.equal(entries.milk[1].kind === "sold" && entries.milk[1].sales, 2);
  assert.deepEqual(entries.milk[3], { kind: "removed", amount: 1.5, total: 11, at: "2026-12-01T05:00:00.000Z", by: "Ben" });
  // 10 − 1.5 sold + 4 added − 1.5 removed = 11, then set to 10.
  assert.deepEqual(entries.milk[4], { kind: "set", amount: 10, change: -1, at: "2026-12-01T06:00:00.000Z", by: "Ana" });
  assert.deepEqual(entries.milk[6], { kind: "counted", amount: 8, change: -0.5, at: shift.closedAt });
  assert.deepEqual(summary.milk, { start: 10, added: 4, removed: 1.5, adjusted: -1, sold: 3, expected: 8.5, counted: 8 });
  assert.equal(stockSummaryText(summary.milk, "L"), "Started 10 L · +4 added · −1.5 removed · −1 set by hand · 3 sold");

  const business = { id: "b", name: "Berry Good", currency: "PHP", timeZone: "Asia/Manila", settings: {} } as Business;
  const text = reportText(shiftReport(shift, sales, [], business), (n) => "₱" + n / 100);
  assert.ok(text.includes("Milk: Started 10 L · +4 added · −1.5 removed · −1 set by hand · 3 sold · 8 L left (-0.5 vs expected)"), text);
  assert.ok(text.includes("Carried over from shift 7"), text);
  assert.ok(text.includes("12:00 PM · +4 added · Ana"), text);
  assert.ok(text.includes("1:00 PM · −1.5 removed · Ben"), text);
  assert.ok(text.includes("2:00 PM · set to 10 L (−1) · Ana"), text);
});

test(
  "the server carries stock within one organizer and event, and records who changed it",
  { skip: !process.env.POS_TEST_DATABASE_URL && "Set POS_TEST_DATABASE_URL to a migrated local test database." },
  async () => {
    process.env.DATABASE_URL = process.env.POS_TEST_DATABASE_URL;
    const owner = randomUUID();
    const phone = randomUUID();
    const pin = "4826";
    const cmd = (input: object) => runCommand(owner, input);
    const boot = await cmd({ action: "setup", name: "Booths", currency: "PHP", timeZone: "Asia/Manila", pin });
    await cmd({
      action: "settings", deviceId: phone, pin, name: "Booths", currency: "PHP", timeZone: "Asia/Manila",
      settings: { ...boot.business!.settings, stockItems: [milk] },
    });
    await cmd({ action: "menu", pin, menu: [{ id: "latte", name: "Latte", category: "", price: 12000, groups: [], uses: [{ stockId: "milk", amount: 0.25 }] }] });
    const fairBooth = { organizer: night, event: fair };
    const run = async (bookingId: string, opening: object, closingStock?: Record<string, number>) => {
      const opened = (await cmd({ action: "open", deviceId: phone, till: null, bookingId, openingCash: 0, ...opening })).shift!;
      await logRent(cmd, opened.id, phone);
      await cmd({ action: "close", deviceId: phone, till: opened.id, shiftId: opened.id, countedCash: 0, ...(closingStock ? { closingStock } : {}), pin });
      return opened;
    };

    const first = await run(await shiftNow(cmd, pin, true, fairBooth), {}, { milk: 3 });
    assert.deepEqual(first.stockOrigin, { items: { milk: "saved" } });
    // Another organizer at the same event starts from the saved amount, not the fair booth's leftovers.
    const elsewhere = await run(await shiftNow(cmd, pin, true, { organizer: other, event: null }), {}, { milk: 1 });
    assert.equal(elsewhere.stock?.milk, 10);
    // The next fair shift picks up the fair booth's closing count, skipping the newer shift elsewhere.
    const next = (await cmd({ action: "open", deviceId: phone, till: null, bookingId: await shiftNow(cmd, pin, true, fairBooth), openingCash: 0 })).shift!;
    assert.equal(next.stock?.milk, 3);
    assert.deepEqual(next.stockOrigin, { items: { milk: "carried" }, from: { id: first.id, number: first.number, bookingId: first.bookingId } });

    // Taking stock out is an addition below zero, saved with who did it.
    const id = randomUUID();
    const synced = await cmd({ action: "sync", deviceId: phone, till: next.id, events: [{
      type: "stockCount", id, shiftId: next.id, at: new Date().toISOString(), item: { id: "milk", name: "Milk", unit: "L" },
      amount: -0.5, addition: true, previous: 3, by: "Ana",
    }] });
    assert.deepEqual(synced.shift!.stockSets?.at(-1), { stockId: "milk", amount: -0.5, at: synced.shift!.stockSets!.at(-1)!.at, addition: true, eventId: id, by: "Ana", catalogItem: true });
    assert.equal(stockActivity(synced.shift!, []).left.milk, 2.5);
    await assert.rejects(cmd({ action: "sync", deviceId: phone, till: next.id, events: [{
      type: "stockCount", id: randomUUID(), shiftId: next.id, at: new Date().toISOString(), item: { id: "milk", name: "Milk", unit: "L" },
      amount: -2, addition: false, previous: 2.5,
    }] }));

    // Leftovers merge one organizer and event at a time.
    await assert.rejects(cmd({ action: "mergeStock", shiftIds: [first.id, elsewhere.id], pin }), /one organizer and event at a time/);
    const merged = await cmd({ action: "mergeStock", shiftIds: [first.id], pin });
    assert.equal(merged.business!.settings.stockItems?.find((i) => i.id === "milk")?.onHand, 3);
  },
);
