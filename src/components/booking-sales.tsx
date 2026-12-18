"use client";

import { useEffect, useMemo, useState } from "react";
import type { Booking, BookingRecordKind, BookingRecords, RegisterState, Sale } from "@/lib/types";
import type { SalesFocus } from "./sales";
import { SalesSheet } from "./insights";
import type { ShiftRecordStatus } from "./shift-record-list";
import { ChevronRight } from "lucide-react";
import { buzz, errorText, formatMoney, Money } from "./ui";
import styles from "./operations.module.css";

export type LoadBookingRecords = (bookingId: string, kind: BookingRecordKind, amount: number) => Promise<BookingRecords>;

/**
 * The Sales sheet for one or more scheduled shifts, like the till's.
 * Receipts on this phone show right away; shifts whose receipts aren't all here are fetched.
 */
export function BookingSalesSheet({ state, bookings, title, summaryTitle, amount, currency, demo, load, onClose, onSales }: {
  state: RegisterState;
  bookings: Booking[];
  title?: string;
  /** What the sales are from, for the line under the number. */
  summaryTitle: string;
  amount: number;
  currency: string;
  demo?: boolean;
  load?: LoadBookingRecords;
  onClose: () => void;
  /** Opens the Sales page on these shifts. Left out when receipts came from history. */
  onSales?: (focus: SalesFocus) => void;
}) {
  const tillsOf = useMemo(() => {
    const tills = [...state.shifts, ...(state.shift ? [state.shift] : [])];
    return (bookingId: string) => tills.filter((till) => till.bookingId === bookingId).map((till) => till.id);
  }, [state.shifts, state.shift]);
  const pendingTills = useMemo(
    () => new Set(state.pending.filter((e) => e.type === "sale" || e.type === "reversal").map((e) => e.shiftId)),
    [state.pending],
  );
  const parts = useMemo(() => bookings.map((b) => {
    const tills = tillsOf(b.id);
    const cached = state.sales.filter((s) => tills.includes(s.shiftId) && !s.reversedAt);
    const cachedAmount = cached.reduce((sum, s) => sum + s.total, 0);
    const expected = b.sales ?? cachedAmount;
    const missing = !tills.some((id) => pendingTills.has(id)) && expected !== cachedAmount && expected > 0;
    return { booking: b, cached, expected, missing };
  }), [bookings, tillsOf, state.sales, pendingTills]);

  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Map<string, { attempt: number; sales?: Sale[]; error?: string }>>(new Map());
  const toFetch = load ? parts.filter((p) => p.missing) : [];
  const fetchKey = toFetch.map((p) => p.booking.id + ":" + p.expected).join(",");
  useEffect(() => {
    if (!load || !fetchKey) return;
    let current = true;
    for (const p of toFetch) {
      load(p.booking.id, "sales", p.expected).then(
        (records) => { if (current) setLoaded((m) => new Map(m).set(p.booking.id, { attempt, sales: records.sales })); },
        (failure) => { if (current) setLoaded((m) => new Map(m).set(p.booking.id, { attempt, error: errorText(failure) })); },
      );
    }
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchKey, attempt, load]);

  let status: ShiftRecordStatus | undefined;
  const sales: Sale[] = [];
  let fromHistory = false;
  for (const p of parts) {
    if (!p.missing) { sales.push(...p.cached); continue; }
    const result = loaded.get(p.booking.id);
    if (!load) {
      status ??= { kind: "unavailable", message: demo ? "Sample shifts only have a sales total." : "Some receipts aren't on this phone yet." };
      sales.push(...p.cached);
    } else if (!result || result.attempt !== attempt) {
      status = status?.kind === "unavailable" ? status : { kind: "loading" };
    } else if (result.error) {
      status = { kind: "unavailable", message: result.error, retry: () => setAttempt((n) => n + 1) };
    } else {
      fromHistory = true;
      sales.push(...result.sales!.filter((s) => !s.reversedAt));
    }
  }
  sales.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const count = status ? undefined : sales.length;

  return (
    <SalesSheet
      state={state}
      title={title ?? "Sales"}
      amount={amount}
      summary={count === undefined ? summaryTitle : `${count} ${count === 1 ? "sale" : "sales"} at ${summaryTitle}`}
      status={status}
      sales={status?.kind === "loading" ? [] : sales}
      currency={currency}
      onClose={onClose}
      onSales={onSales && !status && !fromHistory && sales.length
        ? () => onSales({ filter: { shift: bookings.map((b) => b.id) } })
        : undefined}
    />
  );
}

/** A big sales number that opens its Sales sheet, as on the shift sheet. */
export function SalesFigure({ value, currency, className = "tile-num", inline = false, onOpen }: {
  value: number;
  currency: string;
  className?: string;
  /** Chevron right after the number, for a hero where the row's end is taken. */
  inline?: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className={`row gap-6 ${styles.moneyAmount}`}
      style={inline ? { width: "auto", maxWidth: "100%" } : undefined}
      aria-label={`Sales ${formatMoney(value, currency)}`}
      aria-haspopup="dialog"
      onClick={() => { buzz.tap(); onOpen(); }}
    >
      <Money value={value} currency={currency} className={inline ? className : `${className} grow`} />
      <ChevronRight size={18} className="chev" aria-hidden />
    </button>
  );
}
