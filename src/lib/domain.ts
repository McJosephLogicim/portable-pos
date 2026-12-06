import { currencyDigits, discountAmount, legacyPayment } from "./settings";
import { canMake, round, shiftStock, stockAmountFits, stockModel, withoutMenuCosts } from "./stock";
import { withCurrentStockNames } from "./stock-names";
import type {
  CartLine,
  Expense,
  PaymentMethod,
  Product,
  ReceiptLine,
  ReceiptStockUse,
  Sale,
  SaleDiscount,
  SalePart,
  Booking,
  Shift,
  StockItem,
  StockOrigin,
  StockSet,
  StockStart,
  Tender,
} from "./types";

export type MenuItemChange =
  | { action: "removeMenuItem"; productId: string }
  | { action: "restoreMenuItem"; item: Product; index: number };

export function changeMenuItem(menu: Product[], change: MenuItemChange) {
  const id = change.action === "removeMenuItem" ? change.productId : change.item.id;
  const index = menu.findIndex((item) => item.id === id);
  if (change.action === "removeMenuItem") {
    if (index < 0) throw Error("That item is already off the menu.");
    return {
      menu: menu.filter((item) => item.id !== id),
      deletedRecord: { kind: "menuItem" as const, item: menu[index], index },
    };
  }
  if (index >= 0) throw Error("That item is already on the menu.");
  return { menu: [...menu.slice(0, change.index), change.item, ...menu.slice(change.index)] };
}

/** Replace an item by id, including when a previous save already reached the server. */
export function saveMenuItem(menu: Product[], item: Product): Product[] {
  return menu.some((product) => product.id === item.id)
    ? menu.map((product) => (product.id === item.id ? item : product))
    : [...menu, item];
}

function scale(currency: string) {
  return 10 ** currencyDigits(currency);
}

/** A minor-unit amount as the plain text a seller would type, such as "120.00". */
export function amountText(minor: number, currency: string) {
  const digits = currencyDigits(currency);
  return (minor / 10 ** digits).toFixed(digits);
}

export function money(minor: number, currency: string) {
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
  }).format(minor / scale(currency));
}

/** Parse a display amount without rounding away a fractional minor unit. */
export function parseMoney(value: string, currency: string) {
  const input = value.trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(input))
    throw Error("Enter a valid amount.");
  const [whole, fraction = ""] = input.split(".");
  const unit = scale(currency);
  const places = Math.round(Math.log10(unit));
  if (fraction.length > places)
    throw Error(`Use up to ${places} decimal places.`);
  const result =
    Number(whole || "0") * unit + Number(fraction.padEnd(places, "0"));
  if (!Number.isSafeInteger(result) || result > 2_147_483_647)
    throw Error("Amount is too large.");
  return result;
}

export function priceLines(
  menu: Product[],
  cart: CartLine[],
  soldOut: string[] = [],
): ReceiptLine[] {
  if (cart.length > 500) throw Error("One order can contain up to 500 lines.");
  const unavailable = new Set(soldOut);
  return cart.map((line) => {
    const product = menu.find((item) => item.id === line.productId);
    if (!product || unavailable.has(product.id))
      throw Error("An item in this order is unavailable.");
    if (
      !Number.isInteger(line.quantity) ||
      line.quantity < 1 ||
      line.quantity > 999
    )
      throw Error("Quantity must be between 1 and 999.");
    if (line.optionIds.length > 256)
      throw Error("An item can have up to 256 selected options.");
    const choices = new Set(line.optionIds);
    if (choices.size !== line.optionIds.length)
      throw Error("An option was added twice.");
    const selected = product.groups.flatMap((group) => {
      const picked = group.options.filter((option) => choices.has(option.id));
      if (group.required && picked.length !== 1)
        throw Error(`Choose one option for ${group.name}.`);
      return picked;
    });
    if (
      selected.length !== choices.size ||
      selected.some((option) => unavailable.has(option.id))
    )
      throw Error("An option in this order is unavailable.");
    const unitPrice = selected.reduce(
      (sum, option) => sum + option.price,
      product.price,
    );
    if (!Number.isSafeInteger(unitPrice) || unitPrice < 0)
      throw Error("An item in this order has a price that isn't right. Check the menu.");
    return {
      productId: product.id,
      quantity: line.quantity,
      optionIds: selected.map((option) => option.id),
      name: product.name,
      options: selected.map((option) => option.name),
      unitPrice,
    };
  });
}

