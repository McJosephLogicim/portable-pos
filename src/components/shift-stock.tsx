"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { LOW_STOCK_RATIO, shiftStockStatus, type ShiftStockRow, type StockLevel } from "@/lib/closing-needs";
import { stockActivity } from "@/lib/domain";
import { itemPhotos } from "@/lib/item-photos";
import { blocked } from "@/lib/reject";
import { shiftKey } from "@/lib/sales-filter";
import { unitText } from "@/lib/stock";
import { productsUsingStock } from "@/lib/stock-activity";
import type { Shift } from "@/lib/types";
import { PhotoRow } from "./item-preview";
import { shiftCurrency } from "./receipt";
import type { ScheduleProps } from "./schedule";
import { StockActivityList } from "./stock-activity";
import { TillCountEditor } from "./till-count-editor";
import { TillItemSheet, tillItemKind } from "./till-item-sheet";
import { buzz, Explain, Sheet } from "./ui";
import styles from "./operations.module.css";

const SHOWN = 5;
const levelText: Record<StockLevel, string> = { out: "Ran out", low: "Low", ok: "In stock" };

/**
 * Where each stock item stands on a shift, out and low first. A row opens the item's activity;
 * someone on the shift, on the phone running its till, also gets Add, Remove and Set total.
 * For an owner, the photo opens the item's own sheet, as Recipes does.
 */
export function ShiftStockStatus({ shift, props, assigned }: { shift: Shift; props: ScheduleProps; assigned: boolean }) {
  const { state, editor } = props;
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [itemSheet, setItemSheet] = useState<string | null>(null);
  const rows = shiftStockStatus(shift, state.sales);
  if (!rows.length) return null;
  const photos = itemPhotos(shift.menu, state.menu);
  const here = state.shift && !state.shift.closedAt && state.shift.id === shift.id ? state.shift : null;
  const closing = here && state.closingShiftId === here.id ? "This till is closing." : false;
  const row = rows.find((r) => r.id === picked);
  const opens = row && (here && assigned ? "count" : "activity");
  const onSales = (productIds: string[]) => props.onSales({ filter: { shift: [shiftKey(shift)], item: productIds } });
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
          <PhotoRow key={row.id} name={row.name} image={photos.get(row.id)} aria-haspopup="dialog" {...blocked(assigned && closing)}
            onPhoto={editor && tillItemKind(editor, row.id) ? () => setItemSheet(row.id) : undefined}
            onClick={() => { buzz.tap(); setPicked(row.id); }}>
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
            <ChevronRight size={16} className="chev" aria-hidden />
          </PhotoRow>
        ))}
        {rows.length > SHOWN && (
          <button type="button" className="list-row" onClick={() => setAll(!all)} aria-expanded={all}>
            <span className="grow">{all ? "Show less" : `Show ${rows.length - SHOWN} more`}</span>
            <ChevronDown size={18} className={`chev ${styles.disclosure}`} />
          </button>
        )}
      </div>
      {row && opens === "count" && here && (
        <TillCountEditor
          key={row.id} kind="stock" stockId={row.id} shift={here} state={state} currency={shiftCurrency(here, state.business!)}
          onClose={() => setPicked(null)}
          onSales={onSales}
          onSave={async (change, requestId) => {
            await props.onAction({ action: "adjustTill", shiftId: here.id, change, requestId });
            props.onSaved("Stock updated");
          }}
        />
      )}
      {row && opens === "activity" && (
        <StockActivitySheet row={row} shift={shift} props={props} onSales={onSales} onClose={() => setPicked(null)} />
      )}
      {editor && itemSheet && (
        <TillItemSheet key={itemSheet} editor={editor} stockId={itemSheet} onClose={() => setItemSheet(null)} />
      )}
    </section>
  );
}

/** One item's figures and activity on a shift, for anyone who can't change it here. */
function StockActivitySheet({ row, shift, props, onSales, onClose }: {
  row: ShiftStockRow;
  shift: Shift;
  props: ScheduleProps;
  onSales: (productIds: string[]) => void;
  onClose: () => void;
}) {
  const { state } = props;
  const entries = stockActivity(shift, state.sales).entries[row.id] ?? [];
  const ids = productsUsingStock(shift, state.sales, row.id);
  return (
    <Sheet title={row.name} onClose={onClose}>
      <div className="stack gap-4">
        <span className="big-num">{unitText(row.left, row.unit)}</span>
        <p className={`muted row gap-6`}>
          {row.level !== "ok" && <span className={`dot ${row.level === "out" ? "danger" : "warn"}`} aria-hidden="true" />}
          {levelText[row.level]} · {row.sold ? `${unitText(row.sold, row.unit)} sold` : "None sold"}
        </p>
      </div>
      {state.business && (
        <div className="stack gap-10">
          <p className="group-title">This shift</p>
          <StockActivityList entries={entries} unit={row.unit} shift={shift} business={state.business} bookings={state.bookings}
            onSales={ids.length ? () => onSales(ids) : undefined} />
        </div>
      )}
    </Sheet>
  );
}
