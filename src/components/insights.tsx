"use client";

import { useMemo, useState, type ReactElement } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { itemPhotos } from "@/lib/item-photos";
import { PhotoRow, ReceiptItemPreviews } from "./item-preview";
import type { EditorProps } from "./settings";
import { TillItemSheet, tillItemKind } from "./till-item-sheet";
import { PaymentMethodIcon } from "./payment-method-icon";
import { paymentAmounts } from "@/lib/report";
import { paymentNames, salePayments, type MethodTotal } from "@/lib/domain";
import { bestSellers, salesByHour } from "@/lib/insights";
import type { Product, RegisterState } from "@/lib/types";
import { ReceiptSheet } from "./receipt";
import { ShiftRecordList, type ShiftRecordStatus } from "./shift-record-list";
import { buzz, EmptyRow, formatMoney, Money, progressStyle, Sheet } from "./ui";
import styles from "./operations.module.css";

const hourName = (h: number) => `${h % 12 || 12}${h < 12 ? "a" : "p"}`;

/** Sales by hour as bars, with the busiest hour in black. */
export function HourChart({
  hours,
  currency,
  title = "By hour",
  amountsHidden = false,
}: {
  hours: { hour: number; total: number }[];
  currency: string;
  title?: string;
  amountsHidden?: boolean;
}) {
  if (hours.length < 2) return null;
  const peak = Math.max(...hours.map((h) => h.total), 1);
  const busiest = hours.reduce((a, b) => (b.total > a.total ? b : a), hours[0]);
  return (
    <div className="card card-pad stack gap-12">
      <div className="between">
        <span className="label">{title}</span>
        <span className="label">
          Busiest {hourName(busiest.hour)} ·{" "}
          {amountsHidden ? (
            <>
              <span aria-hidden="true">****</span>
              <span className="sr-only">Amount hidden</span>
            </>
          ) : formatMoney(busiest.total, currency)}
        </span>
      </div>
      <div className={`hours ${styles.hourBars}`} role="img" aria-label={`Sales by hour, busiest at ${hourName(busiest.hour)}`}>
        {hours.map((h) => (
          <span key={h.hour} className="hour">
            <i
              className={h.hour === busiest.hour ? "peak" : ""}
              style={{ transform: `scaleY(${Math.max(0.04, h.total / peak)})` }}
            />
            <small>{h.hour % 3 === 0 || hours.length <= 8 ? hourName(h.hour) : ""}</small>
          </span>
        ))}
      </div>
    </div>
  );
}