export function totalLines(lines: ReceiptLine[]) {
  const total = lines.reduce(
    (sum, line) => sum + line.unitPrice * line.quantity,
    0,
  );
  if (!Number.isSafeInteger(total) || total < 0 || total > 2_147_483_647)
    throw Error("Order total is too large.");
  return total;
}

function productStockUses(item: Product): ReceiptStockUse[] {
  if (item.uses?.length) return item.uses.map(({ stockId, amount }) => ({ stockId, amount }));
  return item.stock ? [{ stockId: item.id, amount: 1, counted: true }] : [];
}

/** Older receipts used the first stock recipe the product had on the shift. */
export function legacyStockUses(
  menu: Product[],
  earlierMenus: Product[][],
  previous: Shift["legacyStockUses"] = {},
): Shift["legacyStockUses"] {
  const original = new Map(Object.entries(previous));
  for (const earlier of earlierMenus) {
    for (const item of earlier) {
      if (!original.has(item.id)) original.set(item.id, productStockUses(item));
    }
  }
  const current = new Map(menu.map((item) => [item.id, JSON.stringify(productStockUses(item))]));
  const changed = [...original].filter(([id, uses]) => current.get(id) !== JSON.stringify(uses));
  return changed.length ? Object.fromEntries(changed) : undefined;
}

/**
 * Replay the shift's sales in order. A "Count it" menu item always comes off its count.
 * A stock or prep item only comes off when there's enough of it: at zero, or too little
 * for the sale, the sale goes ahead and nothing is taken. Setting a new amount mid-shift
 * starts the item again from there.
 */
/** One line in a stock item's activity for a shift, oldest first. */
export type StockEntry =
  /** Where the shift started: the opening amount, or the first amount set mid-shift. */
  | { kind: "start"; amount: number; at: string; origin?: StockStart | "midShift"; by?: string }
  | { kind: "added" | "removed"; amount: number; total: number; at: string; by?: string }
  /** A new total entered by hand. `change` is the difference from what was there. */
  | { kind: "set"; amount: number; change: number; at: string; by?: string }
  /** Sales between two other entries, added up. */
  | { kind: "sold"; amount: number; sales: number; total: number; at: string; until: string; ranOut?: true }
  /** The closing count. `change` is the difference from what the sales left. */
  | { kind: "counted"; amount: number; change: number; at: string };

