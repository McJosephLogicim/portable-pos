"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { closingNeedItems, closingNeedLabel, LOW_STOCK_RATIO } from "@/lib/closing-needs";
import type { ClosingNeed, Product, Shift, StockItem } from "@/lib/types";
import { AddButton } from "./add-menu";
import { MultiSelectSheet } from "./multi-select";

export function ClosingNeeds({ shift, catalog, menu, needs, added, onChange, hasLevels, disabled }: {
  shift: Shift;
  catalog?: StockItem[];
  menu?: Product[];
  needs: ClosingNeed[];
  added: string[];
  onChange: (value: string[]) => void;
  hasLevels: boolean;
  disabled?: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const items = closingNeedItems(shift, catalog, menu);
  const automatic = new Set(needs.filter((item) => item.status === "low" || item.status === "out").map((item) => item.stockId));
  const picked = added.filter((id) => !automatic.has(id));
  const known = new Set(needs.map((item) => item.stockId));
  const unavailable: ClosingNeed[] = added.filter((id) => !known.has(id)).map((stockId) => ({ stockId, name: "Unavailable item", unit: "piece", group: "Stock", amount: 1, status: "needed" }));
  const shown = [...needs, ...unavailable];
  return <section className="stack gap-10" aria-label="Needed for next shift">
    <div className="between section-head">
      <p className="group-title">Needed for next shift</p>
      <AddButton secondary disabled={disabled} blockedReason={!items.length && "Add stock, prep, or counted menu items first."} onClick={() => setPicking(true)} />
    </div>
    <p className="label">Automatically includes items that are out or at {LOW_STOCK_RATIO * 100}% or less of their starting or restocked level. You can add other items.</p>
    {shown.length > 0 ? <div className="card card-list">
      {shown.map((item) => {
        return <div key={item.stockId} className="list-row">
          <span className="grow stack">
            <span title={item.name}>{item.name}</span>
            <span className="label">{item.group} · {closingNeedLabel(item)}</span>
          </span>
          {!automatic.has(item.stockId) && <button type="button" className="round flat" aria-label={`Remove needed ${item.name}`} disabled={disabled}
            onClick={() => onChange(added.filter((id) => id !== item.stockId))}><X size={17} aria-hidden="true" /></button>}
        </div>;
      })}
    </div> : <p className="label">{hasLevels ? "No low or out-of-stock items." : "Count stock first to find what’s low or out."}</p>}
    {picking && <MultiSelectSheet label="Items needed" searchNoun="items" disabled={disabled}
      items={items.filter((item) => !automatic.has(item.id)).map((item) => ({ id: item.id, name: item.name, detail: `${item.group} · ${item.unit}` }))}
      picked={picked} onChange={(ids) => { onChange([...added.filter((id) => automatic.has(id)), ...ids]); setPicking(false); }} onClose={() => setPicking(false)} />}
  </section>;
}

export function SavedClosingNeeds({ needs }: { needs?: ClosingNeed[] }) {
  if (!needs?.length) return null;
  return <section className="stack gap-10" aria-label="Needed for next shift">
    <p className="group-title">Needed for next shift</p>
    <div className="card card-list">{needs.map((item) => <div key={item.stockId} className="list-row">
      <span className="grow stack"><span>{item.name}</span><span className="label">{item.group}</span></span>
      <span className="label end">{closingNeedLabel(item)}</span>
    </div>)}</div>
  </section>;
}
