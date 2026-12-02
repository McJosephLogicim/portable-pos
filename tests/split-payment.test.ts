import assert from "node:assert/strict";
import test from "node:test";
import { makeSale, paymentNames, salePayments, shiftTotals } from "../src/lib/domain";
import { defaultSettings } from "../src/lib/settings";
import type { Shift } from "../src/lib/types";

const shift: Shift = {
  id: crypto.randomUUID(),
  number: 1,
  businessId: "b",
  deviceId: "d",
  openedAt: new Date().toISOString(),
  closedAt: null,
  openingCash: 100000,
  menu: [{ id: "taho", name: "Taho", category: "", price: 25000, groups: [] }],
  settings: { ...defaultSettings("PHP"), currency: "PHP" },
};
// Two taho: ₱500.
const sell = (tender: string, received: number, parts?: { tender: string; amount: number }[], target = shift, proofs?: string[]) =>
  makeSale({
    id: crypto.randomUUID(),
    shift: target,
    sequence: 1,
    cart: [{ productId: "taho", optionIds: [], quantity: 2 }],
    soldOut: [],
    tender,
    received,
    parts,
    proofs,
    createdAt: new Date().toISOString(),
  });

test("a split sale records each method's share, with change on the cash part", () => {
  const sale = sell("cash", 50000, [{ tender: "gcash", amount: 20000 }]);
  assert.equal(sale.total, 50000);
  assert.equal(sale.payment.id, "cash");
  assert.equal(sale.received, 50000);
  assert.equal(sale.change, 20000);
  assert.deepEqual(sale.splits?.map((p) => [p.id, p.amount]), [["gcash", 20000], ["cash", 30000]]);
  assert.equal(paymentNames(sale), "GCash + Cash");
});

test("a one-method sale has no splits and reads the same as before", () => {
  const sale = sell("cash", 100000);
  assert.equal(sale.splits, undefined);
  assert.deepEqual(salePayments(sale).map((p) => [p.id, p.amount]), [["cash", 50000]]);
  assert.equal(sale.change, 50000);
});

test("the last part must cover what's left, exactly for non-cash", () => {
  assert.throws(() => sell("cash", 20000, [{ tender: "gcash", amount: 20000 }]), /covers the order total/);
  assert.throws(() => sell("maya", 35000, [{ tender: "gcash", amount: 20000 }]), /exact amount/);
  assert.equal(sell("maya", 30000, [{ tender: "gcash", amount: 20000 }]).change, 0);
});

test("parts can't cover the whole total or be empty", () => {
  assert.throws(() => sell("cash", 0, [{ tender: "gcash", amount: 50000 }]), /cover more than the total/);
  assert.throws(() => sell("cash", 50000, [{ tender: "gcash", amount: 0 }]), /needs an amount/);
  assert.throws(() => sell("cash", 50000, [{ tender: "nope", amount: 100 }]), /isn't on this shift/);
});

test("drawer cash gains only the cash share; each method totals its share", () => {
  const totals = shiftTotals(shift, [
    sell("cash", 100000, [{ tender: "gcash", amount: 20000 }]),
    sell("gcash", 50000),
  ]);
  assert.equal(totals.total, 100000);
  assert.equal(totals.cash, 30000);
  assert.equal(totals.expectedCash, 130000);
  const by = Object.fromEntries(totals.methods.filter((m) => m.count).map((m) => [m.id, [m.amount, m.count]]));
  assert.deepEqual(by, { cash: [30000, 1], gcash: [70000, 2] });
});

test("each part whose method needs a photo needs its own photo", () => {
  const strict: Shift = {
    ...shift,
    settings: { ...shift.settings, payments: shift.settings.payments.map((p) => (p.kind === "cash" ? p : { ...p, proof: true })) },
  };
  const photo = () => "/api/proofs/" + crypto.randomUUID();
  assert.throws(() => sell("maya", 30000, [{ tender: "gcash", amount: 20000 }], strict, [photo()]), /photo of the GCash payment/);
  assert.equal(sell("maya", 30000, [{ tender: "gcash", amount: 20000 }], strict, [photo(), photo()]).proofs?.length, 2);
  assert.equal(sell("cash", 30000, [{ tender: "gcash", amount: 20000 }], strict, [photo()]).proofs?.length, 1);
});