export function stockReplay(shift: Shift, sales: Sale[]) {
  const left: Record<string, number> = { ...(shift.stock ?? {}) };
  const used: Record<string, number> = Object.fromEntries(Object.keys(left).map((id) => [id, 0]));
  /** What each item started from: the opening amount, or the first amount set mid-shift. */
  const start: Record<string, number> = { ...left };
  const peak: Record<string, number> = { ...left };
  /** Stock items a sale found too little of since they were last set. */
  const short = new Set<string>();
  /** What happened to each item, oldest first. */
  const log: Record<string, StockEntry[]> = Object.fromEntries(Object.entries(left).map(([id, amount]) => [id, [{
    kind: "start", amount, at: shift.openedAt, ...(shift.stockOrigin?.items[id] ? { origin: shift.stockOrigin.items[id] } : {}),
  }]]));
  const selling: Record<string, Extract<StockEntry, { kind: "sold" }>> = {};
  const flush = (id: string) => {
    if (selling[id]) log[id].push(selling[id]);
    delete selling[id];
  };
  const recipes = new Map(shift.menu.map((item) => [item.id, productStockUses(item)]));
  const original = new Map(Object.entries(shift.legacyStockUses ?? {}));
  const sold = sales
    .filter((sale) => sale.shiftId === shift.id && !sale.reversedAt)
    .map((sale) => ({ at: Date.parse(sale.createdAt), order: sale.sequence, sale }));
  const sets = (shift.stockSets ?? []).map((set) => ({ at: Date.parse(set.at), order: -1, set }));
  const events: ({ at: number; order: number } & ({ sale: Sale } | { set: StockSet }))[] = [...sold, ...sets];
  events.sort((a, b) => a.at - b.at || a.order - b.order);
  const snap = (n: number) => {
    const rounded = round(n);
    // Keep the precision of a per-serving fraction, snapping away floating-point drift.
    return stockAmountFits(Math.abs(n - rounded), 0) ? rounded : n;
  };
  for (const event of events) {
    if ("set" in event) {
      const { stockId: id, amount, at, by } = event.set;
      const before = left[id];
      flush(id);
      left[id] = event.set.addition ? snap((before ?? 0) + amount) : amount;
      const who = by ? { by } : {};
      const entries = (log[id] ??= []);
      if (event.set.addition) entries.push({ kind: amount < 0 ? "removed" : "added", amount: Math.abs(amount), total: left[id], at, ...who });
      else if (before === undefined) entries.push({ kind: "start", amount, at, origin: "midShift", ...who });
      else entries.push({ kind: "set", amount, change: snap(amount - before), at, ...who });
      used[id] ??= 0;
      start[id] ??= amount;
      peak[id] = Math.max(peak[id] ?? 0, left[id]);
      short.delete(id);
      continue;
    }
    for (const line of event.sale.lines)
      for (const { stockId, amount, counted } of line.stockUses ??
        original.get(line.productId) ?? recipes.get(line.productId) ?? []) {
        if (!(stockId in left)) continue;
        const need = line.quantity * amount;
        const entry = (selling[stockId] ??= { kind: "sold", amount: 0, sales: 0, total: left[stockId], at: event.sale.createdAt, until: event.sale.createdAt });
        entry.until = event.sale.createdAt;
        if (!counted && !stockAmountFits(need, left[stockId])) {
          short.add(stockId);
          entry.ranOut = true;
          continue;
        }
        left[stockId] = snap(left[stockId] - need);
        used[stockId] = snap(used[stockId] + need);
        entry.amount = snap(entry.amount + need);
        entry.total = left[stockId];
      }
    // Count each sale once per item, even when two lines use it.
    for (const id of new Set(event.sale.lines.flatMap((line) => (line.stockUses ?? original.get(line.productId) ?? recipes.get(line.productId) ?? []).map((use) => use.stockId))))
      if (selling[id]) selling[id].sales++;
  }
  for (const id of Object.keys(selling)) flush(id);
  return { left, used, start, short, peak, log };
}

/** What a shift did with one stock item, added up from its activity. */
export interface StockSummary {
  /** Where it started. Items first tracked by an addition start from 0. */
  start: number;
  added: number;
  removed: number;
  /** The net change from totals entered by hand. */
  adjusted: number;
  sold: number;
  /** What the sales left, before any closing count. */
  expected: number;
  counted?: number;
}

/**
 * Everything that happened to each stock item on a shift: how it started, what was added,
 * removed, set by hand and sold, and the closing count.
 */
export function stockActivity(shift: Shift, sales: Sale[]) {
  const replay = stockReplay(shift, sales);
  const entries: Record<string, StockEntry[]> = {};
  const summary: Record<string, StockSummary> = {};
  for (const [id, log] of Object.entries(replay.log)) {
    const list = [...log];
    const counted = shift.closedAt ? shift.closingStock?.[id] : undefined;
    const expected = round(replay.left[id] ?? 0);
    if (counted !== undefined) list.push({ kind: "counted", amount: counted, change: round(counted - expected), at: shift.closedAt! });
    const total: StockSummary = { start: 0, added: 0, removed: 0, adjusted: 0, sold: 0, expected };
    for (const entry of list) {
      if (entry.kind === "start") total.start = entry.amount;
      else if (entry.kind === "added") total.added = round(total.added + entry.amount);
      else if (entry.kind === "removed") total.removed = round(total.removed + entry.amount);
      else if (entry.kind === "set") total.adjusted = round(total.adjusted + entry.change);
      else if (entry.kind === "sold") total.sold = round(total.sold + entry.amount);
    }
    if (counted !== undefined) total.counted = counted;
    entries[id] = list;
    summary[id] = total;
  }
  return { ...replay, entries, summary };
}

/** How much of each stock item is still on hand this shift. */
export function stockLeft(shift: Shift, sales: Sale[]): Record<string, number> {
  return stockReplay(shift, sales).left;
}

