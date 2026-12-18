import { stockReplay, validCount } from "./domain";
import { tillStockItems } from "./till-counts";
import { round, stockAmountFits, stockModel, unitText } from "./stock";
import type { ClosingNeed, ClosingNeedInput, Product, Sale, Shift, StockItem } from "./types";

export const MAX_CLOSING_NEEDS = 500;
export const LOW_STOCK_RATIO = 0.2;
/** Ids of equipment typed in at closing, which isn't on the stock list. */
export const NEW_NEED_PREFIX = "new-";

export function newNeedId(name: string) {
  return NEW_NEED_PREFIX + name.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 100);
}

/** Include the till's equipment and counted menu items, plus the existing stock/prep catalog. */
export function closingNeedItems(shift: Shift, catalog: StockItem[] = [], menu: Product[] = []) {
  const current = new Map(catalog.map((item) => [item.id, item]));
  const countedMenu = stockModel([], [...shift.menu, ...menu]).items;
  const menuIds = new Set(countedMenu.map((item) => item.id));
  const available = new Map(tillStockItems(shift, catalog).map((item) => [item.id, item]));
  for (const item of countedMenu) if (!available.has(item.id)) available.set(item.id, item);
  return [...available.values()].map((saved) => {
    const item = current.get(saved.id);
    const group = menuIds.has(saved.id) ? "Menu items" : item?.prep || saved.prep ? "Prep" : item?.details?.kind || item?.group || saved.details?.kind || saved.group || "Stock";
    return { ...saved, group };
  });
}

export function checkClosingNeeds(shift: Shift, catalog: StockItem[] | undefined, input: ClosingNeedInput[] = [], menu: Product[] = []): ClosingNeed[] {
  if (input.length > MAX_CLOSING_NEEDS) throw Error(`Add up to ${MAX_CLOSING_NEEDS} needed items.`);
  const items = new Map(closingNeedItems(shift, catalog, menu).map((item) => [item.id, item]));
  const seen = new Set<string>();
  return input.map(({ stockId, amount, name, unit }) => {
    const typed = name?.trim();
    if (!items.has(stockId) && typed && stockId.startsWith(NEW_NEED_PREFIX)) {
      if (seen.has(stockId)) throw Error(`${typed} is already on the needed list.`);
      seen.add(stockId);
      return { stockId, amount: 1, name: typed, unit: unit?.trim() || "piece", group: "Equipment", source: "manual" as const, status: "needed" as const };
    }
    const item = items.get(stockId);
    if (!item) throw Error("A needed item is no longer available. Remove it and choose another.");
    if (seen.has(stockId)) throw Error(`${item.name} is already on the needed list.`);
    if (amount !== undefined && (!validCount(amount) || amount <= 0)) throw Error(`Enter a quantity above 0 for ${item.name}.`);
    seen.add(stockId);
    return { stockId, amount: amount ?? 1, name: item.name, unit: item.unit, group: item.group,
      ...(amount === undefined ? { source: "manual" as const, status: "needed" as const } : {}),
    };
  });
}

export type StockLevel = "out" | "low" | "ok";

/** Out at zero; low at {@link LOW_STOCK_RATIO} of the most it had this shift, or when a sale found too little. */
export function stockLevel(count: number, peak: number | undefined, short = false) {
  const remaining = round(Math.max(0, count));
  const reference = Math.max(0, peak ?? remaining);
  const low = (reference > 0 && stockAmountFits(remaining, reference * LOW_STOCK_RATIO)) || short;
  const level: StockLevel = remaining === 0 ? "out" : low ? "low" : "ok";
  return { remaining, reference, level };
}

export interface ShiftStockRow {
  id: string;
  name: string;
  unit: string;
  /** What it had at its fullest this shift: the start plus anything added. */
  reference: number;
  sold: number;
  left: number;
  /** Left is a closing count rather than what the sales worked out. */
  counted: boolean;
  level: StockLevel;
}

const levelOrder: Record<StockLevel, number> = { out: 0, low: 1, ok: 2 };

/**
 * Where each tracked stock item stands on a shift: out and low first. A closed shift uses the
 * figures saved at closing, so it reads right even when its sales aren't on this phone.
 */
export function shiftStockStatus(shift: Shift, sales: Sale[]): ShiftStockRow[] {
  const replay = stockReplay(shift, sales);
  const { items } = stockModel(shift.settings.stockItems, shift.menu);
  const names = new Map(items.map((item) => [item.id, item]));
  const closed = Boolean(shift.closedAt);
  const ids = [...new Set([...Object.keys(replay.left), ...Object.keys(closed ? shift.leftStock ?? {} : {})])];
  return ids.map((id) => {
    const counted = closed && shift.closingStock?.[id] !== undefined;
    const count = counted ? shift.closingStock![id] : closed && shift.leftStock?.[id] !== undefined ? shift.leftStock[id] : replay.left[id] ?? 0;
    const { remaining, reference, level } = stockLevel(count, replay.peak[id], !counted && replay.short.has(id));
    const item = names.get(id);
    return {
      id, name: item?.name ?? "Stock item", unit: item?.unit ?? "piece",
      reference, sold: round((closed ? shift.usedStock?.[id] : undefined) ?? replay.used[id] ?? 0),
      left: remaining, counted, level,
    };
  }).sort((a, b) => levelOrder[a.level] - levelOrder[b.level]);
}

/** Use known shift inventory only. A physical closing count wins over estimated stock. */
export function automaticClosingNeeds(shift: Shift, sales: Sale[], catalog?: StockItem[], menu?: Product[]): ClosingNeed[] {
  const replay = stockReplay(shift, sales);
  const items = new Map(closingNeedItems(shift, catalog, menu).map((item) => [item.id, item]));
  const saved = new Map(shift.closingNeeds?.map((item) => [item.stockId, item]));
  return Object.entries({ ...replay.left, ...shift.closingStock }).flatMap(([stockId, count]) => {
    const { remaining, reference, level } = stockLevel(count, replay.peak[stockId], shift.closingStock?.[stockId] === undefined && replay.short.has(stockId));
    const status = level === "ok" ? undefined : level;
    if (!status) return [];
    const item = (shift.closedAt && saved.get(stockId)) || items.get(stockId);
    return [{ stockId, name: item?.name ?? "Stock item", unit: item?.unit ?? "piece", group: item?.group ?? "Stock",
      amount: round(Math.max(0, reference - remaining)) || 1, source: "automatic" as const, status, remaining }];
  });
}

/** Keep optional manual additions and old saved requests while refreshing automatic stock alerts. */
export function closingNeedsForShift(shift: Shift, sales: Sale[], catalog?: StockItem[], menu?: Product[]): ClosingNeed[] {
  const automatic = automaticClosingNeeds(shift, sales, catalog, menu);
  const manual = (shift.closingNeeds ?? []).filter((item) => item.source !== "automatic");
  const byId = new Map(automatic.map((item) => [item.stockId, item]));
  const manualIds = new Set(manual.map((item) => item.stockId));
  return [...automatic.filter((item) => !manualIds.has(item.stockId)), ...manual.map((item) => {
    if (item.source !== "manual") return item;
    const { remaining: _remaining, ...saved } = item;
    const current = byId.get(item.stockId);
    return { ...saved, status: current?.status ?? "needed" as const, ...(current ? { remaining: current.remaining } : {}) };
  })];
}

export function closingNeedLabel(item: ClosingNeed) {
  if (item.status === "out") return "Out of stock";
  if (item.status === "low") return "Low stock";
  if (item.status === "needed") return "Needed";
  return unitText(item.amount, item.unit);
}
