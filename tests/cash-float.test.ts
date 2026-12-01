import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { demoBootstrap } from "../src/lib/demo";
import { shiftTotals } from "../src/lib/domain";
import { reportText, shiftReport } from "../src/lib/report";
import { adjustTillCount, type TillCount } from "../src/lib/till-counts";
import { runCommand } from "../src/server/register";
import { logRent, shiftNow } from "./schedule";

test("cash added for change records its source once and is owed back without becoming an expense", () => {
  const boot = demoBootstrap("counter");
  const shift = { ...boot.shift!, openingCash: 0, openingCount: undefined };
  const context = {
    id: randomUUID(), at: "2026-12-01T04:00:00.000Z", by: "Ana Cruz",
    payments: boot.business!.settings.payments, teammates: [{ id: "bea", name: "Bea Santos" }],
  };
  const change: TillCount = {
    kind: "float", previous: 0, amount: 50000,
    addition: { source: "pocket", deduction: { id: "bea", name: "Client supplied name", kind: "member" } },
  };
  const added = adjustTillCount(shift, [], [], change, context);
  assert.equal(added.floatAdditions?.[0].deduction.name, "Bea Santos");
  assert.equal(added.floatAdditions?.[0].by, "Ana Cruz");
  assert.equal(added.floatAdditions?.[0].amount, 50000);
  assert.equal(adjustTillCount(added, [], [], change, context), added);
  const totals = shiftTotals(added, []);
  assert.equal(totals.expectedCash, 50000);
  assert.equal(totals.total, 0);
  assert.equal(totals.tillExpenses + totals.pocketExpenses, 0);
  const report = shiftReport(added, [], [], boot.business!);
  assert.deepEqual(report.payBack, [{ name: "Bea Santos", amount: 50000 }]);
  assert.match(reportText(report, (amount) => `₱${amount / 100}`), /₱500 · From team · Bea Santos/);
  const corrected = adjustTillCount(added, [], [], { kind: "float", previous: 50000, amount: 60000 });
  assert.deepEqual(corrected.floatAdditions, added.floatAdditions);
  assert.throws(() => adjustTillCount(shift, [], [], {
    ...change, addition: { source: "pocket", deduction: { id: "outside-team", name: "Stranger", kind: "member" } },
  }, context), /Choose a teammate/);
});

test("float sources persist across phones and retries with server-owned teammate and payment names", {
  skip: !process.env.POS_TEST_DATABASE_URL,
}, async () => {
  process.env.DATABASE_URL = process.env.POS_TEST_DATABASE_URL;
  const owner = randomUUID(), deviceId = randomUUID(), pin = "8634";
  const call = (input: object) => runCommand(owner, { pin, deviceId, ...input });
  const boot = await call({ action: "setup", name: "Float sources", currency: "PHP", timeZone: "UTC" });
  await call({ action: "menu", menu: [{ id: "tea", name: "Tea", category: "", price: 100, groups: [] }] });
  const bookingId = await shiftNow(call, pin);
  const opened = await call({ action: "open", bookingId, openingCash: 0 });
  const shiftId = opened.shift!.id;
  const request = { action: "adjustTill", shiftId, till: shiftId, requestId: randomUUID(), change: {
    kind: "float", previous: 0, amount: 30000,
    addition: { source: "pocket", deduction: { id: boot.me!.memberId, name: "Forged name", kind: "member" } },
  } };
  await call(request);
  const retry = await call(request);
  assert.equal(retry.shift!.floatAdditions?.length, 1);
  assert.equal(retry.shift!.floatAdditions?.[0].deduction.name, boot.me!.name);
  const funding = boot.business!.settings.payments.find((p) => p.id === "gcash")!;
  await call({ ...request, requestId: randomUUID(), change: {
    kind: "float", previous: 30000, amount: 70000,
    addition: { source: "till", deduction: { id: funding.id, name: "Forged source", kind: "bank" } },
  } });
  const other = await call({ action: "bootstrap", deviceId: randomUUID(), till: shiftId });
  assert.equal(other.shift!.openingCash, 70000);
  assert.equal(other.shift!.floatAdditions?.length, 2);
  assert.deepEqual(other.shift!.floatAdditions?.[1].deduction, { id: funding.id, name: funding.name, kind: funding.kind });
  assert.equal(other.expenses?.length, 0);
  const report = shiftReport(other.shift!, other.sales, [], other.business!);
  assert.equal(report.payBack[0].amount, 30000);
  assert.equal(report.cash.expected, 70000);
  await assert.rejects(call({ ...request, requestId: randomUUID(), change: {
    kind: "float", previous: 70000, amount: 80000,
    addition: { source: "pocket", deduction: { id: randomUUID(), name: "Another business", kind: "member" } },
  } }), /Choose a teammate/);
  await logRent(call, shiftId, deviceId);
  const closed = await call({ action: "close", shiftId, till: shiftId, countedCash: 70000 });
  assert.equal(closed.shifts.find((s) => s.id === shiftId)!.floatAdditions?.length, 2);
  assert.equal(closed.shifts.find((s) => s.id === shiftId)!.difference, 0);
});