/** Apply the full recipe to new orders while retaining the shift's stock counts. */
export function updateShiftMenu(
  shift: Shift,
  menu: Product[],
  counts: Record<string, number> = {},
  stockItems: StockItem[] = [],
  at = new Date().toISOString(),
): Shift {
  const current = withoutMenuCosts(menu);
  const stockSets = [...(shift.stockSets ?? [])];
  const counted = new Set([...Object.keys(shift.stock ?? {}), ...stockSets.map((set) => set.stockId)]);
  // Keep the labels of any counted products that are taken off sale.
  const tracked = new Map(shiftStock(shift).items.map((item) => [item.id, item]));
  const catalog = new Map(stockItems.map((item) => [item.id, item]));
  for (const item of current) {
    for (const use of productStockUses(item)) {
      if (counted.has(use.stockId)) continue;
      const ingredient = catalog.get(use.stockId);
      const startingCount = validCount(counts[use.stockId])
        ? counts[use.stockId]
        : use.counted ? 0 : ingredient?.onHand;
      if (!validCount(startingCount)) continue;
      counted.add(use.stockId);
      stockSets.push({ stockId: use.stockId, amount: startingCount, at });
      if (ingredient) tracked.set(ingredient.id, { id: ingredient.id, name: ingredient.name, unit: ingredient.unit });
      else if (use.counted) tracked.set(item.id, { id: item.id, name: item.name, unit: "piece" });
    }
  }

  return {
    ...shift,
    menu: current,
    legacyStockUses: legacyStockUses(current, [shift.menu], shift.legacyStockUses),
    stockSets: stockSets.length ? stockSets : undefined,
    settings: tracked.size ? { ...shift.settings, stockItems: withCurrentStockNames([...tracked.values()], current, stockItems) } : shift.settings,
  };
}

export function validCount(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1_000_000 && round(n) === n;
}

/** Shifts belong to the same booth when they share an organizer and an event. */
export function boothKey(booking: Pick<Booking, "organizer" | "event"> | null | undefined) {
  return JSON.stringify([booking?.organizer?.id ?? null, booking?.event?.id ?? null]);
}

/**
 * The latest closed shift for the same organizer and event as `booking`. Stock only carries
 * over inside a booth, so another event's or organizer's leftovers never start this one.
 * Shift numbers follow the register's opening order, even when tills overlap.
 */
export function lastClosedShift(shifts: Shift[], bookings: readonly Booking[] | undefined, booking: Pick<Booking, "id" | "organizer" | "event"> | undefined) {
  if (!booking) return undefined;
  const key = boothKey(booking);
  const byId = new Map((bookings ?? []).map((b) => [b.id, b]));
  return shifts.reduce<Shift | undefined>((last, shift) => {
    if (!shift.closedAt || shift.bookingId === booking.id || (last && shift.number <= last.number)) return last;
    const own = shift.bookingId ? byId.get(shift.bookingId) : undefined;
    return own && boothKey(own) === key ? shift : last;
  }, undefined);
}

/**
 * How each opening amount was set. An amount equal to the carried closing count is carried
 * over, any other amount sent is a fresh count, and the rest is the saved starting amount.
 */
export function openingOrigin(
  model: Pick<ReturnType<typeof openingStockModel>, "carried">,
  sent: Record<string, number>,
  opening: Record<string, number>,
  previous?: Pick<Shift, "id" | "number" | "bookingId">,
): StockOrigin | undefined {
  const items: Record<string, StockStart> = {};
  for (const id of Object.keys(opening))
    items[id] = id in model.carried && (sent[id] === undefined || sent[id] === model.carried[id]) ? "carried"
      : sent[id] !== undefined ? "counted" : "saved";
  if (!Object.keys(items).length) return undefined;
  const carried = Object.values(items).includes("carried");
  return { items, ...(carried && previous ? { from: { id: previous.id, number: previous.number, ...(previous.bookingId ? { bookingId: previous.bookingId } : {}) } } : {}) };
}

