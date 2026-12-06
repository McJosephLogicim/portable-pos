import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { automaticClosingNeeds, checkClosingNeeds, closingNeedItems, closingNeedLabel, closingNeedsForShift, shiftStockStatus } from "../src/lib/closing-needs";
import { demoBootstrap } from "../src/lib/demo";
import { withoutStockCosts } from "../src/lib/stock";
import { reopenShift } from "../src/lib/reopen-shift";
import { reportText, shiftReport } from "../src/lib/report";
import { mergeServer, queueCommand, loadRegister } from "../src/lib/register-store";
import { runCommand } from "../src/server/register";
import { commandBase } from "../src/lib/offline-command";
import { makeSale } from "../src/lib/domain";
import type { Product, StockItem } from "../src/lib/types";
import { logRent, shiftNow } from "./schedule";

const catalog: StockItem[] = [
  { id: "milk", name: "Milk", unit: "L", purchase: { price: 200, quantity: 1 }, details: { supplier: "Private supplier" } },
  { id: "syrup", name: "Vanilla syrup", unit: "L", prep: { yieldQuantity: 1, uses: [{ stockId: "milk", amount: 1 }], extraBatchCost: 100 } },
  { id: "pitcher", name: "Milk pitcher", unit: "piece", details: { kind: "Equipment", notes: "Private note" } },
];
const input = [{ stockId: "milk", amount: 3 }, { stockId: "syrup", amount: 1.5 }, { stockId: "pitcher", amount: 2 }];
const expected = input.map((item, i) => ({ ...item, name: catalog[i].name, unit: catalog[i].unit, group: ["Stock", "Prep", "Equipment"][i] }));

test("needed items reuse stock, prep, equipment and till items without revealing costs to staff", () => {
  const demo = demoBootstrap("needs"), shift = demo.shift!;
  const settings = withoutStockCosts({ ...demo.business!.settings, stockItems: catalog });
  assert.deepEqual(settings.stockItems, [
    { id: "milk", name: "Milk", unit: "L" },
    { id: "syrup", name: "Vanilla syrup", unit: "L", group: "Prep" },
    { id: "pitcher", name: "Milk pitcher", unit: "piece", group: "Equipment" },
  ]);
  const business = { ...demo.business!, settings };
  const legacySettings = { ...settings, stockItems: catalog.map(({ id, name, unit }) => ({ id, name, unit })) };
  assert.deepEqual(commandBase("open", business, [], []), [business.currency, [], legacySettings]);
  shift.settings.stockItems = settings.stockItems;
  const before = structuredClone(shift);
  assert.deepEqual(checkClosingNeeds(shift, settings.stockItems, input), expected);
  const extra = { id: "cups", name: "Paper cups", unit: "piece" };
  assert.deepEqual(checkClosingNeeds(shift, [...catalog, extra], [{ stockId: "cups", amount: 50 }]),
    [{ stockId: "cups", name: "Paper cups", unit: "piece", group: "Stock", amount: 50 }]);
  assert.deepEqual(checkClosingNeeds(shift, undefined), []);
  assert.deepEqual(shift, before);
  assert.deepEqual(closingNeedItems(shift).map((item) => item.group), ["Stock", "Prep", "Equipment"]);
  for (const invalid of [[{ stockId: "missing", amount: 1 }], [{ stockId: "milk", amount: 0 }], [{ stockId: "milk", amount: -1 }],
    [{ stockId: "milk", amount: 0.0001 }], [{ stockId: "milk", amount: Infinity }], [input[0], input[0]]]) {
    assert.throws(() => checkClosingNeeds(shift, catalog, invalid));
  }
});

