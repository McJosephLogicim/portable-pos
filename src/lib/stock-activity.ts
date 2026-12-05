import type { StockEntry, StockSummary } from "./domain";
import { shiftName } from "./shift-name";
import { round, unitText } from "./stock";
import type { Booking, Business, Sale, Shift } from "./types";

const num = (n: number) => round(n).toLocaleString("en", { maximumFractionDigits: 3 });
const signed = (n: number) => (n < 0 ? "−" : "+") + num(Math.abs(n));

/** Where the carried-over counts came from, like "Night market • Dec 3 • Shift 1". */
export function carriedFromName(shift: Shift, { business, bookings }: { business: Pick<Business, "name" | "timeZone">; bookings?: readonly Booking[] }) {
  const from = shift.stockOrigin?.from;
  if (!from) return "the last shift";
  const booking = from.bookingId ? bookings?.find((b) => b.id === from.bookingId) : undefined;
  return booking ? shiftName(booking, { business, bookings }) : `shift ${from.number}`;
}

export function stockEntryLabel(entry: StockEntry, { shift, business, bookings, time }: {
  shift: Shift;
  business: Pick<Business, "name" | "timeZone">;
  bookings?: readonly Booking[];
  time: Intl.DateTimeFormat;
}): { title: string; detail?: string } {
  const at = time.format(new Date(entry.at));
  const by = "by" in entry && entry.by ? ` · ${entry.by}` : "";
  switch (entry.kind) {
    case "start":
      return {
        title: "Started",
        detail: entry.origin === "carried" ? `Carried over from ${carriedFromName(shift, { business, bookings })}`
          : entry.origin === "counted" ? "Counted at opening"
          : entry.origin === "saved" ? "Saved starting amount"
          : entry.origin === "midShift" ? `Tracked from ${at}${by}`
          : "Opening amount",
      };
    case "added":
      return { title: "Added", detail: at + by };
    case "removed":
      return { title: "Removed", detail: at + by };
    case "set":
      return { title: "Set total", detail: at + by };
    case "sold": {
      const until = time.format(new Date(entry.until));
      return {
        title: "Sold",
        detail: `${entry.sales} ${entry.sales === 1 ? "sale" : "sales"} · ${until === at ? at : `${at} – ${until}`}${entry.ranOut ? " · ran out" : ""}`,
      };
    }
    case "counted":
      return {
        title: "Closing count",
        detail: entry.change < 0 ? `${num(-entry.change)} missing` : entry.change > 0 ? `${num(entry.change)} more than expected` : "Matches what the sales left",
      };
  }
}

export function stockEntryValue(entry: StockEntry, unit: string) {
  switch (entry.kind) {
    case "start":
    case "counted":
      return unitText(entry.amount, unit);
    case "added":
      return signed(entry.amount);
    case "removed":
    case "sold":
      return signed(-entry.amount);
    case "set":
      return entry.change ? `${unitText(entry.amount, unit)} (${signed(entry.change)})` : unitText(entry.amount, unit);
  }
}

/** "Started 20 · +10 added · −3 removed · 12 sold", leaving out what didn't happen. */
export function stockSummaryText(s: StockSummary, unit: string) {
  return [
    `Started ${unitText(s.start, unit)}`,
    s.added ? `${signed(s.added)} added` : "",
    s.removed ? `${signed(-s.removed)} removed` : "",
    s.adjusted ? `${signed(s.adjusted)} set by hand` : "",
    `${num(s.sold)} sold`,
  ].filter(Boolean).join(" · ");
}

/** Hand-made changes, one line each, like "2:30 PM · +10 added · Ana". */
export function stockChangeLines(entries: StockEntry[], unit: string, time: Intl.DateTimeFormat) {
  return entries.flatMap((entry) => {
    if (entry.kind !== "added" && entry.kind !== "removed" && entry.kind !== "set" && !(entry.kind === "start" && entry.origin === "midShift")) return [];
    const what = entry.kind === "added" ? `${signed(entry.amount)} added`
      : entry.kind === "removed" ? `${signed(-entry.amount)} removed`
      : entry.kind === "set" ? `set to ${unitText(entry.amount, unit)}${entry.change ? ` (${signed(entry.change)})` : ""}`
      : `started at ${unitText(entry.amount, unit)}`;
    return [[time.format(new Date(entry.at)), what, entry.by].filter(Boolean).join(" · ")];
  });
}

/** Menu items whose sales on this till took from a stock item, so a Sale row can open those receipts. */
export function productsUsingStock(shift: Shift, sales: Sale[], stockId: string) {
  const recipe = new Map(shift.menu.map((item) => [item.id, item.uses?.length ? item.uses.map((use) => use.stockId) : item.stock ? [item.id] : []]));
  const ids = new Set<string>();
  for (const sale of sales) {
    if (sale.shiftId !== shift.id || sale.reversedAt) continue;
    for (const line of sale.lines) {
      const uses = line.stockUses ? line.stockUses.map((use) => use.stockId) : recipe.get(line.productId) ?? [];
      if (line.productId === stockId || uses.includes(stockId)) ids.add(line.productId);
    }
  }
  return [...ids];
}