export function openingStockModel(menu: Product[], catalog: StockItem[] | undefined, previous?: Shift) {
  const { items, limits } = stockModel(catalog, menu);
  const current = new Map(items.map((item) => [item.id, item]));
  const catalogIds = new Set(catalog?.map((item) => item.id));
  const priorItems = new Map(previous && shiftStock(previous).items.map((item) => [item.id, item]));
  const extra: StockItem[] = [];
  const carried = Object.fromEntries<number>(Object.entries(previous?.closingStock ?? {}).flatMap<[string, number]>(([id, amount]) => {
    if (!validCount(amount) || (previous?.mergedAt && catalogIds.has(id))) return [];
    const before = priorItems.get(id);
    const item = current.get(id);
    if (item) return !before || item.unit === before.unit ? [[id, amount]] : [];
    // Older tills recorded items added mid-shift as stock events without a catalog flag.
    if (!before || !(before.tillOnly || (
      !Object.hasOwn(previous?.stock ?? {}, id) && previous?.stockSets?.some((set) => set.stockId === id && set.eventId && !set.catalogItem)
    ))) return [];
    const { name, unit } = before;
    extra.push({ id, name, unit, tillOnly: true });
    return [[id, amount]];
  }));
  return { items: [...items, ...extra], limits, carried, extra };
}

/**
 * Use a fresh count when entered, then the previous closing count, then the catalog default.
 * Menu items set to "Count it" need a count, and every checklist line must be ticked.
 */
export function checkOpening(
  menu: Product[],
  stockItems: StockItem[] | undefined,
  checklist: { id: string }[],
  stock: Record<string, number>,
  checked: string[],
  model = openingStockModel(menu, stockItems),
) {
  const { items, limits, carried } = model;
  const opening: Record<string, number> = {};
  for (const item of items) {
    const counted = stock[item.id] ?? carried[item.id];
    if (counted !== undefined && !validCount(counted)) throw Error(`Check the count for ${item.name}.`);
    if (limits.has(item.id) && counted === undefined) throw Error(`Count the ${item.name} before opening.`);
    const start = counted ?? item.onHand;
    if (validCount(start)) opening[item.id] = start;
  }
  if (checklist.some((c) => !checked.includes(c.id)))
    throw Error("Tick every line of the opening checklist.");
  return opening;
}

/** Whether a shift has rent set in its details, so its till must log Rent before closing. */
export function rentDue(booking: Pick<Booking, "rent" | "rentDue"> | undefined) {
  return Boolean(booking && ((booking.rent ?? 0) > 0 || booking.rentDue));
}

/**
 * When the shift has rent set, only a current rent expense on this till satisfies the
 * closing requirement. With no rent set, nothing is required.
 */
export function rentExpenseProblem(shiftId: string, expenses: Expense[], booking: Pick<Booking, "rent" | "rentDue"> | undefined) {
  if (!rentDue(booking)) return false;
  return expenses.some((expense) => expense.shiftId === shiftId && !expense.voidedAt && expense.label.trim().toLowerCase() === "rent")
    ? false : "Log Rent in Expenses before closing this till.";
}

/**
 * Check the closing count. Menu items set to "Count it" must be counted. Stock and
 * prep items are optional: only the ones counted are kept.
 */
export function checkClosing(shift: Shift, counted: Record<string, number> | undefined) {
  // Everything tracked: counted at opening, or set during the shift.
  const opened = Object.keys(stockLeft(shift, []));
  const { items, limits } = shiftStock(shift);
  const kept: Record<string, number> = {};
  for (const id of opened) {
    const n = counted?.[id];
    const name = items.find((i) => i.id === id)?.name ?? "stock";
    if (n === undefined && limits.has(id)) throw Error(`Count the ${name} left before closing.`);
    if (n === undefined) continue;
    if (!validCount(n)) throw Error(`Check the count for ${name}.`);
    kept[id] = n;
  }
  return Object.keys(kept).length ? kept : undefined;
}

/**
 * Set how much of a stock item is on hand during a shift. Sales from now take from the
 * new amount; earlier sales stay as they were. A stock item the shift wasn't tracking is
 * tracked from now.
 */
/**
 * What a closed shift had left of each stock item. Shifts closed before this was saved
 * fall back to the closing count, or the opening amount less what the sales used.
 */
export function shiftLeftovers(shift: Shift): Record<string, number> {
  if (shift.leftStock) return shift.leftStock;
  const left: Record<string, number> = {};
  for (const [id, n] of Object.entries(shift.stock ?? {}))
    if (!shift.stockSets?.some((set) => set.stockId === id)) left[id] = Math.max(0, round(n - (shift.usedStock?.[id] ?? 0)));
  return { ...left, ...shift.closingStock };
}

/**
 * Add up what finished booths had left of each stock and prep item. Items none of them
 * tracked are left out, so their starting amount stays as it is.
 */
