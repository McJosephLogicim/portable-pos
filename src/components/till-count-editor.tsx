"use client";

import { useState } from "react";
import { parseMoney, stockActivity, validCount } from "@/lib/domain";
import { round, unitText } from "@/lib/stock";
import { tillStockItems, type TillCount } from "@/lib/till-counts";
import type { RegisterState, Shift } from "@/lib/types";
import { blocked } from "@/lib/reject";
import { CashCounter, type CashValue } from "./cash-count";
import { useRecordSave } from "./records";
import { countOf, StockQuantityInput } from "./stock-count";
import { StockActivityList } from "./stock-activity";
import { productsUsingStock } from "@/lib/stock-activity";
import { expenseTeammates } from "./expenses";
import { initialMoneySource, MoneySourcePicker, selectedMoneySource } from "./money-source";
import { formatMoney, MoneyField, Sheet } from "./ui";

export function TillCountEditor({ kind, stockId, shift, state, currency, onSave, onClose, onSales }: {
  kind: TillCount["kind"];
  stockId?: string;
  shift: Shift;
  state: RegisterState;
  currency: string;
  onSave: (change: TillCount, requestId: string) => Promise<void>;
  onClose: () => void;
  /** Open Sales filtered to these menu items on this till. */
  onSales?: (productIds: string[]) => void;
}) {
  // Keep the values seen at entry so a refresh cannot silently overwrite a newer count.
  const [initial] = useState(() => ({
    shift,
    requestId: crypto.randomUUID(),
    items: tillStockItems(shift, state.business?.settings.stockItems),
    ...(() => { const activity = stockActivity(shift, state.sales); return { left: activity.left, entries: activity.entries }; })(),
    newId: crypto.randomUUID(),
  }));
  const [itemId, setItemId] = useState(stockId ?? initial.items[0]?.id ?? initial.newId);
  const item = initial.items.find((entry) => entry.id === itemId);
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("piece");
  const [mode, setMode] = useState<"add" | "remove" | "set">(kind === "float" || stockId ? "set" : "add");
  const [quantity, setQuantity] = useState(() => stockId ? String(round(Math.max(0, initial.left[stockId]))) : "");
  const [cash, setCash] = useState<CashValue>({});
  const sources = { payments: state.business?.settings.payments ?? shift.settings.payments, teammates: expenseTeammates(state) };
  const [selection, setSelection] = useState(() => initialMoneySource(sources));
  const deduction = selectedMoneySource(selection, sources);
  const { busy, error, run } = useRecordSave(onClose);
  const isCash = kind === "float";
  const previous = isCash ? initial.shift.openingCash : initial.left[itemId] ?? null;
  let entered = countOf(quantity);
  if (isCash && mode === "add") {
    try { entered = quantity.trim() ? parseMoney(quantity, currency) : undefined; } catch { entered = undefined; }
  } else if (isCash) entered = cash.amount;
  const amount = entered === undefined ? undefined : mode === "add" ? round((previous ?? 0) + entered)
    : mode === "remove" ? round((previous ?? 0) - entered) : entered;
  const display = (n: number) => isCash ? formatMoney(n, currency) : unitText(round(n), item?.unit ?? unit);
  const reason = !isCash && !item && (!name.trim() || !unit.trim()) ? "Enter an item name and unit."
    : amount === undefined ? "Enter an amount."
    : mode === "add" && !entered ? "Enter an amount to add."
    : mode === "remove" && !entered ? "Enter an amount to remove."
    : mode === "remove" && amount < 0 ? `Only ${display(previous ?? 0)} on hand.`
    : !isCash && !validCount(amount) ? "Enter a stock count from 0 to 1,000,000."
    : isCash && amount > 2147483647 ? "Amount is too large." : false;
  const sourceReason = isCash && mode === "add" && !deduction
    ? selection.source === "pocket" ? "Choose a teammate." : "Choose a payment method." : false;

  function select(nextId: string, nextMode: typeof mode) {
    setItemId(nextId);
    setMode(nextMode);
    const left = initial.left[nextId];
    setQuantity(!isCash && nextMode === "set" && left !== undefined ? String(round(Math.max(0, left))) : "");
  }

  return (
    <Sheet title={isCash ? "Cash float" : stockId && item ? item.name : "Adjust stock"} onClose={onClose} busy={busy}
      footer={<button className="btn block" disabled={busy} {...blocked(reason || sourceReason)} onClick={() => void run(async () => {
        if (amount === undefined || reason || sourceReason) return false;
        await onSave(isCash
          ? { kind: "float", previous: initial.shift.openingCash, previousCount: initial.shift.openingCount, amount, count: mode === "set" ? cash.count : undefined,
            ...(mode === "add" && deduction ? { addition: { source: selection.source, deduction } } : {}),
          }
          : { kind: "stock", stockId: itemId, previous, amount, addition: mode !== "set", ...(!item ? { newItem: { name: name.trim(), unit: unit.trim() } } : {}) }, initial.requestId);
        return true;
      })}>{busy ? "Saving…" : "Save changes"}</button>}
    >
      {!isCash && !(stockId && item) && (
        <label className="field">Stock item
          <select className="input" value={itemId} onChange={(e) => select(e.target.value, mode)}>
            {initial.items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            <option value={initial.newId}>New item for this till</option>
          </select>
        </label>
      )}
      {!isCash && !item && <>
        <label className="field">Item name<input className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field">Counted in<input className="input" maxLength={16} value={unit} onChange={(e) => setUnit(e.target.value)} /></label>
      </>}
      {previous !== null && <p className="between"><span className="label">{isCash ? "Current float" : "On hand"}</span><strong>{display(previous)}</strong></p>}
      <div className="segmented" role="group" aria-label="Adjustment">
        <button type="button" aria-pressed={mode === "add"} onClick={() => mode !== "add" && select(itemId, "add")}>Add</button>
        {!isCash && previous !== null && (
          <button type="button" aria-pressed={mode === "remove"} onClick={() => mode !== "remove" && select(itemId, "remove")}>Remove</button>
        )}
        <button type="button" aria-pressed={mode === "set"} onClick={() => mode !== "set" && select(itemId, "set")}>Set total</button>
      </div>
      {isCash ? mode === "set"
        ? <CashCounter currency={currency} label="Cash float" initialAmount={initial.shift.openingCash} initial={initial.shift.openingCount} onChange={setCash} />
        : <MoneyField label="Cash to add" value={quantity} onChange={setQuantity} currency={currency} />
        : <label className="field">{mode === "set" ? "New count" : mode === "remove" ? "Quantity to remove" : "Quantity to add"}
            <StockQuantityInput className="input" unit={item?.unit ?? unit} value={quantity} placeholder="0" onFocus={(e) => e.target.select()} onChange={setQuantity} />
          </label>}
      {mode !== "set" && entered !== undefined && entered > 0 && amount !== undefined && amount >= 0 &&
        <p className="between"><span className="label">{isCash ? "New float" : "New count"}</span><strong>{display(amount)}</strong></p>}
      {isCash && mode === "add" && <MoneySourcePicker sources={sources} selection={selection} onChange={setSelection} disabled={busy} />}
      {error && <p className="alert" role="alert">{error}</p>}
      {!isCash && item && initial.entries[itemId] && state.business && (
        <div className="stack gap-10">
          <p className="group-title">This shift</p>
          <StockActivityList entries={initial.entries[itemId]} unit={item.unit} shift={initial.shift}
            business={state.business} bookings={state.bookings}
            onSales={onSales && (() => {
              const ids = productsUsingStock(initial.shift, state.sales, itemId);
              if (ids.length) onSales(ids);
            })} />
        </div>
      )}
    </Sheet>
  );
}