test("counted items from the till and current menu are needed as menu items without duplicate stock rows", () => {
  const shift = demoBootstrap("menu-needs").shift!;
  const bread: Product = { id: "bread", name: "Bread", category: "Bakery", price: 100, groups: [], stock: true };
  const cookie: Product = { ...bread, id: "cookie", name: "Cookie" };
  shift.menu = [bread];
  shift.settings.stockItems = [];
  const menu = [bread, cookie, { ...bread, id: "coffee", name: "Coffee", stock: false },
    { ...bread, id: "latte", name: "Latte", stock: false, uses: [{ stockId: "milk", amount: 0.2 }] }];
  const items = closingNeedItems(shift, [{ id: "bread", name: "Bread", unit: "piece" }], menu);
  assert.deepEqual(items.map(({ id, group }) => ({ id, group })), [{ id: "bread", group: "Menu items" }, { id: "cookie", group: "Menu items" }]);
  assert.deepEqual(checkClosingNeeds(shift, [], [{ stockId: "cookie", amount: 20 }], menu),
    [{ stockId: "cookie", name: "Cookie", unit: "piece", group: "Menu items", amount: 20 }]);
});

test("automatic needs use known inventory, the 20 percent boundary, restocks, and physical closing counts", () => {
  const shift = demoBootstrap("automatic-needs").shift!;
  shift.menu = [];
  shift.settings.stockItems = catalog;
  shift.stock = { milk: 10, syrup: 5, pitcher: 1 };
  assert.deepEqual(automaticClosingNeeds(shift, []), []);
  const counted = { ...shift, closingStock: { milk: 2, syrup: 0 } };
  assert.deepEqual(automaticClosingNeeds(counted, []).map(({ stockId, status, remaining }) => ({ stockId, status, remaining })),
    [{ stockId: "milk", status: "low", remaining: 2 }, { stockId: "syrup", status: "out", remaining: 0 }]);
  assert.deepEqual(automaticClosingNeeds({ ...shift, closingStock: { milk: 2.001 } }, []), []);
  const { stock: _stock, ...unknown } = shift;
  assert.deepEqual(automaticClosingNeeds(unknown, [], catalog), []);
  const restocked = { ...shift, stock: { milk: 0 }, stockSets: [{ stockId: "milk", amount: 10, addition: true, at: shift.openedAt }] };
  assert.equal(automaticClosingNeeds({ ...restocked, closingStock: { milk: 2 } }, [])[0].status, "low");
  const product: Product = { id: "coffee", name: "Coffee", category: "", price: 100, groups: [], uses: [{ stockId: "milk", amount: 1 }] };
  shift.menu = [product];
  const sale = makeSale({ id: "milk-sale", shift, sequence: 1, cart: [{ productId: product.id, quantity: 8, optionIds: [] }], tender: "cash", received: 800, soldOut: [], createdAt: new Date().toISOString() });
  assert.equal(automaticClosingNeeds(shift, [sale])[0].status, "low");
  assert.deepEqual(automaticClosingNeeds(shift, [{ ...sale, reversedAt: sale.createdAt }]), []);
  assert.deepEqual(automaticClosingNeeds({ ...shift, closingStock: { milk: 10 } }, [sale]), []);
  const manual = checkClosingNeeds(shift, catalog, [{ stockId: "pitcher" }]);
  assert.equal(closingNeedLabel(manual[0]), "Needed");
  assert.deepEqual(closingNeedsForShift({ ...counted, closingNeeds: manual }, [], catalog).map((item) => item.stockId), ["milk", "syrup", "pitcher"]);
  const duplicate = checkClosingNeeds(shift, catalog, [{ stockId: "milk" }]);
  const merged = closingNeedsForShift({ ...counted, closingNeeds: duplicate }, [], catalog);
  assert.equal(merged.filter((item) => item.stockId === "milk").length, 1);
  assert.equal(merged.find((item) => item.stockId === "milk")!.status, "low");
});