export function mergeLeftovers(shifts: Shift[], stockItems: StockItem[] | undefined) {
  const ids = new Set((stockItems ?? []).map((item) => item.id));
  const total: Record<string, number> = {};
  for (const shift of shifts)
    for (const [id, n] of Object.entries(shiftLeftovers(shift)))
      if (ids.has(id) && Number.isFinite(n)) total[id] = round((total[id] ?? 0) + Math.max(0, n));
  return total;
}

/** Shifts whose leftovers can still be merged: closed, not merged yet, with something tracked. */
export function mergeableShifts(shifts: Shift[], stockItems: StockItem[] | undefined) {
  return shifts.filter((s) => s.closedAt && !s.mergedAt && Object.keys(mergeLeftovers([s], stockItems)).length);
}

export function setShiftStock(
  shift: Shift,
  stockItems: StockItem[] | undefined,
  now: Record<string, number>,
  at = new Date().toISOString(),
  by?: string,
) {
  const ids = Object.keys(now).filter((id) => validCount(now[id]));
  if (!ids.length) return shift;
  const tracked = [...(shift.settings.stockItems ?? [])];
  const sets: StockSet[] = [...(shift.stockSets ?? [])];
  for (const id of ids) {
    const item = stockItems?.find((i) => i.id === id);
    if (!item) continue;
    if (!tracked.some((i) => i.id === id)) tracked.push({
      id: item.id, name: item.name, unit: item.unit, ...(item.tillOnly ? { tillOnly: true } : {}),
    });
    sets.push({ stockId: id, amount: now[id], at, ...(by ? { by } : {}) });
  }
  return {
    ...shift,
    stockSets: sets,
    settings: tracked.length === (shift.settings.stockItems?.length ?? 0) ? shift.settings : { ...shift.settings, stockItems: tracked },
  };
}

/** Refuse an order that needs more of a "Count it" menu item than is left. Stock items never refuse one. */
export function checkStock(
  shift: Pick<Shift, "menu" | "settings">,
  cart: { productId: string; quantity: number }[],
  left: Record<string, number>,
) {
  const model = shiftStock(shift);
  const wanted = new Map<string, { amount: number; productId: string }>();
  for (const line of cart)
    for (const use of model.uses.get(line.productId) ?? [])
      if (use.stockId in left && model.limits.has(use.stockId)) {
        const now = wanted.get(use.stockId);
        wanted.set(use.stockId, {
          amount: (now?.amount ?? 0) + line.quantity * use.amount,
          productId: now?.productId ?? line.productId,
        });
      }
  for (const [id, need] of wanted) {
    const have = Math.max(0, left[id]);
    if (!stockAmountFits(need.amount, have)) {
      const name = shift.menu.find((p) => p.id === need.productId)?.name ?? "That item";
      const most = canMake(model, left, need.productId) ?? 0;
      throw Error(most ? `Only ${most} more ${name} can be made.` : `${name} is sold out.`);
    }
  }
}

interface SaleInput {
  id: string;
  shift: Shift;
  sequence: number;
  cart: CartLine[];
  soldOut: string[];
  tender: Tender;
  /** Discounts picked for the sale. They stack, each worked out on the subtotal. */
  discountIds?: string[];
  /** What was handed over for the last part, `tender`. It covers the rest of the total. */
  received: number;
  /** Parts paid before the last one, when the customer split the payment. */
  parts?: SplitInput[];
  createdAt: string;
  /** Units left of stock-tracked items before this sale. */
  stock?: Record<string, number>;
  /** Photos of the payment or discount ID. */
  proofs?: string[];
  /**
   * A sale another phone already took, arriving to be recorded. The money changed hands,
   * so sold-out marks, stock counts, photos and a closed shift don't turn it away.
   */
  recorded?: boolean;
}

/** How many proof photos a sale needs: one per payment part that asks for it, one per discount that does. */
export function proofsNeeded(shift: Shift, tender: Tender, discountIds: string[] = [], parts: SplitInput[] = []) {
  const paid = [...parts.map((p) => p.tender), tender];
  return (
    paid.filter((id) => shift.settings.payments.find((p) => p.id === id)?.proof).length +
    discountIds.filter((id) => shift.settings.discounts.find((d) => d.id === id)?.proof).length
  );
}

