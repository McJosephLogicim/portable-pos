import type { Product, Shift, StockItem } from "./types";

/**
 * A shift keeps its own copy of each stock item's label. Give those labels the current name
 * of the stock item or "Count it" menu item with the same id, so a rename mid-shift keeps
 * one entry with its history instead of leaving the old name behind.
 */
export function withCurrentStockNames(items: StockItem[] | undefined, menu: Product[], catalog: StockItem[] = []) {
  if (!items?.length) return items;
  const names = new Map<string, string>([
    ...menu.map((item): [string, string] => [item.id, item.name]),
    ...catalog.map((item): [string, string] => [item.id, item.name]),
  ]);
  let changed = false;
  const next = items.map((item) => {
    const name = names.get(item.id);
    if (!name || name === item.name) return item;
    changed = true;
    return { ...item, name };
  });
  return changed ? next : items;
}

/** The shift with its stock labels renamed to match the menu and stock items now. */
export function withCurrentShiftStockNames<T extends Pick<Shift, "settings" | "closedAt">>(shift: T, menu: Product[], catalog?: StockItem[]): T {
  if (shift.closedAt) return shift;
  const stockItems = withCurrentStockNames(shift.settings.stockItems, menu, catalog);
  return stockItems === shift.settings.stockItems ? shift : { ...shift, settings: { ...shift.settings, stockItems } };
}
