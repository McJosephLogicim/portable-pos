import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { eq } from "drizzle-orm";
import { makeSale, shiftTotals, stockLeft } from "../src/lib/domain";
import { demoBootstrap } from "../src/lib/demo";
import { reopenShift, reopenShiftProblem } from "../src/lib/reopen-shift";
import { addDays, dayOf, zonedInstant } from "../src/lib/team";
import { getDb } from "../src/server/db";
import { runCommand } from "../src/server/register";
import { bookings, members, shifts } from "../src/server/schema";
import { shiftNow } from "./schedule";

test("reopening follows the scheduled calendar day in the business timezone", () => {
  const state = demoBootstrap("test");
  const business = { ...state.business!, timeZone: "Asia/Manila" };
  const shift = { ...state.shift!, openedAt: "2026-11-30T16:30:00.000Z", closedAt: "2026-11-30T18:00:00.000Z" };
  const booking = { startsAt: "2026-11-30T16:00:00.000Z" };
  assert.equal(reopenShiftProblem(shift, business, booking, Date.parse("2026-11-30T23:00:00Z")), null);
  assert.equal(reopenShiftProblem(shift, business, booking, Date.parse("2026-12-01T15:59:59Z")), null);
  assert.match(reopenShiftProblem(shift, business, booking, Date.parse("2026-12-01T16:00:00Z"))!, /scheduled day/);
  // A shift scheduled yesterday remains yesterday's, even if opened or closed today.
  assert.match(reopenShiftProblem(shift, business, { startsAt: "2026-11-30T14:00:00Z" }, Date.parse("2026-11-30T23:00:00Z"))!, /scheduled day/);
  assert.equal(reopenShiftProblem(shift, business, undefined, Date.parse("2026-11-30T23:00:00Z")), null);
  const us = { ...business, timeZone: "America/New_York" };
  const usShift = { ...shift, openedAt: "2026-11-30T23:00:00Z" };
  assert.equal(reopenShiftProblem(usShift, us, undefined, Date.parse("2026-12-01T04:59:59Z")), null);
  assert.match(reopenShiftProblem(usShift, us, undefined, Date.parse("2026-12-01T05:00:00Z"))!, /scheduled day/);
  assert.match(reopenShiftProblem({ ...shift, mergedAt: shift.closedAt }, business, booking, Date.parse(shift.closedAt))!, /already merged/);
  assert.match(reopenShiftProblem(shift, { ...business, currency: "USD" }, booking, Date.parse(shift.closedAt))!, /currency/);
});

test("resuming uses the closing stock count without resetting sales or the original float", () => {
  const state = demoBootstrap("test");
  const shift = {
    ...state.shift!, stock: { milk: 8 }, closingStock: { milk: 4 },
    closedAt: "2026-12-01T08:00:00Z", countedCash: 1200, difference: -100,
    closingCount: { "100": 12 }, usedStock: { milk: 3 }, leftStock: { milk: 4 },
  };
  const open = reopenShift(shift, "2026-12-01T09:00:00Z");
  assert.equal(open.id, shift.id);
  assert.equal(open.openingCash, shift.openingCash);
  assert.deepEqual(open.menu, shift.menu);
  assert.deepEqual(open.openingCount, shift.openingCount);
  assert.deepEqual(open.stock, shift.stock);
  assert.equal(stockLeft(open, []).milk, 4);
  for (const key of ["countedCash", "difference", "closingCount", "closingStock", "usedStock", "leftStock"])
    assert.equal(key in open, false);
  assert.equal(open.closedAt, null);
});

