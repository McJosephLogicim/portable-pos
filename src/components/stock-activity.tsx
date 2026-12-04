"use client";

import type { StockEntry } from "@/lib/domain";
import { stockEntryLabel, stockEntryValue } from "@/lib/stock-activity";
import type { Booking, Business, Shift } from "@/lib/types";
import { EmptyRow } from "./ui";

/** Everything that happened to one stock item this shift, oldest first. */
export function StockActivityList({ entries, unit, shift, business, bookings }: {
  entries: StockEntry[];
  unit: string;
  shift: Shift;
  business: Pick<Business, "name" | "timeZone">;
  bookings?: readonly Booking[];
}) {
  const time = new Intl.DateTimeFormat("en", { timeZone: business.timeZone, hour: "numeric", minute: "2-digit" });
  return (
    <div className="card card-list">
      {!entries.length && <EmptyRow object="supplyBox" title="Nothing yet" detail="Counts, additions and sales show here." />}
      {entries.map((entry, i) => {
        const { title, detail } = stockEntryLabel(entry, { shift, business, bookings, time });
        const value = stockEntryValue(entry, unit);
        return (
          <div className="list-row" key={i}>
            <span className="grow stack">
              <span className="ellipsis">{title}</span>
              {detail && <span className="label">{detail}</span>}
            </span>
            <span className={"num" + (entry.kind === "counted" && entry.change < 0 ? " danger" : "")}>{value}</span>
          </div>
        );
      })}
    </div>
  );
}

