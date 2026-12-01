import { validCount } from "./domain";
import { tillStockItems } from "./till-counts";
import { stockModel } from "./stock";
import type { ClosingNeed, ClosingNeedInput, Product, Shift, StockItem } from "./types";

export const MAX_CLOSING_NEEDS = 500;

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
  return input.map(({ stockId, amount }) => {
    const item = items.get(stockId);
    if (!item) throw Error("A needed item is no longer available. Remove it and choose another.");
    if (seen.has(stockId)) throw Error(`${item.name} is already on the needed list.`);
    if (!validCount(amount) || amount <= 0) throw Error(`Enter a quantity above 0 for ${item.name}.`);
    seen.add(stockId);
    return { stockId, amount, name: item.name, unit: item.unit, group: item.group };
  });
}
