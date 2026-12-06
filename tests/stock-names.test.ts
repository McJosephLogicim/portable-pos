import assert from "node:assert/strict";
import test from "node:test";
import { makeSale, stockReplay, updateShiftMenu } from "../src/lib/domain";
import { demoBootstrap } from "../src/lib/demo";
import { defaultSettings, mergeShiftSettings } from "../src/lib/settings";
import { shiftStock } from "../src/lib/stock";
import { withCurrentShiftStockNames } from "../src/lib/stock-names";
import type { Product, Shift, StockItem } from "../src/lib/types";

const demo = demoBootstrap("stock-names").shift!;
const shift: Shift = { ...demo, menu: [], stock: {}, stockSets: undefined, settings: { ...demo.settings, stockItems: [] } };
const redVelvet: Product = { id: "rv", name: "Red velvet", category: "", price: 10000, groups: [], stock: true };

test("renaming a Count it item mid-shift keeps one stock entry under the new name", () => {
  const added = updateShiftMenu(shift, [redVelvet], { rv: 6 }, [], "2026-12-06T04:00:00Z");
  const renamed = updateShiftMenu(added, [{ ...redVelvet, name: "Red velvet crinkles" }], {}, [], "2026-12-06T05:00:00Z");
  assert.deepEqual(shiftStock(renamed).items.map(({ id, name }) => ({ id, name })), [{ id: "rv", name: "Red velvet crinkles" }]);
  assert.deepEqual(renamed.stockSets, added.stockSets);
});

test("renaming a stock item mid-shift renames the till's entry", () => {
  const cups: StockItem = { id: "cups", name: "Cups", unit: "piece", onHand: 50 };
  const open = { ...shift, stock: { cups: 50 }, settings: { ...shift.settings, stockItems: [{ id: "cups", name: "Cups", unit: "piece" }] } };
  const settings = mergeShiftSettings(open.settings, { ...defaultSettings("PHP"), stockItems: [{ ...cups, name: "Paper cups" }] });
  assert.deepEqual(settings.stockItems, [{ id: "cups", name: "Paper cups", unit: "piece" }]);
});

test("an open shift saved with an old name reads under the current name, and its sales still count", () => {
  const added = updateShiftMenu(shift, [redVelvet], { rv: 6 }, [], "2026-12-06T04:00:00Z");
  const sale = makeSale({
    id: "a", shift: added, sequence: 1, cart: [{ productId: "rv", optionIds: [], quantity: 2 }], soldOut: [],
    tender: "cash", received: 20000, createdAt: "2026-12-06T04:30:00Z",
  });
  // Saved before this fix: the menu was renamed but the till kept "Red velvet".
  const stale = { ...added, menu: [{ ...redVelvet, name: "Red velvet crinkles" }] };
  const live = withCurrentShiftStockNames(stale, [{ ...redVelvet, name: "Red velvet crinkles" }], []);
  assert.deepEqual(shiftStock(live).items.map((item) => item.name), ["Red velvet crinkles"]);
  assert.equal(stockReplay(live, [sale]).left.rv, 4);
  // Closed shifts keep the names they closed with.
  const closed = { ...stale, closedAt: "2026-12-06T10:00:00Z" };
  assert.equal(withCurrentShiftStockNames(closed, [{ ...redVelvet, name: "Red velvet crinkles" }]), closed);
});
