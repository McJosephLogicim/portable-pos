"use client";

import { useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, CloudOff, Eye, EyeOff, ReceiptText, RefreshCw, Search, X } from "lucide-react";
import { blocked } from "@/lib/reject";
import type { Booking, RegisterState, Shift } from "@/lib/types";
import { itemPhotos } from "@/lib/item-photos";
import { discountNames, paymentNames } from "@/lib/domain";
import { ReceiptItemPreviews } from "./item-preview";
import { HourChart } from "./insights";
import { bestSellers, salesByHour } from "@/lib/insights";
import { shiftName } from "@/lib/shift-name";
import {
  activeCount,
  filterKeys,
  filterNames,
  filterOptions,
  matchesFilter,
  saleFacets,
  shiftFacet,
  shiftKey,
  type Facet,
  type FilterKey,
  type FilterOption,
  type SalesFilter,
} from "@/lib/sales-filter";
import { ReceiptSheet, receiptNumber, shiftCurrency } from "./receipt";
import { FilterBar, FilterChoices } from "./filter-controls";
import { EmptyState, Money, Sheet } from "./ui";
import styles from "./operations.module.css";

/** Opens Sales already filtered, like from "See in Sales" on a shift. */
export interface SalesFocus {
  filter: SalesFilter;
}

function HiddenSalesValue({ label, className }: { label: string; className?: string }) {
  return (
    <>
      <span className={className} aria-hidden="true">****</span>
      <span className="sr-only">{label}</span>
    </>
  );
}

function SalesAmount({ hidden, value, currency, className = "" }: {
  hidden: boolean;
  value: number;
  currency: string;
  className?: string;
}) {
  if (!hidden) return <Money value={value} currency={currency} className={className} />;
  return <HiddenSalesValue label="Amount hidden" className={`num ${className}`} />;
}

