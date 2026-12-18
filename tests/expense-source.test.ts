import test from "node:test";
import assert from "node:assert/strict";
import { sourceMatches } from "../src/lib/expense-source";
import { demoBootstrap } from "../src/lib/demo";
import { shiftTotals } from "../src/lib/domain";
import type { Expense } from "../src/lib/types";

test("Other has no payment method or teammate, and the others keep theirs", () => {
  assert.equal(sourceMatches("other", null), true);
  assert.equal(sourceMatches("other", undefined), true);
  assert.equal(sourceMatches("other", { id: "cash", name: "Cash", kind: "cash" }), false);
  assert.equal(sourceMatches("till", { id: "cash", name: "Cash", kind: "cash" }), true);
  assert.equal(sourceMatches("till", { id: "bea", name: "Bea", kind: "member" }), false);
  assert.equal(sourceMatches("pocket", { id: "bea", name: "Bea", kind: "member" }), true);
});

test("an Other expense is a cost that never touches the drawer or pay-back", () => {
  const { shift } = demoBootstrap("other-source");
  const base = { shiftId: shift!.id, createdAt: new Date().toISOString() };
  const expenses: Expense[] = [
    { ...base, id: "a", label: "Decor", amount: 4000, source: "other" },
    { ...base, id: "b", label: "Ice", amount: 1000, source: "till" },
  ];
  const totals = shiftTotals(shift!, [], expenses);
  assert.equal(totals.otherExpenses, 4000);
  assert.equal(totals.tillExpenses, 1000);
  assert.equal(totals.pocketExpenses, 0);
  assert.equal(totals.expectedCash, shift!.openingCash - 1000);
});