/** Every discount on a receipt, including receipts saved with a single discount. */
export function saleDiscounts(sale: Pick<Sale, "discounts" | "discount">): SaleDiscount[] {
  return sale.discounts ?? (sale.discount ? [sale.discount] : []);
}

/** "Senior / PWD + Staff" for a receipt's discounts. */
export function discountNames(sale: Pick<Sale, "discounts" | "discount">) {
  return saleDiscounts(sale).map((d) => d.name).join(" + ");
}

/** An earlier part of a split payment: some of the total, paid in one method. */
export interface SplitInput {
  tender: Tender;
  amount: number;
}

/** Every method a sale was paid with and how much each covered. */
export function salePayments(sale: Pick<Sale, "payment" | "total" | "splits">): SalePart[] {
  return sale.splits?.length ? sale.splits : [{ ...sale.payment, amount: sale.total }];
}

/** "GCash + Cash" for a split sale, the method name otherwise. */
export function paymentNames(sale: Pick<Sale, "payment" | "total" | "splits">) {
  return salePayments(sale).map((p) => p.name).join(" + ");
}

function salePart(method: PaymentMethod, amount: number): SalePart {
  return {
    id: method.id,
    name: method.name,
    kind: method.kind,
    ...(method.icon && { icon: method.icon }),
    ...(method.presetId !== undefined && { presetId: method.presetId }),
    amount,
  };
}

/**
 * Subtotal, discounts and total for a cart, using the shift's own discount list.
 * Discounts stack: each is worked out on the subtotal, the same way a single discount is,
 * and together they never take off more than the subtotal.
 */
export function priceOrder(
  shift: Shift,
  lines: ReceiptLine[],
  discountIds: string[] = [],
) {
  const subtotal = totalLines(lines);
  const wanted = new Set(discountIds);
  if (wanted.size > 20) throw Error("Pick 20 discounts at most.");
  for (const id of wanted)
    if (!shift.settings.discounts.some((d) => d.id === id)) throw Error("That discount is not available this shift.");
  let left = subtotal;
  const discounts: SaleDiscount[] = shift.settings.discounts
    .filter((d) => wanted.has(d.id))
    .map((found) => {
      const amount = Math.min(left, discountAmount(found, subtotal));
      left -= amount;
      return { id: found.id, name: found.name, amount };
    });
  return {
    subtotal,
    ...(discounts.length ? { discounts } : {}),
    total: left,
  };
}

export function makeSale(input: SaleInput): Sale {
  if ((input.shift.closedAt && !input.recorded) || !input.cart.length)
    throw Error("An open shift and at least one item are required.");
  // Methods switched off later stay in the shift snapshot so pending receipts still sync.
  const methodFor = (id: Tender) => input.shift.settings.payments.find((p) => p.id === id);
  const method = methodFor(input.tender);
  if (!method) throw Error("That payment method isn't on this shift.");
  const parts = (input.parts ?? []).map((part) => {
    const found = methodFor(part.tender);
    if (!found) throw Error("That payment method isn't on this shift.");
    if (!Number.isSafeInteger(part.amount) || part.amount < 1) throw Error("Each part of a split payment needs an amount.");
    return salePart(found, part.amount);
  });
  if (parts.length > 7) throw Error("Split the payment into 8 parts at most.");
  const recipes = new Map(input.shift.menu.map((item) => [item.id, productStockUses(item)]));
  const lines = priceLines(input.shift.menu, input.cart, input.recorded ? [] : input.soldOut).map((line) => ({
    ...line,
    stockUses: recipes.get(line.productId) ?? [],
  }));
  if (input.stock && !input.recorded) checkStock(input.shift, lines, input.stock);
  const { subtotal, discounts, total } = priceOrder(
    input.shift,
    lines,
    input.discountIds,
  );
  const earlier = parts.reduce((sum, part) => sum + part.amount, 0);
  if (parts.length && earlier >= total) throw Error("The split parts cover more than the total. Remove a part.");
  const due = total - earlier;
  if (
    !Number.isSafeInteger(input.received) ||
    input.received < due ||
    input.received > 2_147_483_647
  )
    throw Error("Enter cash that covers the order total.");
  if (method.kind !== "cash" && input.received !== due)
    throw Error("Confirm the exact amount received.");
  const sale: Sale = {
    id: input.id,
    shiftId: input.shift.id,
    sequence: input.sequence,
    createdAt: input.createdAt,
    lines,
    subtotal,
    ...(discounts ? { discounts } : {}),
    total,
    tender: method.id,
    payment: (({ amount: _, ...payment }) => payment)(salePart(method, due)),
    received: input.received,
    change: input.received - due,
    ...(parts.length ? { splits: [...parts, salePart(method, due)] } : {}),
  };
  if (new TextEncoder().encode(JSON.stringify(sale)).length > 1_000_000)
    throw Error("This order is too large for a single receipt.");
  const proofs = input.proofs ?? [];
  if (!input.recorded && proofs.length < proofsNeeded(input.shift, input.tender, input.discountIds, input.parts)) {
    const needsId = discounts?.find((d) => input.shift.settings.discounts.find((s) => s.id === d.id)?.proof);
    throw Error(
      needsId
        ? `Take a photo of the ${needsId.name} ID first.`
        : `Take a photo of the ${(parts.find((p) => methodFor(p.id)?.proof) ?? method).name} payment first.`,
    );
  }
  if (proofs.length) sale.proofs = proofs.slice(0, 8);
  return sale;
}

