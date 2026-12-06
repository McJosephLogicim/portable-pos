"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { LOW_STOCK_RATIO, shiftStockStatus, type StockLevel } from "@/lib/closing-needs";
import { itemPhotos } from "@/lib/item-photos";
import { unitText } from "@/lib/stock";
import type { Product, Sale, Shift } from "@/lib/types";
import { ItemPreview } from "./item-preview";
import { Explain } from "./ui";
import styles from "./operations.module.css";

const SHOWN = 5;
const levelText: Record<StockLevel, string> = { out: "Ran out", low: "Low", ok: "In stock" };

/** Where each stock item stands on a shift, out and low first. Read-only: counts change on the Till. */
export function ShiftStockStatus({ shift, sales, menu }: { shift: Shift; sales: Sale[]; menu: Product[] }) {
  const [all, setAll] = useState(false);
  const rows = shiftStockStatus(shift, sales);
  if (!rows.length) return null;
  const photos = itemPhotos(shift.menu, menu);
  const out = rows.filter((row) => row.level === "out").length;
  const low = rows.filter((row) => row.level === "low").length;
  const summary = [out && `${out} out`, low && `${low} low`].filter(Boolean).join(" · ");
  const closed = Boolean(shift.closedAt);
  return (
    <section className="stack gap-10" aria-label="Stock">
      <div className="between section-head">
        <p className="group-title title-help">
          Stock
          <Explain title="Stock">
            <p>{closed
              ? "What was left when the till closed. Items counted at closing show the count; the rest show what the sales left."
              : "What's left right now, worked out from the starting amounts and every sale so far."}</p>
            <p>An item is low at {LOW_STOCK_RATIO * 100}% or less of the most it had this shift, counting restocks. Sales still go through when an item runs out.</p>
          </Explain>
        </p>
        {summary && <span className="label">{summary}</span>}
      </div>
      <div className="card card-list">
        {(all ? rows : rows.slice(0, SHOWN)).map((row) => (
          <div className="list-row" key={row.id}>
            <ItemPreview name={row.name} image={photos.get(row.id)} />
            <span className="grow stack">
              <span className="ellipsis">{row.name}</span>
              <span className="label ellipsis">
                {row.sold ? `${unitText(row.sold, row.unit)} sold` : "None sold"}{row.counted ? " · counted" : ""}
              </span>
            </span>
            <span className="end stack">
              <span className="num">{unitText(row.left, row.unit)} left</span>
              <span className={`label row gap-6 ${styles.stockState}`}>
                {row.level !== "ok" && <span className={`dot ${row.level === "out" ? "danger" : "warn"}`} aria-hidden="true" />}
                {levelText[row.level]}
              </span>
            </span>
          </div>
        ))}
        {rows.length > SHOWN && (
          <button type="button" className="list-row" onClick={() => setAll(!all)} aria-expanded={all}>
            <span className="grow">{all ? "Show less" : `Show ${rows.length - SHOWN} more`}</span>
            <ChevronDown size={18} className={`chev ${styles.disclosure}`} />
          </button>
        )}
      </div>
    </section>
  );
}
