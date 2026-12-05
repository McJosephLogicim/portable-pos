import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { demoAction, demoBootstrap, DEMO_PIN } from "../src/lib/demo";
import { rentExpenseProblem } from "../src/lib/domain";
import type { Expense, RegisterState } from "../src/lib/types";
import { runCommand } from "../src/server/register";
import { shiftNow } from "./schedule";

test("closing requires a live expense named Rent on that till, from either existing source", () => {
  const boot = demoBootstrap("rent-check");
  const shift = boot.shift!;
  const booking = boot.bookings!.find((entry) => entry.id === shift.bookingId)!;
  assert.ok((booking.rent ?? 0) > 0);
  const rent: Expense = { id: randomUUID(), shiftId: shift.id, createdAt: shift.openedAt, label: " rEnT ", amount: 100, source: "pocket" };
  assert.ok(rentExpenseProblem(shift.id, [], booking));
  assert.ok(rentExpenseProblem(shift.id, [{ ...rent, shiftId: "another-till" }], booking));
  assert.ok(rentExpenseProblem(shift.id, [{ ...rent, voidedAt: shift.openedAt }], booking));
  assert.ok(rentExpenseProblem(shift.id, [{ ...rent, label: "Current supplies" }], booking));
  assert.equal(rentExpenseProblem(shift.id, [rent], booking), false);
  assert.equal(rentExpenseProblem(shift.id, [{ ...rent, source: "till" }], booking), false);
  const state: RegisterState = { ...boot, deviceId: shift.deviceId, cart: [], pending: [] };
  assert.throws(() => demoAction(state, { action: "close", countedCash: 0, pin: DEMO_PIN }), /Log Rent in Expenses/);
  const closed = demoAction({ ...state, expenses: [rent] }, { action: "close", countedCash: 0, pin: DEMO_PIN });
  assert.equal(closed.shift, null);
  assert.ok(closed.shifts[0].closedAt);
});

test("closing needs no Rent expense when the shift has no rent set", () => {
  const boot = demoBootstrap("rent-free");
  const shift = boot.shift!;
  assert.equal(rentExpenseProblem(shift.id, [], { rent: 0 }), false);
  assert.equal(rentExpenseProblem(shift.id, [], {}), false);
  assert.equal(rentExpenseProblem(shift.id, [], undefined), false);
  // Teammates don't see the amount, only that rent is due.
  assert.ok(rentExpenseProblem(shift.id, [], { rentDue: true }));
  const bookings = boot.bookings!.map((entry) => entry.id === shift.bookingId ? { ...entry, rent: 0 } : entry);
  const state: RegisterState = { ...boot, bookings, deviceId: shift.deviceId, cart: [], pending: [] };
  const closed = demoAction(state, { action: "close", countedCash: 0, pin: DEMO_PIN });
  assert.equal(closed.shift, null);
  assert.ok(closed.shifts[0].closedAt);
});

test("the server blocks missing, removed or renamed Rent and permits a valid Rent expense", {
  skip: !process.env.POS_TEST_DATABASE_URL,
}, async () => {
  process.env.DATABASE_URL = process.env.POS_TEST_DATABASE_URL;
  const owner = randomUUID(), deviceId = randomUUID(), pin = "8392";
  const call = (input: object) => runCommand(owner, { pin, deviceId, ...input });
  await call({ action: "setup", name: "Closing rent check", currency: "USD", timeZone: "UTC" });
  await call({ action: "menu", menu: [{ id: "tea", name: "Tea", category: "", price: 100, groups: [] }] });
  const bookingId = await shiftNow(call, pin, true, undefined, 150000);
  const opened = await call({ action: "open", bookingId, openingCash: 0 });
  const till = opened.shift!.id;
  const close = () => call({ action: "close", shiftId: till, countedCash: 0 });
  await assert.rejects(close, { status: 409, message: "Log Rent in Expenses before closing this till." });
  const expense: Expense = { id: randomUUID(), shiftId: till, createdAt: new Date().toISOString(), label: "Rent", amount: 100, source: "pocket" };
  const sync = (events: object[]) => call({ action: "sync", till, events });
  await sync([{ type: "expense", id: expense.id, shiftId: till, expense }]);
  await sync([{ type: "unexpense", id: randomUUID(), shiftId: till, targetId: expense.id }]);
  await assert.rejects(close, /Log Rent in Expenses/);
  const replacement = { ...expense, id: randomUUID(), label: "Supplies" };
  await sync([{ type: "expense", id: replacement.id, shiftId: till, expense: replacement }]);
  await assert.rejects(close, /Log Rent in Expenses/);
  await sync([{ type: "editExpense", id: randomUUID(), shiftId: till, targetId: replacement.id,
    changes: { label: " rEnT ", amount: 100, source: "pocket" } }]);
  const closed = await close();
  assert.ok(closed.shifts.find((shift) => shift.id === till)?.closedAt);
  assert.equal((await close()).shifts.find((shift) => shift.id === till)?.closedAt, closed.shifts[0].closedAt);
});

test("the server closes a till without Rent when the shift has no rent set", {
  skip: !process.env.POS_TEST_DATABASE_URL,
}, async () => {
  process.env.DATABASE_URL = process.env.POS_TEST_DATABASE_URL;
  const owner = randomUUID(), deviceId = randomUUID(), pin = "8392";
  const call = (input: object) => runCommand(owner, { pin, deviceId, ...input });
  await call({ action: "setup", name: "No rent check", currency: "USD", timeZone: "UTC" });
  await call({ action: "menu", menu: [{ id: "tea", name: "Tea", category: "", price: 100, groups: [] }] });
  const bookingId = await shiftNow(call, pin);
  const opened = await call({ action: "open", bookingId, openingCash: 0 });
  const till = opened.shift!.id;
  const closed = await call({ action: "close", shiftId: till, countedCash: 0 });
  assert.ok(closed.shifts.find((shift) => shift.id === till)?.closedAt);
});