export interface MethodTotal extends Pick<PaymentMethod, "id" | "name" | "kind" | "icon" | "presetId"> {
  amount: number;
  count: number;
  expenses: number;
}

export function shiftTotals(shift: Shift, sales: Sale[], expenses: Expense[] = []) {
  const totals = totalsForRecords(shift.settings.payments, sales, expenses, shift.id);
  return { ...totals, expectedCash: shift.openingCash + totals.cash - totals.cashExpenses };
}

/** Booking history is already scoped. Register snapshots contain records from other tills. */
export function totalsForRecords(payments: PaymentMethod[], sales: Sale[], expenses: Expense[], shiftId?: string) {
  const methods = new Map<string, MethodTotal>(
    payments
      .filter((p) => p.on)
      .map((p) => [p.id, { ...p, amount: 0, count: 0, expenses: 0 }]),
  );
  const result = {
    cash: 0,
    total: 0,
    discounts: 0,
    count: 0,
    reversed: 0,
    methods: [] as MethodTotal[],
    /** Paid from any till payment method. */
    tillExpenses: 0,
    cashExpenses: 0,
    /** Paid by someone out of pocket, owed back to them. */
    pocketExpenses: 0,
    /** Paid from somewhere that isn't tracked: part of the shift's costs, not the drawer or anyone's pay-back. */
    otherExpenses: 0,
  };
  for (const e of expenses) {
    if ((shiftId !== undefined && e.shiftId !== shiftId) || e.voidedAt) continue;
    if (e.source === "pocket") {
      result.pocketExpenses += e.amount;
      continue;
    }
    if (e.source === "other") {
      result.otherExpenses += e.amount;
      continue;
    }
    result.tillExpenses += e.amount;
    const deduction = e.deduction;
    if (!deduction || deduction.kind === "cash") result.cashExpenses += e.amount;
    if (deduction?.kind === "member") continue;
    const saved = payments.find((method) => deduction
      ? method.id === deduction.id
      : method.id === "cash" && method.kind === "cash")
      ?? (!deduction ? payments.find((method) => method.kind === "cash") : undefined);
    const payment = saved ?? (deduction ? { ...deduction, kind: deduction.kind } : legacyPayment("cash"));
    const row = methods.get(payment.id) ?? { ...payment, amount: 0, count: 0, expenses: 0 };
    row.expenses += e.amount;
    methods.set(row.id, row);
  }
  for (const sale of sales) {
    if (shiftId !== undefined && sale.shiftId !== shiftId) continue;
    if (sale.reversedAt) {
      result.reversed++;
      continue;
    }
    for (const { amount, ...payment } of salePayments(sale)) {
      const row = methods.get(payment.id) ?? { ...payment, amount: 0, count: 0, expenses: 0 };
      row.amount += amount;
      row.count++;
      methods.set(row.id, row);
      // Change comes out of the drawer, so cash only gains its share of the total.
      if (payment.kind === "cash") result.cash += amount;
    }
    result.total += sale.total;
    for (const d of saleDiscounts(sale)) result.discounts += d.amount;
    result.count++;
  }
  result.methods = [...methods.values()];
  return result;
}
