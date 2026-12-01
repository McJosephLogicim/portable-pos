"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { closingNeedItems } from "@/lib/closing-needs";
import { unitText } from "@/lib/stock";
import type { ClosingNeed, Product, Shift, StockItem } from "@/lib/types";
import { AddButton } from "./add-menu";
import { MultiSelectSheet } from "./multi-select";
import { StockQuantityInput } from "./stock-count";

export function ClosingNeeds({ shift, catalog, menu, value, onChange, disabled }: {
  shift: Shift;
  catalog?: StockItem[];
  menu?: Product[];
  value: Record<string, string>;
  onChange: (value: Record<string, string>) => void;
  disabled?: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const items = closingNeedItems(shift, catalog, menu);
  const byId = new Map(items.map((item) => [item.id, item]));
  const picked = Object.keys(value);
  const changeSelection = (ids: string[]) => onChange(Object.fromEntries(ids.map((id) => [id, value[id] ?? "1"])));
  return <section className="stack gap-10" aria-label="Needed for next shift">
    <div className="between section-head">
      <p className="group-title">Needed for next shift</p>
      <AddButton secondary disabled={disabled} blockedReason={!items.length && "Add stock, prep, or counted menu items first."} onClick={() => setPicking(true)} />
    </div>
    <p className="label">Add what to bring or prepare, and how much.</p>
    {picked.length > 0 && <div className="card card-list">
      {picked.map((id) => {
        const item = byId.get(id);
        const name = item?.name ?? "Unavailable item";
        return <div key={id} className="list-row">
          <span className="grow stack">
            <span title={name}>{name}</span>
            <span className="label">{item ? `${item.group} · ${item.unit}` : "Remove this item and choose another."}</span>
          </span>
          <StockQuantityInput className="input count" unit={item?.unit ?? "piece"} value={value[id]} placeholder="0" disabled={disabled}
            aria-label={`Needed ${name} in ${item?.unit ?? "pieces"}`} onChange={(amount) => onChange({ ...value, [id]: amount })} />
          <button type="button" className="round flat" aria-label={`Remove needed ${name}`} disabled={disabled}
            onClick={() => changeSelection(picked.filter((stockId) => stockId !== id))}><X size={17} aria-hidden="true" /></button>
        </div>;
      })}
    </div>}
    {picking && <MultiSelectSheet label="Items needed" searchNoun="items" disabled={disabled}
      items={items.map((item) => ({ id: item.id, name: item.name, detail: `${item.group} · ${item.unit}` }))}
      picked={picked} onChange={(ids) => { changeSelection(ids); setPicking(false); }} onClose={() => setPicking(false)} />}
  </section>;
}

export function SavedClosingNeeds({ needs }: { needs?: ClosingNeed[] }) {
  if (!needs?.length) return null;
  return <section className="stack gap-10" aria-label="Needed for next shift">
    <p className="group-title">Needed for next shift</p>
    <div className="card card-list">{needs.map((item) => <div key={item.stockId} className="list-row">
      <span className="grow stack"><span>{item.name}</span><span className="label">{item.group}</span></span>
      <span className="num">{unitText(item.amount, item.unit)}</span>
    </div>)}</div>
  </section>;
}