export function SalesScreen({
  state,
  online,
  onReverse,
  onRefresh,
  onSell,
  focus,
  onBack,
  backLabel,
}: {
  state: RegisterState;
  online: boolean;
  onReverse: (saleId: string, reason: string, pin: string) => Promise<void>;
  /** Pulls in sales from this and other phones now, instead of waiting for the next sync. */
  onRefresh: () => Promise<void>;
  onSell: () => void;
  focus: SalesFocus | null;
  onBack?: () => void;
  backLabel: string;
}) {
  const business = state.business!;
  const shift = state.shift && !state.shift.closedAt ? state.shift : null;
  const [openId, setOpenId] = useState<string | null>(null);
  // Starts on the running shift, like the till does; one tap on its chip shows everything.
  const [filter, setFilter] = useState<SalesFilter>(() => focus?.filter ?? (shift ? { shift: [shiftKey(shift)] } : {}));
  const [filtering, setFiltering] = useState(false);
  const [searching, setSearching] = useState(false);
  const [figuresHidden, setFiguresHidden] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const searchButton = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const shifts = useMemo(
    () => new Map<string, Shift>([...state.shifts, ...(state.shift ? [state.shift] : [])].map((s) => [s.id, s])),
    [state.shifts, state.shift],
  );
  const shiftPhotos = useMemo(
    () => new Map(Array.from(shifts, ([id, till]) => [id, itemPhotos(till.menu)])),
    [shifts],
  );
  const photos = useMemo(
    () => itemPhotos(state.menu, ...Array.from(shifts.values(), (till) => till.menu)),
    [state.menu, shifts],
  );
  const bookings = useMemo(() => new Map<string, Booking>((state.bookings ?? []).map((b) => [b.id, b])), [state.bookings]);
  const shiftFacets = useMemo(() => {
    const facets = new Map<string, Facet>();
    for (const till of shifts.values()) {
      const booking = till.bookingId ? bookings.get(till.bookingId) : undefined;
      const facet = shiftFacet(till, shiftName(booking ?? till, { business, bookings: state.bookings }), booking);
      facets.set(facet.value, facet);
    }
    return facets;
  }, [shifts, bookings, business, state.bookings]);
  const all = useMemo(
    () =>
      state.sales
        .filter((s) => shifts.has(s.shiftId))
        .map((sale) => ({ sale, facets: saleFacets(sale, shifts, bookings, shiftFacets) })),
    [state.sales, shifts, bookings, shiftFacets],
  );
  const options = useMemo(() => filterOptions(all, filter, shiftFacets), [all, filter, shiftFacets]);
  const pending = new Set(state.pending.map((e) => e.id));
  const mine = Boolean(shift);
  const deferred = !online || state.pending.length > 0;
  const approvalReady = !deferred || Boolean(state.offlineReversalKey) || state.business?.id === "demo";
  const canReverse = mine && !state.closingShiftId && approvalReady;
  const reversals = new Set(state.pending.filter((e) => e.type === "reversal").map((e) => e.targetId));
  const q = query.trim().toLowerCase();
  const sales = all
    .filter((x) => matchesFilter(x.facets, filter))
    .map((x) => x.sale)
    .filter((s) => {
      if (!q) return true;
      const sh = shifts.get(s.shiftId)!;
      return (
        receiptNumber(sh.number, s.sequence) +
        " " +
        paymentNames(s) +
        " " +
        s.lines.map((l) => l.name).join(" ")
      )
        .toLowerCase()
        .includes(q);
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const live = sales.filter((s) => !s.reversedAt);
  const sum = live.reduce((t, s) => t + s.total, 0);
  const tills = [...new Set(live.map((x) => x.shiftId))];
  const hours = !searching && live.length >= 3 ? salesByHour(live, tills, business.timeZone) : [];
  const multiDay = new Set(sales.map((s) => s.shiftId)).size > 1;
  const currency = shiftCurrency(shift ?? undefined, business);
  const time = new Intl.DateTimeFormat("en", {
    timeZone: business.timeZone,
    hour: "numeric",
    minute: "2-digit",
  });
  const day = new Intl.DateTimeFormat("en", {
    timeZone: business.timeZone,
    month: "short",
    day: "numeric",
  });
  const picked = filter.item ?? [];
  const items = picked.length ? bestSellers(live, tills).filter((x) => picked.includes(x.productId)) : [];
  const itemQty = items.reduce((t, x) => t + x.quantity, 0);
  const itemRevenue = items.reduce((t, x) => t + x.revenue, 0);
  const active = activeCount(filter);
  const onlyThisShift = active === 1 && Boolean(shift) && filter.shift?.[0] === shiftKey(shift!);
  const open = state.sales.find((s) => s.id === openId);
  const openShift = open && shifts.get(open.shiftId);
  const saleCount = figuresHidden
    ? <><HiddenSalesValue label="an undisclosed number of" /> sales.</>
    : `${live.length} ${live.length === 1 ? "sale" : "sales"}.`;
  return (
    <div className="page">
      <div className="page-top">
        {onBack && <button type="button" className="round" aria-label={backLabel} onClick={onBack}>
          <ArrowLeft size={19} aria-hidden />
        </button>}
        <h1 className="headline grow">
          {picked.length && live.length ? (
            <>
              {figuresHidden ? <HiddenSalesValue label="Undisclosed quantity" /> : itemQty} sold{" "}
              <span className="g">
                for <SalesAmount hidden={figuresHidden} value={itemRevenue} currency={currency} />, in {saleCount}
              </span>
            </>
          ) : sales.length ? (
            <>
              <SalesAmount hidden={figuresHidden} value={sum} currency={currency} />{" "}
              <span className="g">from {saleCount}</span>
            </>
          ) : active && !onlyThisShift ? (
            <>
              No sales <span className="g">match these filters.</span>
            </>
          ) : (
            <>
              Sales <span className="g">show up here.</span>
            </>
          )}
        </h1>
        <button
          type="button"
          className="round"
          aria-label="Refresh sales"
          title="Refresh sales"
          aria-busy={refreshing}
          {...blocked(!online && "You're offline. Sales refresh when you reconnect.")}
          onClick={() => {
            if (refreshing) return;
            setRefreshing(true);
            // Keep the spin long enough to read as a refresh, even when the sync is instant.
            const settle = new Promise((done) => setTimeout(done, 600));
            void Promise.all([onRefresh().catch(() => {}), settle]).finally(() => setRefreshing(false));
          }}
        >
          <RefreshCw size={19} aria-hidden="true" className={refreshing ? "spinning" : undefined} />
        </button>
        {state.sales.length > 0 && (
          <button
            type="button"
            className="round"
            aria-label="Hide sales figures"
            aria-pressed={figuresHidden}
            title={figuresHidden ? "Show sales figures" : "Hide sales figures"}
            onClick={() => setFiguresHidden((hidden) => !hidden)}
          >
            {figuresHidden ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
          </button>
        )}
        {state.sales.length > 0 && (
          <button
            className="round"
            ref={searchButton}
            aria-label={searching ? "Close receipt search" : "Search receipts"}
            aria-expanded={searching}
            onClick={() => {
              setSearching(!searching);
              setQuery("");
            }}
          >
            {searching ? <X size={19} /> : <Search size={19} />}
          </button>
        )}
      </div>
      {searching && (
        <input
          className="input"
          type="search"
          autoFocus
          placeholder="Receipt number, item or payment"
          aria-label="Search receipts"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            setSearching(false);
            setQuery("");
            searchButton.current?.focus({ preventScroll: true });
          }}
        />
      )}
      {all.length > 0 && (
        <FilterBar
          label="Filter by shift, item, payment…"
          groups={filterKeys.map((key) => ({
            key,
            name: filterNames[key],
            options: key === "item" ? options[key].map((option) => ({ ...option, image: photos.get(option.value) })) : options[key],
            showThumbnails: key === "item",
          }))}
          filter={filter}
          onChange={setFilter}
          onOpen={() => setFiltering(true)}
        />
      )}
      {hours.length >= 2 && (
        <details className={`card ${styles.details} ${styles.analytics}`}>
          <summary>Sales by hour</summary>
          <HourChart hours={hours} currency={currency} title={active ? "Filtered sales" : "All shifts"} amountsHidden={figuresHidden} />
        </details>
      )}
      {sales.length ? (
        <div className="card card-list sales-receipts">
          {sales.map((sale) => {
            const sh = shifts.get(sale.shiftId)!;
            const items = sale.lines
              .map((l) => (l.quantity > 1 ? l.quantity + "× " : "") + l.name)
              .join(", ");
            const when = new Date(sale.createdAt);
            return (
              <button
                key={sale.id}
                type="button"
                className="list-row sale-receipt-row"
                onClick={() => setOpenId(sale.id)}
                aria-haspopup="dialog"
              >
                <span className="sr-only">Receipt {receiptNumber(sh.number, sale.sequence)}</span>
                <ReceiptItemPreviews lines={sale.lines} photos={shiftPhotos.get(sale.shiftId)} fallbackPhotos={photos} />
                <span className="sale-receipt-details stack gap-4">
                  <span className="sale-item-names">
                    {items}
                  </span>
                  <span className="label ellipsis sale-meta">
                    {sale.reversedAt ? (
                      <span className="danger">{reversals.has(sale.id) ? "Reversal pending" : "Reversed"} · </span>
                    ) : pending.has(sale.id) ? (
                      <CloudOff size={13} strokeWidth={2} className="sync-mark" aria-label="Not synced" role="img" />
                    ) : null}
                    {multiDay ? day.format(when) + ", " : ""}
                    {time.format(when)} · {paymentNames(sale)}
                    {discountNames(sale) ? " · " + discountNames(sale) : ""}
                  </span>
                </span>
                <span className="sale-receipt-amount">
                  <SalesAmount
                    hidden={figuresHidden}
                    value={sale.total}
                    currency={shiftCurrency(sh, business)}
                    className={sale.reversedAt ? "struck" : ""}
                  />
                </span>
                <ChevronRight size={18} className="chev" />
              </button>
            );
          })}
        </div>
      ) : q || (active > 0 && !onlyThisShift) ? (
        <EmptyState
          icon={<ReceiptText size={22} />}
          title="No receipts match"
          text={q ? "Try a receipt number like #3-012, an item, or GCash." : "Remove a filter above, or clear them all."}
        >
          {!q && <button className="btn ghost compact" onClick={() => setFilter({})}>Clear</button>}
        </EmptyState>
      ) : (
        <EmptyState pose="sale" motion="wave" object="salesReceipt" title="No sales yet" text="Every sale you ring up lands here with its receipt.">
          {mine && <button className="btn compact" onClick={onSell}>Start selling</button>}
        </EmptyState>
      )}
      {filtering && (
        <FilterSheet
          all={all}
          photos={photos}
          shiftFacets={shiftFacets}
          filter={filter}
          zone={business.timeZone}
          onApply={(next) => {
            setFilter(next);
            setFiltering(false);
          }}
          onClose={() => setFiltering(false)}
        />
      )}
      {open && openShift && (
        <ReceiptSheet
          sale={open}
          shift={openShift}
          business={business}
          photos={new Map([...photos, ...(shiftPhotos.get(open.shiftId) ?? [])])}
          pending={pending.has(open.id)}
          pendingReversal={reversals.has(open.id)} deferredApproval={deferred}
          pastReasons={Array.from(
            new Set(
              state.sales
                .filter((s) => s.reversedAt && s.reason)
                .sort((a, b) => (b.reversedAt ?? "").localeCompare(a.reversedAt ?? ""))
                .map((s) => s.reason!.trim()),
            ),
          ).slice(0, 3)}
          canReverse={canReverse && open.shiftId === shift?.id}
          reverseBlocked={
            open.shiftId !== shift?.id
              ? undefined
              : !mine
                ? "Reverse it on the phone running this shift."
                : state.closingShiftId ? "This till is closing."
                : !approvalReady ? "Open this till online once to prepare offline reversals." : undefined
          }
          onReverse={(reason, pin) => onReverse(open.id, reason, pin)}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}

/** Pick any mix of shifts, events, organizers, places, items and payments. Counts update as you pick. */
function FilterSheet({
  all,
  photos,
  shiftFacets,
  filter,
  zone,
  onApply,
  onClose,
}: {
  all: Parameters<typeof filterOptions>[0];
  photos: ReadonlyMap<string, string>;
  shiftFacets: ReadonlyMap<string, Facet>;
  filter: SalesFilter;
  zone: string;
  onApply: (filter: SalesFilter) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<SalesFilter>(filter);
  const options = useMemo(() => filterOptions(all, draft, shiftFacets), [all, draft, shiftFacets]);
  const count = all.filter((x) => matchesFilter(x.facets, draft)).length;
  const date = new Intl.DateTimeFormat("en", { timeZone: zone, month: "short", day: "numeric" });
  const label = (key: FilterKey, o: FilterOption) =>
    (key === "shift" && o.at ? date.format(new Date(o.at)) + " · " : "") + o.label;
  return (
    <Sheet
      title="Filter sales"
      onClose={onClose}
      help="Pick as many as you like. Sales must match every group you use."
      action={
        activeCount(draft) > 0 ? (
          <button className="btn ghost small" onClick={() => setDraft({})}>
            Clear
          </button>
        ) : undefined
      }
      footer={
        <button className="btn block" onClick={() => onApply(draft)}>
          {count ? `Show ${count} ${count === 1 ? "sale" : "sales"}` : "No sales match"}
        </button>
      }
    >
      {filterKeys.map((key) => {
        const list = options[key];
        if (!list.length) return null;
        return (
          <FilterChoices
            key={key}
            name={filterNames[key]}
            options={list.map((option) => ({
              ...option,
              label: label(key, option),
              image: key === "item" ? photos.get(option.value) : undefined,
            }))}
            picked={draft[key] ?? []}
            onChange={(picked) => setDraft({ ...draft, [key]: picked })}
            showThumbnails={key === "item"}
          />
        );
      })}
    </Sheet>
  );
}
