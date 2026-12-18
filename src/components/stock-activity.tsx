"use client";

import type { StockEntry } from "@/lib/domain";
import { stockEntryLabel, stockEntryValue } from "@/lib/stock-activity";
import type { Booking, Business, Shift } from "@/lib/types";
import { ChevronRight } from "lucide-react";
import { buzz, EmptyRow } from "./ui";

/** Everything that happened to one stock item this shift, latest first. */
export function StockActivityList({ entries, unit, shift, business, bookings, onSales }: {
  entries: StockEntry[];
  unit: string;
  shift: Shift;
  business: Pick<Business, "name" | "timeZone">;
  bookings?: readonly Booking[];
  /** Open the receipts behind a Sale row. */
  onSales?: () => void;
}) {
  const time = new Intl.DateTimeFormat("en", { timeZone: business.timeZone, hour: "numeric", minute: "2-digit" });
  return (
    <div className="card card-list">
      {!entries.length && <EmptyRow object="supplyBox" title="Nothing yet" detail="Counts, additions and sales show here." />}
      {[...entries].reverse().map((entry, i) => {
        const { title, detail } = stockEntryLabel(entry, { shift, business, bookings, time });
        const value = stockEntryValue(entry, unit);
        const opens = entry.kind === "sold" && onSales;
        const Row = opens ? "button" : "div";
        return (
          <Row className="list-row" key={entries.length - i} type={opens ? "button" : undefined}
            onClick={opens ? () => { buzz.tap(); onSales(); } : undefined}>
            <span className="grow stack">
              <span className="ellipsis">{title}</span>
              {detail && <span className="label">{detail}</span>}
            </span>
            <span className={"num" + (entry.kind === "counted" && entry.change < 0 ? " danger" : "")}>{value}</span>
            {opens && <ChevronRight size={18} className="chev" aria-hidden="true" />}
          </Row>
        );
      })}
    </div>
  );
}