/** What sold on some tills: the top items and the busy hours. Tapping opens those receipts. */
export function ShiftSales({
  state,
  shiftIds,
  menu,
  currency,
  title,
  onAllSales,
  onSales,
  editor,
}: {
  state: RegisterState;
  shiftIds: string[];
  menu: Product[];
  currency: string;
  /** The shift's name, for the item sheet. */
  title: string;
  onAllSales: () => void;
  /** For an owner: an item photo opens the menu item's own sheet. */
  editor?: EditorProps;
  /** Opens the Sales tab filtered to one item in this shift. */
  onSales?: (productId: string) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [itemSheet, setItemSheet] = useState<string | null>(null);
  const zone = state.business!.timeZone;
  const sellers = useMemo(() => bestSellers(state.sales, shiftIds), [state.sales, shiftIds]);
  const hours = useMemo(() => salesByHour(state.sales, shiftIds, zone), [state.sales, shiftIds, zone]);
  const count = state.sales.filter((s) => shiftIds.includes(s.shiftId) && !s.reversedAt).length;
  if (!sellers.length) return null;
  const top = sellers[0].quantity;
  const photos = itemPhotos(...state.shifts.filter((till) => shiftIds.includes(till.id)).map((till) => till.menu), menu);
  return (
    <div className="stack gap-10">
      <div className="between section-head">
        <p className="group-title">Best sellers</p>
        <button type="button" className="link small-link" aria-haspopup="dialog" onClick={onAllSales}>
          All {count} {count === 1 ? "sale" : "sales"} <ChevronRight size={14} aria-hidden />
        </button>
      </div>
      <div className="card card-list">
        {sellers.slice(0, 5).map((s, i) => (
          <PhotoRow
            key={s.productId}
            lead={<span className={"rank-num" + (i === 0 ? " first" : "")}>{i + 1}</span>}
            name={s.name}
            image={photos.get(s.productId)}
            className="seller"
            aria-haspopup="dialog"
            onPhoto={editor && tillItemKind(editor, s.productId, true) ? () => setItemSheet(s.productId) : undefined}
            onClick={() => {
              buzz.tap();
              setPicked(s.productId);
            }}
          >
            <span className="grow stack gap-4">
              <span className="between gap-8">
                <span className="ellipsis">{s.name}</span>
                <span className="num">{s.quantity} sold</span>
              </span>
              <span className="bar" aria-hidden="true">
                <i style={progressStyle((s.quantity / top) * 100)} />
              </span>
              <span className="label">{formatMoney(s.revenue, currency)}</span>
            </span>
          </PhotoRow>
        ))}
      </div>
      <HourChart hours={hours} currency={currency} />
      {picked && (
        <ItemSales
          state={state}
          shiftIds={shiftIds}
          productId={picked}
          title={title}
          currency={currency}
          onClose={() => setPicked(null)}
          onSales={onSales && (() => onSales(picked))}
        />
      )}
      {editor && itemSheet && (
        <TillItemSheet key={itemSheet} editor={editor} stockId={itemSheet} sold onClose={() => setItemSheet(null)} />
      )}
    </div>
  );
}

type Receipts = RegisterState["sales"];

/** A breakdown over whatever is open: one big number, a line saying what it is, and the receipts behind it. */
export function SalesSheet({
  state,
  title,
  amount,
  summary,
  status,
  sales,
  currency,
  onClose,
  onSales,
}: {
  state: RegisterState;
  title: string;
  amount: number | ReactElement;
  summary: string;
  status?: ShiftRecordStatus;
  sales: Receipts;
  currency: string;
  onClose: () => void;
  onSales?: () => void;
}) {
  const time = new Intl.DateTimeFormat("en", { timeZone: state.business!.timeZone, hour: "numeric", minute: "2-digit" });
  const shiftPhotos = useMemo(() => {
    const tills = new Map([...state.shifts, ...(state.shift ? [state.shift] : [])].map((till) => [till.id, till]));
    return new Map([...new Set(sales.map((sale) => sale.shiftId))].map((id) => [id, itemPhotos(tills.get(id)?.menu ?? [])]));
  }, [sales, state.shifts, state.shift]);
  const photos = useMemo(() => itemPhotos(state.menu), [state.menu]);
  const tills = useMemo(
    () => new Map([...state.shifts, ...(state.shift ? [state.shift] : [])].map((till) => [till.id, till])),
    [state.shifts, state.shift],
  );
  const [openId, setOpenId] = useState<string | null>(null);
  const open = sales.find((sale) => sale.id === openId);
  const openTill = open && tills.get(open.shiftId);
  return (
    <>
    <Sheet
      title={title}
      onClose={onClose}
      footer={
        onSales && (
          <button type="button" className="btn block" onClick={onSales}>
            See in Sales
          </button>
        )
      }
    >
      <div className="stack gap-4">
        {typeof amount === "number" ? <Money value={amount} currency={currency} className="big-num" /> : amount}
        <p className="muted">{summary}</p>
      </div>
      <ShiftRecordList
        label="Sales receipts"
        status={status}
        hasRecords={sales.length > 0}
        empty={<EmptyRow object="salesReceipt" title="No sales yet" detail="Sales recorded for this shift will show here." />}
      >
        {sales.map((sale) => {
          const Row = tills.has(sale.shiftId) ? "button" : "div";
          return (
          <Row key={sale.id} className="list-row sale-receipt-row"
            {...(Row === "button" ? { type: "button" as const, "aria-haspopup": "dialog" as const, onClick: () => { buzz.tap(); setOpenId(sale.id); } } : {})}>
            <ReceiptItemPreviews lines={sale.lines} photos={shiftPhotos.get(sale.shiftId)} fallbackPhotos={photos} />
            <span className="grow stack gap-4" style={{ minWidth: 0 }}>
              <span className="sale-item-names">
                {sale.lines.map((l) => (l.quantity > 1 ? l.quantity + "× " : "") + l.name).join(", ")}
              </span>
              <span className="label">
                {time.format(new Date(sale.createdAt))} · {paymentNames(sale)}
              </span>
            </span>
            <Money value={sale.total} currency={currency} />
            {Row === "button" && <ChevronRight size={18} className="chev" aria-hidden />}
          </Row>
          );
        })}
      </ShiftRecordList>
    </Sheet>
    {open && openTill && (
      <ReceiptSheet
        sale={open}
        shift={openTill}
        business={state.business!}
        photos={new Map([...photos, ...(shiftPhotos.get(open.shiftId) ?? [])])}
        pending={state.pending.some((event) => event.id === open.id)}
        canReverse={false}
        onReverse={async () => {}}
        onClose={() => setOpenId(null)}
      />
    )}
    </>
  );
}

export const shiftReceipts = (state: RegisterState, shiftIds: string[]) =>
  state.sales
    .filter((s) => shiftIds.includes(s.shiftId) && !s.reversedAt)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** One item, over the shift or till sheet: how it did and the receipts it was on. Closing returns to where you were. */
export function ItemSales({
  state,
  shiftIds,
  productId,
  title,
  currency,
  onClose,
  onSales,
}: {
  state: RegisterState;
  shiftIds: string[];
  productId: string;
  title: string;
  currency: string;
  onClose: () => void;
  onSales?: () => void;
}) {
  const seller = bestSellers(state.sales, shiftIds).find((s) => s.productId === productId);
  const sales = shiftReceipts(state, shiftIds).filter((s) => s.lines.some((l) => l.productId === productId));
  if (!seller) return null;
  return (
    <SalesSheet
      state={state}
      title={seller.name}
      amount={seller.revenue}
      summary={`${seller.quantity} sold at ${title}, in ${sales.length} ${sales.length === 1 ? "sale" : "sales"}`}
      sales={sales}
      currency={currency}
      onClose={onClose}
      onSales={onSales}
    />
  );
}

function PaymentEquation({ method, currency, header = false }: {
  method: MethodTotal;
  currency: string;
  header?: boolean;
}) {
  const { sale, deduction, total } = paymentAmounts(method, (value) => formatMoney(value, currency));
  return (
    <span className={`${styles.paymentAmounts} ${header ? styles.paymentHeader : ""}`}>
      <span><span className="sr-only">Sales </span>{sale}</span>
      <span className={styles.expenseAmount}>{deduction}<span className="sr-only"> expenses</span></span>
      <strong><span className={styles.equals}> = </span>{total}<span className="sr-only"> total</span></strong>
    </span>
  );
}

export function ByPayment({ state, methods, receipts, title, currency, status, hideEmpty, onSales }: {
  state: RegisterState;
  methods: MethodTotal[];
  receipts: Receipts;
  title: string;
  currency: string;
  status?: ShiftRecordStatus;
  /** Leave the section out until there is something to show. */
  hideEmpty?: boolean;
  onSales?: (payment: string) => void;
}) {
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const active = methods.filter((method) => method.count || method.expenses);
  if (hideEmpty && !status && !active.length) return null;
  const method = active.find((row) => row.id === picked);
  const sales = method ? receipts.filter((sale) => salePayments(sale).some((part) => part.id === method.id)) : [];
  return (
    <section className="stack gap-10" aria-label="By payment">
      <p className="group-title">By payment</p>
      <ShiftRecordList
        label="Payment methods"
        status={status}
        hasRecords={!status && active.length > 0}
        empty={<EmptyRow object="payment" title="No sales yet" detail="Each payment method adds up here as you sell." />}
      >
        {(all ? active : active.slice(0, 5)).map((m) => (
          <button type="button" key={m.id} className="list-row" aria-haspopup="dialog"
            onClick={() => { buzz.tap(); setPicked(m.id); }}>
            <span className="well"><PaymentMethodIcon method={m} size={18} /></span>
            <span className="grow stack">
              <span className="ellipsis">{m.name}</span>
              <span className="label">{m.count} {m.count === 1 ? "sale" : "sales"}</span>
            </span>
            <PaymentEquation method={m} currency={currency} />
            <ChevronRight size={18} className="chev" />
          </button>
        ))}
        {active.length > 5 && (
          <button type="button" className="list-row" onClick={() => setAll(!all)} aria-expanded={all}>
            <span className="grow">{all ? "Show less" : `Show ${active.length - 5} more`}</span>
            <ChevronDown size={18} className={`chev ${styles.disclosure}`} />
          </button>
        )}
      </ShiftRecordList>
      {method && !status && (
        <SalesSheet
          state={state}
          title={method.name}
          amount={<PaymentEquation method={method} currency={currency} header />}
          summary={`${sales.length} ${sales.length === 1 ? "sale" : "sales"} at ${title}`}
          sales={sales}
          currency={currency}
          onClose={() => setPicked(null)}
          onSales={sales.length && onSales ? () => onSales(method.id) : undefined}
        />
      )}
    </section>
  );
}

/** The till's items by how many sold: the top few, with the rest a tap away. Each opens its own breakdown. */
export function ItemsSold({
  state,
  shiftIds,
  menu,
  currency,
  title,
  onSales,
  editor,
}: {
  state: RegisterState;
  shiftIds: string[];
  menu: Product[];
  currency: string;
  title: string;
  onSales: (productId: string) => void;
  /** For an owner: an item photo opens the menu item's own sheet. */
  editor?: EditorProps;
}) {
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [itemSheet, setItemSheet] = useState<string | null>(null);
  const sellers = useMemo(() => bestSellers(state.sales, shiftIds), [state.sales, shiftIds]);
  const shown = all ? sellers : sellers.slice(0, 5);
  const photos = itemPhotos(menu, state.menu);
  return (
    <div className="stack gap-10">
      <p className="group-title">Items sold</p>
      <div className="card card-list">
        {!sellers.length && (
          <EmptyRow object="itemsSold" title="No sales yet" detail="Each item adds up here as you sell." />
        )}
        {shown.map((s) => (
          <PhotoRow
            key={s.productId}
            name={s.name}
            image={photos.get(s.productId)}
            aria-haspopup="dialog"
            onPhoto={editor && tillItemKind(editor, s.productId, true) ? () => setItemSheet(s.productId) : undefined}
            onClick={() => {
              buzz.tap();
              setPicked(s.productId);
            }}
          >
            <span className="grow stack">
              <span className="ellipsis">{s.name}</span>
              <span className="label">{s.quantity} sold</span>
            </span>
            <Money value={s.revenue} currency={currency} />
            <ChevronRight size={18} className="chev" />
          </PhotoRow>
        ))}
        {sellers.length > 5 && (
          <button type="button" className="list-row" onClick={() => setAll(!all)} aria-expanded={all}>
            <span className="grow">{all ? "Show less" : `Show ${sellers.length - 5} more`}</span>
            <ChevronDown size={18} className={`chev ${styles.disclosure}`} />
          </button>
        )}
      </div>
      {picked && (
        <ItemSales
          state={state}
          shiftIds={shiftIds}
          productId={picked}
          title={title}
          currency={currency}
          onClose={() => setPicked(null)}
          onSales={() => {
            setPicked(null);
            onSales(picked);
          }}
        />
      )}
      {editor && itemSheet && (
        <TillItemSheet key={itemSheet} editor={editor} stockId={itemSheet} sold onClose={() => setItemSheet(null)} />
      )}
    </div>
  );
}
