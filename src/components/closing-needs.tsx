"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { closingNeedItems, closingNeedLabel, LOW_STOCK_RATIO, newNeedId } from "@/lib/closing-needs";
import type { ClosingNeed, ClosingNeedInput, Product, Shift, StockItem } from "@/lib/types";
import { AddButton } from "./add-menu";
import { SuggestInput } from "./combobox";
import { MultiSelectSheet } from "./multi-select";
import { unitSuggestions } from "./stock-settings";
import { Explain, Sheet } from "./ui";

/** Equipment typed in at closing: it goes on the needed list without touching the stock list. */
function NewEquipmentSheet({ name: typed, catalog, onAdd, onClose }: {
  name: string;
  catalog?: StockItem[];
  onAdd: (need: ClosingNeedInput) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(typed);
  const [unit, setUnit] = useState("piece");
  const ready = name.trim().length > 0;
  return (
    <Sheet
      title="New equipment"
      onClose={onClose}
      help={<p>It&apos;s added to the needed list for the next shift. To count it every shift, add it to Stock in Settings.</p>}
      footer={<button type="button" className="btn block" disabled={!ready}
        onClick={() => onAdd({ stockId: newNeedId(name), name: name.trim(), unit: unit.trim() || "piece" })}>Add to needed list</button>}
    >
      <div className="card card-pad stack gap-14">
        <label className="field">
          <span>Name</span>
          <input className="input" maxLength={60} placeholder="e.g. Ice tongs" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="field">
          <span>Counted in</span>
          <SuggestInput label="Counted in" maxLength={16} placeholder="e.g. piece, set" value={unit} newText="New unit"
            suggestions={unitSuggestions(catalog)} onChange={setUnit} />
        </div>
      </div>
    </Sheet>
  );
}

export function ClosingNeeds({ shift, catalog, menu, needs, added: addedNeeds, onChange: change, hasLevels, disabled }: {
  shift: Shift;
  catalog?: StockItem[];
  menu?: Product[];
  needs: ClosingNeed[];
  added: ClosingNeedInput[];
  onChange: (value: ClosingNeedInput[]) => void;
  hasLevels: boolean;
  disabled?: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  const items = closingNeedItems(shift, catalog, menu);
  const typedIn = addedNeeds.filter((need) => need.name);
  const added = addedNeeds.filter((need) => !need.name).map((need) => need.stockId);
  const onChange = (ids: string[]) => change([...ids.map((stockId) => ({ stockId })), ...typedIn]);
  const automatic = new Set(needs.filter((item) => item.status === "low" || item.status === "out").map((item) => item.stockId));
  const picked = added.filter((id) => !automatic.has(id));
  const known = new Set(needs.map((item) => item.stockId));
  const unavailable: ClosingNeed[] = added.filter((id) => !known.has(id)).map((stockId) => ({ stockId, name: "Unavailable item", unit: "piece", group: "Stock", amount: 1, status: "needed" }));
  const shown = [...needs, ...unavailable];
  return <section className="stack gap-10" aria-label="Needed for next shift">
    <div className="between section-head">
      <p className="group-title title-help">Needed for next shift
        <Explain title="Needed for next shift">
          <p>Items that are out, or at {LOW_STOCK_RATIO * 100}% or less of their starting or restocked level, are added automatically.</p>
          <p>Tap Add to pick other items. Type a name that isn&apos;t on the list to add new equipment.</p>
        </Explain>
      </p>
      <AddButton secondary disabled={disabled} onClick={() => setPicking(true)} />
    </div>
    {shown.length > 0 ? <div className="card card-list">
      {shown.map((item) => {
        return <div key={item.stockId} className="list-row">
          <span className="grow stack">
            <span title={item.name}>{item.name}</span>
            <span className="label">{item.group} · {closingNeedLabel(item)}</span>
          </span>
          {!automatic.has(item.stockId) && <button type="button" className="round flat" aria-label={`Remove needed ${item.name}`} disabled={disabled}
            onClick={() => change(addedNeeds.filter((need) => need.stockId !== item.stockId))}><X size={17} aria-hidden="true" /></button>}
        </div>;
      })}
    </div> : <p className="label">{hasLevels ? "No low or out-of-stock items." : "Count stock first to find what’s low or out."}</p>}
    {picking && <MultiSelectSheet label="Items needed" searchNoun="items" disabled={disabled}
      items={items.filter((item) => !automatic.has(item.id)).map((item) => ({ id: item.id, name: item.name, detail: `${item.group} · ${item.unit}` }))}
      picked={picked} onChange={(ids) => { onChange([...added.filter((id) => automatic.has(id)), ...ids]); setPicking(false); }} onClose={() => setPicking(false)}
      create={{ detail: "New equipment", onCreate: (name, ids) => {
        onChange([...added.filter((id) => automatic.has(id)), ...ids]);
        setPicking(false);
        setCreating(name);
      } }} />}
    {creating !== null && <NewEquipmentSheet name={creating} catalog={catalog} onClose={() => setCreating(null)}
      onAdd={(need) => {
        change([...added.map((stockId) => ({ stockId })), ...typedIn.filter((item) => item.stockId !== need.stockId), need]);
        setCreating(null);
      }} />}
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