test("the server reopens the original shift with PIN approval, preserves records, and can close it again", {
  skip: !process.env.POS_TEST_DATABASE_URL,
}, async () => {
  process.env.DATABASE_URL = process.env.POS_TEST_DATABASE_URL;
  const user = randomUUID(), deviceId = randomUUID(), pin = "6149";
  const call = (input: object) => runCommand(user, { deviceId, pin, ...input });
  const setup = await call({ action: "setup", name: "Reopen shop", currency: "PHP", timeZone: "Asia/Manila" });
  const tea = { id: "tea", name: "Tea", category: "", price: 300, groups: [], stock: true };
  await call({ action: "menu", menu: [tea] });
  const bookingId = await shiftNow(call, pin);
  const opened = await call({ action: "open", bookingId, openingCash: 100, stock: { tea: 6 } });
  const shift = opened.shift!;
  // Keep the test independent of the time of day it runs.
  const today = dayOf(Date.now(), setup.business!.timeZone);
  const startsAt = zonedInstant(today, "00:00", setup.business!.timeZone);
  await getDb().update(bookings).set({ startsAt }).where(eq(bookings.id, bookingId));
  const sale = makeSale({ id: randomUUID(), shift, sequence: 1, tender: "cash", received: 300, createdAt: new Date().toISOString(),
    cart: [{ productId: tea.id, quantity: 1, optionIds: [] }], soldOut: [] });
  const expense = { id: randomUUID(), shiftId: shift.id, createdAt: new Date().toISOString(), label: "Rent", amount: 50, source: "till" };
  await call({ action: "sync", events: [
    { type: "sale", id: sale.id, shiftId: shift.id, sale },
    { type: "expense", id: expense.id, shiftId: shift.id, expense },
  ] });
  const close = { action: "close", shiftId: shift.id, countedCash: 350, closingStock: { tea: 4 } };
  const closed = (await call(close)).shifts.find((record) => record.id === shift.id)!;
  const reopen = { action: "reopen", shiftId: shift.id, closedAt: closed.closedAt, till: null };
  await assert.rejects(call({ ...reopen, pin: undefined }), { status: 400 });
  await assert.rejects(call({ ...reopen, pin: "0000" }), { status: 403 });
  await assert.rejects(runCommand(randomUUID(), { ...reopen, pin, deviceId }), { status: 404 });
  const staffUser = randomUUID(), staffId = randomUUID(), staffDevice = randomUUID();
  await getDb().insert(members).values({ id: staffId, userId: staffUser, businessId: setup.business!.id,
    email: "", name: "Staff", roles: ["cashier"] });
  const staffCall = (input: object) => runCommand(staffUser, { pin, deviceId: staffDevice, ...input });
  await assert.rejects(staffCall(reopen), { status: 403, message: "Only the shift's staff or a business owner can reopen its till." });
  await call({ action: "menu", menu: [{ ...tea, price: 900 }] });
  const resumed = await call(reopen);
  assert.equal(resumed.shift!.id, shift.id);
  assert.equal(resumed.shift!.number, shift.number);
  assert.equal(resumed.shift!.openedAt, shift.openedAt);
  assert.equal(resumed.shift!.menu[0].price, 300);
  assert.equal(resumed.shift!.closedAt, null);
  assert.equal(resumed.shift!.difference, undefined);
  assert.equal(resumed.shift!.countedCash, undefined);
  assert.equal(Boolean(resumed.bookings!.find((entry) => entry.id === bookingId)!.tillClosed), false);
  assert.equal(resumed.sales.length, 1);
  assert.equal(resumed.expenses!.length, 1);
  assert.equal(stockLeft(resumed.shift!, resumed.sales).tea, 4);
  assert.equal(shiftTotals(resumed.shift!, resumed.sales, resumed.expenses).expectedCash, 350);
  const repeated = await call(reopen);
  assert.deepEqual(repeated.shift!.stockSets, resumed.shift!.stockSets);
  assert.equal(repeated.shifts.length, 1);
  assert.equal((await call({ action: "bootstrap", till: shift.id, deviceId: randomUUID() })).shift!.id, shift.id);
  const second = makeSale({ id: randomUUID(), shift: resumed.shift!, sequence: 2, tender: "cash", received: 300, createdAt: new Date().toISOString(),
    cart: [{ productId: tea.id, quantity: 1, optionIds: [] }], soldOut: [] });
  await call({ action: "sync", events: [{ type: "sale", id: second.id, shiftId: shift.id, sale: second }] });
  const reclosed = await call({ ...close, countedCash: 650, closingStock: { tea: 3 } });
  assert.equal(reclosed.shifts[0].difference, 0);
  assert.equal(reclosed.sales.length, 2);
  await assert.rejects(call(reopen), { status: 409, message: "This shift was closed again. Open its latest details before reopening." });

  const latest = { ...reopen, closedAt: reclosed.shifts[0].closedAt };
  const nextId = await shiftNow(call, pin);
  await call({ action: "open", bookingId: nextId, openingCash: 0, stock: { tea: 3 }, expenses: [
    { id: randomUUID(), createdAt: new Date().toISOString(), label: "Rent", amount: 50, source: "pocket" },
  ] });
  await assert.rejects(call({ ...latest, till: nextId }), /Close the current shift/);
  await call({ action: "close", shiftId: nextId, countedCash: 0, closingStock: { tea: 3 } });
  await getDb().update(bookings).set({ startsAt: zonedInstant(addDays(today, -1), "00:00", setup.business!.timeZone) })
    .where(eq(bookings.id, bookingId));
  await assert.rejects(call(latest), /scheduled day/);
  await getDb().update(bookings).set({ startsAt }).where(eq(bookings.id, bookingId));
  await getDb().update(shifts).set({ mergedAt: new Date().toISOString() }).where(eq(shifts.id, shift.id));
  await assert.rejects(call(latest), /already merged/);
  await getDb().update(shifts).set({ mergedAt: null }).where(eq(shifts.id, shift.id));
  await getDb().update(bookings).set({ staff: [
    { memberId: setup.me!.memberId, name: setup.me!.name, role: "cashier" },
    { memberId: staffId, name: "Staff", role: "cashier" },
  ] }).where(eq(bookings.id, bookingId));
  const staffReopened = await staffCall(latest);
  assert.equal(staffReopened.shift!.id, shift.id);
  assert.equal(staffReopened.shift!.closedAt, null);
});