test("shift stock status lists out and low first, and a closed shift uses its saved figures", () => {
  const shift = demoBootstrap("stock-status").shift!;
  const product: Product = { id: "coffee", name: "Coffee", category: "", price: 100, groups: [], uses: [{ stockId: "milk", amount: 1 }] };
  shift.menu = [product];
  shift.settings.stockItems = catalog;
  shift.stock = { milk: 10, syrup: 0, pitcher: 1 };
  const sale = makeSale({ id: "status-sale", shift, sequence: 1, cart: [{ productId: "coffee", quantity: 8, optionIds: [] }], tender: "cash", received: 800, soldOut: [], createdAt: new Date().toISOString() });
  const open = shiftStockStatus(shift, [sale]);
  assert.deepEqual(open.map(({ id, level, left, sold, reference, counted }) => ({ id, level, left, sold, reference, counted })), [
    { id: "syrup", level: "out", left: 0, sold: 0, reference: 0, counted: false },
    { id: "milk", level: "low", left: 2, sold: 8, reference: 10, counted: false },
    { id: "pitcher", level: "ok", left: 1, sold: 0, reference: 1, counted: false },
  ]);
  assert.equal(open[1].name, "Milk");
  // Closed, with none of its sales on this phone: the closing figures still read right.
  const closed = { ...shift, closedAt: new Date().toISOString(), closingStock: { pitcher: 0 }, usedStock: { milk: 9 }, leftStock: { milk: 1, syrup: 0, pitcher: 0 } };
  assert.deepEqual(shiftStockStatus(closed, []).map(({ id, level, left, sold, counted }) => ({ id, level, left, sold, counted })), [
    { id: "syrup", level: "out", left: 0, sold: 0, counted: false },
    { id: "pitcher", level: "out", left: 0, sold: 0, counted: true },
    { id: "milk", level: "low", left: 1, sold: 9, counted: false },
  ]);
  const { stock: _stock, ...untracked } = shift;
  assert.deepEqual(shiftStockStatus(untracked, []), []);
});

test("automatic needs sync offline and refresh for late sales while preserving physical counts", { skip: !process.env.POS_TEST_DATABASE_URL }, async () => {
  process.env.DATABASE_URL = process.env.POS_TEST_DATABASE_URL;
  for (const physical of [false, true]) {
    const owner = crypto.randomUUID(), pin = "4567", deviceId = crypto.randomUUID();
    const call = (command: object) => runCommand(owner, { deviceId, pin, ...command });
    const setup = await call({ action: "setup", name: "Automatic needed list", currency: "USD", timeZone: "UTC" });
    await call({ action: "menu", menu: [
      { id: "coffee", name: "Coffee", category: "Drinks", price: 100, groups: [], uses: [{ stockId: "milk", amount: 1 }] },
      { id: "bread", name: "Bread", category: "Bakery", price: 100, groups: [], stock: true },
    ] });
    await call({ action: "settings", name: "Automatic needed list", currency: "USD", timeZone: "UTC", settings: { ...setup.business!.settings, stockItems: catalog } });
    const bookingId = await shiftNow(call, pin);
    const opened = await call({ action: "open", openingCash: 0, bookingId, stock: { milk: 10, syrup: 5, pitcher: 1, bread: 10 }, checked: [] });
    const shift = opened.shift!;
    const sale = (quantity: number, sequence: number, at: string) => makeSale({ id: crypto.randomUUID(), shift, sequence,
      cart: [{ productId: "coffee", quantity, optionIds: [] }], tender: "cash", received: quantity * 100, soldOut: [], createdAt: at });
    const first = sale(8, 1, new Date().toISOString());
    await call({ action: "sync", till: shift.id, events: [{ type: "sale", id: first.id, shiftId: shift.id, sale: first }] });
    await logRent(call, shift.id, deviceId);
    await mergeServer(owner, await call({ action: "bootstrap" }));
    const local = await queueCommand(owner, { action: "close", countedCash: 800, closingStock: { syrup: 0, bread: 2, ...(physical ? { milk: 3 } : {}) }, closingNeeds: [{ stockId: "pitcher" }], pin });
    const pending = local.state.pending[0];
    if (pending.type !== "command") throw Error("Expected close command");
    const projected = local.state.shifts.find((item) => item.id === shift.id)!;
    assert.equal(projected.closingNeeds!.find((item) => item.stockId === "milk")?.status, physical ? undefined : "low");
    const request = { action: "offlineCommand", request: pending.request, approval: pending.approval };
    const closed = await call(request);
    const saved = closed.shifts.find((item) => item.id === shift.id)!;
    assert.deepEqual(saved.closingNeeds, projected.closingNeeds);
    assert.deepEqual((await call(request)).shifts, closed.shifts);
    const late = sale(2, 2, saved.closedAt!);
    const refreshed = await call({ action: "sync", till: shift.id, events: [{ type: "sale", id: late.id, shiftId: shift.id, sale: late }] });
    const updated = refreshed.shifts.find((item) => item.id === shift.id)!;
    assert.equal(updated.closingNeeds!.find((item) => item.stockId === "milk")?.status, physical ? undefined : "out");
    assert.equal(updated.closingNeeds!.find((item) => item.stockId === "syrup")!.status, "out");
    assert.equal(updated.closingNeeds!.find((item) => item.stockId === "bread")!.status, "low");
    assert.equal(updated.closingNeeds!.find((item) => item.stockId === "pitcher")!.status, "needed");
    const text = reportText(shiftReport(updated, refreshed.sales, refreshed.expenses ?? [], refreshed.business!), String);
    assert.match(text, /Vanilla syrup: Out of stock/);
    assert.match(text, /Bread: Low stock/);
    assert.match(text, /Milk pitcher: Needed/);
  }
});

