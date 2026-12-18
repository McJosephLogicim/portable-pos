import { checkCount, type CashCount } from "./cash";
import { setShiftStock, stockLeft, validCount } from "./domain";
import { round, shiftStock } from "./stock";
import type { CashFloatSource, PaymentMethod, Sale, Shift, StockCountEvent, StockItem } from "./types";

export type TillCount =
  | { kind: "float"; previous: number; previousCount?: CashCount; amount: number; count?: CashCount; addition?: CashFloatSource }
  | { kind: "stock"; stockId: string; previous: number | null; amount: number; addition?: boolean; newItem?: { name: string; unit: string } };

export function tillStockItems(shift: Shift, catalog: StockItem[] = []) {
  const items = shiftStock(shift).items;
  const known = new Set(items.map((item) => item.id));
  return [...items, ...catalog.filter((item) => !known.has(item.id))];
}

/** Only change the count the seller saw. Another device may have sold or recounted meanwhile. */
export function adjustTillCount(shift: Shift, sales: Sale[], catalog: StockItem[] | undefined, change: TillCount, recorded?: {
  id: string; at: string; by?: string;
  payments: PaymentMethod[]; teammates: { id: string; name: string }[];
}) {
  if (shift.closedAt) throw Error("This till has closed.");
  if (change.kind === "float") {
    if (recorded && shift.floatAdditions?.some((entry) => entry.id === recorded.id)) return shift;
    if (shift.openingCash !== change.previous || JSON.stringify(shift.openingCount ?? {}) !== JSON.stringify(change.previousCount ?? {})) throw Error("The float changed. Reopen the editor for the latest amount.");
    if (!Number.isSafeInteger(change.amount) || change.amount < 0 || change.amount > 2147483647)
      throw Error("Enter a valid cash float.");
    let floatAdditions = shift.floatAdditions;
    if (change.addition) {
      const amount = change.amount - change.previous;
      if (!recorded || amount <= 0) throw Error("Enter an amount to add.");
      const { source, deduction } = change.addition;
      const payment = source === "till" ? recorded.payments.find((method) => method.id === deduction.id && method.on) : undefined;
      const selected = source === "pocket" ? recorded.teammates.find((person) => person.id === deduction.id) : payment;
      if (!selected || (source === "pocket") !== (deduction.kind === "member"))
        throw Error(source === "pocket" ? "Choose a teammate." : "Choose a payment method.");
      const kind = payment?.kind ?? "member";
      floatAdditions = [...(floatAdditions ?? []), {
        id: recorded.id, amount, createdAt: recorded.at, by: recorded.by,
        source, deduction: { id: selected.id, name: selected.name, kind },
      }];
    }
    return { ...shift, openingCash: change.amount, openingCount: checkCount(change.count, change.amount),
      ...(floatAdditions?.length ? { floatAdditions } : {}),
    };
  }
  if (!validCount(change.amount)) throw Error("Enter a stock count from 0 to 1,000,000.");
  const items = tillStockItems(shift, catalog);
  let item = items.find((entry) => entry.id === change.stockId);
  if (change.newItem) {
    const name = change.newItem.name.trim().toLowerCase();
    if (item || items.some((entry) => entry.name.toLowerCase() === name))
      throw Error("This stock item already exists. Select it from the list.");
    item = { id: change.stockId, ...change.newItem, tillOnly: true };
  }
  if (!item) throw Error("This item is no longer available.");
  const current = stockLeft(shift, sales)[item.id] ?? null;
  if (current !== change.previous) throw Error("Stock changed. Reopen the editor for the latest count.");
  const next = setShiftStock(shift, [item], { [item.id]: change.amount }, recorded?.at, recorded?.by);
  if (!change.addition) return next;
  // Keep what came in or went out, so the activity shows it as added or removed.
  const delta = round(change.amount - (change.previous ?? 0));
  if (!delta) throw Error("Enter a quantity to add or remove.");
  const sets = [...next.stockSets!];
  sets[sets.length - 1] = { ...sets[sets.length - 1], amount: delta, addition: true };
  return { ...next, stockSets: sets };
}

/** Replay a physical stock movement at the time it happened, including after a retry. */
export function applyStockCount(shift: Shift, event: StockCountEvent, catalog?: StockItem[]): Shift {
  if (shift.stockSets?.some((set) => set.eventId === event.id)) return shift;
  const items = shift.settings.stockItems ?? [];
  const known = tillStockItems(shift, catalog).find((entry) => entry.id === event.item.id);
  const item: StockItem = { ...event.item, ...(!known && { tillOnly: true }) };
  return {
    ...shift,
    stockSets: [...(shift.stockSets ?? []), {
      stockId: event.item.id, amount: event.amount, at: event.at, addition: event.addition, eventId: event.id,
      ...(event.by && { by: event.by }),
      ...(known && !known.tillOnly && { catalogItem: true }),
    }],
    settings: items.some((entry) => entry.id === item.id) ? shift.settings
      : { ...shift.settings, stockItems: [...items, item] },
  };
}