test("closing needs survive offline replay, retries, catalog deletion and reloading the report", { skip: !process.env.POS_TEST_DATABASE_URL }, async () => {
  process.env.DATABASE_URL = process.env.POS_TEST_DATABASE_URL;
  const owner = crypto.randomUUID(), pin = "4567", deviceId = crypto.randomUUID();
  const call = (command: object) => runCommand(owner, { deviceId, pin, ...command });
  const setup = await call({ action: "setup", name: "Needed list", currency: "USD", timeZone: "UTC" });
  await call({ action: "menu", menu: [{ id: "coffee", name: "Coffee", category: "Drinks", price: 100, groups: [] },
    { id: "bread", name: "Bread", category: "Bakery", price: 100, groups: [], stock: true }] });
  await call({ action: "settings", name: "Needed list", currency: "USD", timeZone: "UTC", settings: { ...setup.business!.settings, stockItems: catalog } });
  const bookingId = await shiftNow(call, pin);
  const opened = await call({ action: "open", openingCash: 0, bookingId, stock: { milk: 6, syrup: 2, pitcher: 1, bread: 5 }, checked: [] });
  await logRent(call, opened.shift!.id, deviceId);
  await mergeServer(owner, await call({ action: "bootstrap" }));
  const expectedNeeds = [...expected, { stockId: "bread", amount: 12, name: "Bread", unit: "piece", group: "Menu items" }];
  const local = await queueCommand(owner, { action: "close", countedCash: 0, closingStock: { bread: 5 }, closingNeeds: [...input, { stockId: "bread", amount: 12 }], pin });
  const projected = local.state.shifts.find((shift) => shift.id === opened.shift!.id)!;
  assert.deepEqual(projected.closingNeeds, expectedNeeds);
  assert.deepEqual(projected.stock, opened.shift!.stock);
  assert.equal(projected.closingStock!.bread, 5);
  const pending = local.state.pending[0];
  if (pending.type !== "command") throw Error("Expected close command");
  const request = { action: "offlineCommand", request: pending.request, approval: pending.approval };
  const closed = await call(request);
  assert.deepEqual((await call(request)).shifts, closed.shifts);
  await mergeServer(owner, closed, [pending.id]);
  const saved = (await loadRegister(owner)).shifts.find((shift) => shift.id === opened.shift!.id)!;
  assert.deepEqual(saved.closingNeeds, expectedNeeds);
  const changed = await call({ action: "settings", name: "Needed list", currency: "USD", timeZone: "UTC", settings: { ...setup.business!.settings, stockItems: [] } });
  const historical = changed.shifts.find((shift) => shift.id === saved.id)!;
  assert.deepEqual(historical.closingNeeds, expectedNeeds);
  const report = shiftReport(historical, [], changed.expenses ?? [], changed.business!);
  const text = reportText(report, String);
  assert.match(text, /NEEDED FOR NEXT SHIFT/);
  assert.match(text, /Equipment · Milk pitcher: 2 pieces/);
  assert.match(text, /Prep · Vanilla syrup: 1.5 L/);
  assert.match(text, /Menu items · Bread: 12 pieces/);
  assert.equal(reopenShift(saved).closingNeeds, undefined);
});
