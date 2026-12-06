"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Ban, CalendarDays, Camera, Check, ChevronDown, ChevronRight, CloudOff, Minus, Plus, Search, ShoppingBag, Trash2, Volume2, VolumeX, X } from "lucide-react";
import type {
  CartLine,
  Product,
  ReceiptLine,
  RegisterState,
  Sale,
  Shift,
  Tender,
} from "@/lib/types";
import { canMake, shiftStock } from "@/lib/stock";
import { shiftName } from "@/lib/shift-name";
import {
  makeSale,
  parseMoney,
  priceLines,
  priceOrder,
  paymentNames,
  proofsNeeded,
  saleDiscounts,
  salePayments,
  saveMenuItem,
  type SplitInput,
  stockLeft,
  totalLines,
} from "@/lib/domain";
import { menuCategoryNames, type MenuCategoryChange } from "@/lib/menu-categories";
import { itemPhotos } from "@/lib/item-photos";
import { ItemPreview, ReceiptItemPreviews } from "./item-preview";
import { PaymentMethodIcon } from "./payment-method-icon";
import { ItemSheet } from "./menu-settings";
import { MultiSelect } from "./multi-select";
import { blobToDataUrl, compressEvidencePhoto } from "@/lib/photo";
import { currencyDigits, isSimpleMode } from "@/lib/settings";
import { ReceiptSheet, receiptNumber } from "./receipt";
import { SalesSheet } from "./insights";
import { Popo } from "./popo";
import { ConfirmSaleSlider, saleSlideSound } from "./confirm-sale-slider";
import { collapseOnExit, fadeOnExit } from "@/lib/exit";
import {
  buzz,
  CategoryTabs,
  ConfirmSheet,
  DoneCheck,
  EmptyState,
  GlossyObject,
  errorText,
  usePin,
  formatMoney,
  haptic,
  Money,
  MoneyField,
  Notice,
  Sheet,
  Explain,
} from "./ui";
import { blocked as blockedBy } from "@/lib/reject";
import styles from "./sell.module.css";

/* Bills in major units. Quick cash buttons round the total up to the next bill. */
const bills: Record<string, number[]> = {
  PHP: [20, 50, 100, 200, 500, 1000],
  USD: [1, 5, 10, 20, 50, 100],
  EUR: [5, 10, 20, 50, 100],
  GBP: [5, 10, 20, 50],
  SGD: [2, 5, 10, 50, 100],
  MYR: [1, 5, 10, 20, 50, 100],
  IDR: [2000, 5000, 10000, 20000, 50000, 100000],
  THB: [20, 50, 100, 500, 1000],
  VND: [10000, 20000, 50000, 100000, 200000, 500000],
  JPY: [1000, 5000, 10000],
  AUD: [5, 10, 20, 50, 100],
  CAD: [5, 10, 20, 50, 100],
};

export function quickCash(total: number, currency: string) {
  const unit = 10 ** currencyDigits(currency);
  const list = (bills[currency] ?? [1, 5, 10, 20, 50, 100]).map(
    (b) => b * unit,
  );
  const options = new Set<number>();
  for (const bill of list) {
    const up = Math.ceil(total / bill) * bill;
    if (up > total) options.add(up);
  }
  return [...options].sort((a, b) => a - b).slice(0, 3);
}

function Stepper({
  value,
  name,
  onChange,
  disabled,
  removable,
}: {
  value: number;
  name: string;
  onChange: (n: number) => void;
  disabled?: boolean;
  removable?: boolean;
}) {
  return (
    <div className={`stepper ${styles.stepper}`} role="group" aria-label={name + " quantity"}>
      <button
        type="button"
        aria-label={value === 1 && removable ? "Remove " + name : "One less " + name}
        disabled={disabled || (value <= 1 && !removable)}
        onClick={() => onChange(value - 1)}
      >
        {value === 1 && removable ? <Trash2 size={15} /> : <Minus size={16} />}
      </button>
      <span aria-live="polite">{value}</span>
      <button
        type="button"
        aria-label={"One more " + name}
        disabled={disabled}
        {...blockedBy(value >= 999 && "The maximum quantity is 999.")}
        onClick={() => onChange(value + 1)}
      >
        <Plus size={16} />
      </button>
    </div>
  );
}

function OrderLines({
  lines,
  photos,
  currency,
  busy,
  onQuantity,
}: {
  lines: ReceiptLine[];
  photos: ReadonlyMap<string, string>;
  currency: string;
  busy: boolean;
  onQuantity: (index: number, value: number) => void;
}) {
  return (
    <div className="card card-list" ref={collapseOnExit}>
      {lines.map((line, index) => (
        <div
          className="order-line"
          ref={collapseOnExit}
          key={line.productId + ":" + line.optionIds.join(",")}
        >
          <ItemPreview name={line.name} image={photos.get(line.productId)} />
          <div className="grow stack order-item-text">
            <span className="strong">{line.name}</span>
            <span className="label">
              {line.options.length ? line.options.join(", ") + " · " : ""}
              {formatMoney(line.unitPrice * line.quantity, currency)}
            </span>
          </div>
          <Stepper
            value={line.quantity}
            name={line.name}
            disabled={busy}
            removable
            onChange={(v) => onQuantity(index, v)}
          />
        </div>
      ))}
    </div>
  );
}

function ItemOptions({
  product,
  currency,
  soldOut,
  busy,
  onAdd,
  onClose,
}: {
  product: Product;
  currency: string;
  soldOut: string[];
  busy: boolean;
  onAdd: (options: string[], quantity: number) => Promise<boolean>;
  onClose: () => void;
}) {
  // Required choices start on their first available option: one tap adds the usual order.
  const [selected, setSelected] = useState<string[]>(() =>
    product.groups.flatMap((g) => {
      if (!g.required) return [];
      const first = g.options.find((o) => !soldOut.includes(o.id));
      return first ? [first.id] : [];
    }),
  );
  const [quantity, setQuantity] = useState(1);
  const [error, setError] = useState("");
  const optionGroupId = useId();
  const unit =
    product.price +
    product.groups
      .flatMap((g) => g.options)
      .reduce((s, o) => s + (selected.includes(o.id) ? o.price : 0), 0);
  const missing = product.groups.find(
    (group) => group.required && !group.options.some((option) => selected.includes(option.id)),
  );
  return (
    <Sheet
      title={product.name}
      onClose={onClose}
      busy={busy}
      footer={
        <div className="row gap-12">
          <Stepper
            value={quantity}
            name={product.name}
            onChange={setQuantity}
            disabled={busy}
          />
          <button
            className="btn grow"
            disabled={busy}
            {...blockedBy(missing && "Choose an option for " + missing.name + ".")}
            onClick={async () => {
              if (await onAdd(selected, quantity)) onClose();
              else setError("Couldn't add that. Try again.");
            }}
          >
            Add <Money value={unit * quantity} currency={currency} />
          </button>
        </div>
      }
    >
      <div className="row gap-10">
        <ItemPreview name={product.name} image={product.image} size={48} />
        <Money value={product.price} currency={currency} />
      </div>
      {product.groups.map((group) => (
        <fieldset
          key={group.id}
          className="stack gap-8"
          style={{ border: 0, padding: 0, margin: 0 }}
        >
          <legend className="between" style={{ width: "100%", marginBottom: 8 }}>
            <span className="strong">{group.name}</span>
            <span className="label">
              {group.required ? "Pick one" : "Optional"}
            </span>
          </legend>
          {group.required ? (
            <div className="card card-list">
              {group.options.map((option) => {
                const out = soldOut.includes(option.id);
                return (
                  <label key={option.id} className={`list-row ${styles.option}`} {...blockedBy(out && `${option.name} is sold out.`)}>
                    <input
                      className="sr-only"
                      type="radio"
                      name={`${optionGroupId}-${group.id}`}
                      checked={selected.includes(option.id)}
                      disabled={out || busy}
                      onChange={() => setSelected((prev) => [
                        ...prev.filter((id) => !group.options.some((o) => o.id === id)),
                        option.id,
                      ])}
                    />
                    <span className={styles.optionMark} aria-hidden="true">
                      <Check size={15} />
                    </span>
                    <span className={"grow" + (out ? " g" : "")}>{option.name}</span>
                    <span className="label end">
                      {out ? "Sold out" : option.price ? "+" + formatMoney(option.price, currency) : ""}
                    </span>
                  </label>
                );
              })}
            </div>
          ) : (
            <MultiSelect
              label={group.name}
              searchNoun="add-ons"
              items={group.options.map((option) => {
                const out = soldOut.includes(option.id);
                return {
                  id: option.id,
                  name: option.name,
                  blockedReason: out && `${option.name} is sold out.`,
                  note: out ? "Sold out" : option.price ? "+" + formatMoney(option.price, currency) : undefined,
                };
              })}
              picked={selected.filter((id) => group.options.some((option) => option.id === id))}
              onChange={(picked) => setSelected((prev) => [
                ...prev.filter((id) => !group.options.some((option) => option.id === id)),
                ...picked,
              ])}
              disabled={busy}
            />
          )}
        </fieldset>
      ))}
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
    </Sheet>
  );
}

function OptionAvailability({
  product,
  soldOut,
  busy,
  onToggle,
  onClose,
}: {
  product: Product;
  soldOut: string[];
  busy: boolean;
  onToggle: (id: string, out: boolean) => Promise<boolean>;
  onClose: () => void;
}) {
  const row = (id: string, name: string, strong = false) => {
    const out = soldOut.includes(id);
    return (
      <div className="list-row" key={id}>
        {id === product.id && <ItemPreview name={product.name} image={product.image} />}
        <span className={"grow" + (strong ? " strong" : "")}>{name}</span>
        <span className={"label" + (out ? " danger" : "")}>
          {out ? "Sold out" : "Available"}
        </span>
        <span className="switch-hit">
          <button
            type="button"
            role="switch"
            className="switch"
            aria-checked={!out}
            aria-label={name + " available"}
            disabled={busy}
            onClick={() => void onToggle(id, !out)}
          />
        </span>
      </div>
    );
  };
  return (
    <Sheet
      title={product.name}
      onClose={onClose}
      busy={busy}
      footer={
        <button className="btn block" onClick={onClose}>
          Done
        </button>
      }
    >
      <div className="card card-list">{row(product.id, "Whole item", true)}</div>
      {product.groups.map((g) => (
        <div className="stack gap-8" key={g.id}>
          <p className="group-title" style={{ marginBottom: 0 }}>
            {g.name}
          </p>
          <div className="card card-list">
            {g.options.map((o) => row(o.id, o.name))}
          </div>
        </div>
      ))}
    </Sheet>
  );
}

type Done = { sale: Sale; shiftNumber: number };

/** A photo taken at checkout. It stays on the phone until the sale syncs. */
function ProofShot({
  label,
  hint,
  required,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  required: boolean;
  value?: string;
  onChange: (url: string | undefined) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className={"proof" + (value ? " has" : required ? " needed" : "")}>
      <button
        type="button"
        className="proof-slot"
        aria-label={(value ? "Retake " : "Take ") + label}
        aria-busy={busy}
        disabled={busy}
        onClick={() => {
          buzz.tap();
          input.current?.click();
        }}
      >
        {value ? <img src={value} alt="" /> : <Camera size={20} strokeWidth={1.7} />}
      </button>
      <span className="grow stack">
        <span className="strong-ish">
          {label}
          {required && !value ? <span className="proof-tag">Needed</span> : null}
        </span>
        <span className="label" role="status">
          {error || (busy ? "Preparing photo…" : value ? "Photo ready. Tap to retake." : hint)}
        </span>
      </span>
      {value && (
        <button type="button" className="round flat" aria-label={"Remove " + label} disabled={busy} onClick={() => onChange(undefined)}>
          <X size={16} />
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setBusy(true);
          setError("");
          try {
            onChange(await blobToDataUrl(await compressEvidencePhoto(file)));
            buzz.success();
          } catch (err) {
            setError(errorText(err));
            buzz.error();
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}

function Checkout({
  state,
  lines,
  busy,
  blocked,
  preview = false,
  onQuantity,
  onClear,
  onPay,
  onClose,
  onReceipt,
  practice = false,
}: {
  state: RegisterState;
  lines: ReceiptLine[];
  busy: boolean;
  blocked: boolean;
  preview?: boolean;
  practice?: boolean;
  onQuantity: (index: number, value: number) => Promise<void>;
  onClear: () => void;
  onPay: (tender: Tender, received: number, discountIds?: string[], proofs?: string[], parts?: SplitInput[]) => Promise<Sale | null>;
  onClose: () => void;
  onReceipt: (sale: Sale) => void;
}) {
  const shift = state.shift!;
  const photos = useMemo(() => itemPhotos(shift.menu, state.menu), [shift.menu, state.menu]);
  const currency = shift.settings.currency;
  const methods = shift.settings.payments.filter((p) => p.on);
  const discounts = shift.settings.discounts.filter((d) => d.on);
  const [method, setMethod] = useState(methods[0]?.id ?? "");
  /** Picked discounts, in the shift's discount order. They stack. */
  const [discountIds, setDiscountIds] = useState<string[]>([]);
  const [cash, setCash] = useState("");
  /** Earlier parts of a split payment, each with its payment photo if one was taken. */
  const [parts, setParts] = useState<(SplitInput & { photo?: string })[]>([]);
  const [partAmount, setPartAmount] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<Done | null>(null);
  const [saved, setSaved] = useState<Done | null>(null);
  const [slideSound, setSlideSound] = useState(() => {
    try {
      return localStorage.getItem("pop-pos-sale-sound") !== "off";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setDone(saved), 320);
    return () => window.clearTimeout(timer);
  }, [saved]);
  /** Cash received, once a payment is picked. The sale is saved only after confirmation. */
  const [review, setReview] = useState<number | null>(null);
  const chosen = methods.find((m) => m.id === method);
  const stage = done ? "done" : review !== null && chosen ? "review" : "charge";
  const previousStage = useRef(stage);
  const stageTarget = useRef<HTMLDivElement>(null);
  const discountDetails = useRef<HTMLDetailsElement>(null);
  const discountChoices = useRef<HTMLDivElement>(null);
  const chargePosition = useRef({ top: 0, discountOpen: false, discountLeft: 0 });
  useLayoutEffect(() => {
    if (previousStage.current === stage) return;
    previousStage.current = stage;
    const target = stageTarget.current;
    if (stage === "charge") {
      const { top, discountOpen, discountLeft } = chargePosition.current;
      if (discountDetails.current) discountDetails.current.open = discountOpen;
      if (discountChoices.current) discountChoices.current.scrollLeft = discountLeft;
      target?.closest(".sheet-body")?.scrollTo({ top, behavior: "instant" });
    } else {
      target?.closest(".sheet-body")?.scrollTo({ top: 0, behavior: "instant" });
    }
    target?.focus({ preventScroll: true });
  }, [stage]);
  const reviewedLines = saved?.sale.lines ?? lines;
  const order = saved?.sale ?? (lines.length ? priceOrder(shift, lines, discountIds) : null);
  const total = order?.total ?? 0;
  const taken = order ? saleDiscounts(order) : [];
  const takenNames = taken.map((d) => d.name).join(" + ");
  const [payPhoto, setPayPhoto] = useState<string>();
  /** ID photos by discount id. */
  const [idPhotos, setIdPhotos] = useState<Record<string, string>>({});
  const picked = discounts.filter((d) => discountIds.includes(d.id));
  const needsId = picked.filter((d) => d.proof);
  const nonCash = Boolean(chosen && chosen.kind !== "cash");
  const split = parts.length > 0;
  const paidSoFar = parts.reduce((sum, part) => sum + part.amount, 0);
  /** What the chosen method still has to cover. */
  const due = total - paidSoFar;
  const overpaid = split && due <= 0;
  const proofs = [...parts.map((p) => p.photo), nonCash ? payPhoto : undefined, ...needsId.map((d) => idPhotos[d.id])].filter(
    (p): p is string => Boolean(p),
  );
  const missing = chosen ? proofsNeeded(shift, chosen.id, discountIds, parts) > proofs.length : false;
  const missingId = needsId.find((d) => !idPhotos[d.id]);
  const missingText = missingId
    ? `Take a photo of the ${missingId.name} ID first.`
    : `Take a photo of the ${chosen?.name ?? ""} payment first.`;
  const canPay = !busy && !blocked && lines.length > 0 && !missing;
  // Why Charge can't go ahead, said when the button is tapped anyway.
  const payRefusal = blocked
    ? "Remove the sold-out item to charge."
    : overpaid
      ? "The parts cover more than the total. Remove a part."
      : missing ? missingText : !lines.length && "The order is empty.";
  const methodName = (id: Tender) => shift.settings.payments.find((p) => p.id === id)?.name ?? id;

  let typed: number | undefined;
  if (cash.trim()) {
    try {
      typed = parseMoney(cash, currency);
    } catch {
      /* still typing */
    }
  }

  let partTyped: number | undefined;
  if (partAmount.trim()) {
    try {
      partTyped = parseMoney(partAmount, currency);
    } catch {
      /* still typing */
    }
  }
  const partRefusal = blocked
    ? "Remove the sold-out item to charge."
    : !chosen ? "Pick a payment method."
    : !partTyped ? `Enter how much was paid in ${chosen.name}.`
    : partTyped >= due ? `That covers the rest. Take it as ${chosen.name} below.`
    : parts.length >= 7 ? "Split the payment into 8 parts at most."
    : chosen.proof && !payPhoto ? `Take a photo of the ${chosen.name} payment first.`
    : false;

  function addPart() {
    if (!chosen || !partTyped || partRefusal) return;
    const photo = nonCash ? payPhoto : undefined;
    setParts((previous) => [...previous, { tender: chosen.id, amount: partTyped, ...(photo && { photo }) }]);
    setPartAmount("");
    setCash("");
    setPayPhoto(undefined);
    setError("");
    buzz.tap();
    // The rest is usually paid another way, so move on to a method that hasn't paid yet.
    const used = new Set([...parts.map((p) => p.tender), chosen.id]);
    const next = methods.find((m) => !used.has(m.id));
    if (next) setMethod(next.id);
  }

  function removePart(index: number) {
    setParts((previous) => previous.filter((_, i) => i !== index));
    setError("");
  }

  function ask(received: number) {
    if (!chosen || !canPay) return;
    chargePosition.current = {
      top: stageTarget.current?.closest(".sheet-body")?.scrollTop ?? 0,
      discountOpen: discountDetails.current?.open ?? false,
      discountLeft: discountChoices.current?.scrollLeft ?? 0,
    };
    setError("");
    buzz.tap();
    setReview(received);
  }

  function backToCharge() {
    setReview(null);
    setError("");
  }

  async function pay(received: number) {
    if (!chosen || !canPay || overpaid || saved || received < due) return;
    setError("");
    try {
      const sale = await onPay(chosen.id, received, discountIds, proofs, split ? parts.map(({ tender, amount }) => ({ tender, amount })) : undefined);
      if (sale) {
        buzz.success();
        if (slideSound) saleSlideSound("saved");
        const result = { sale, shiftNumber: shift.number };
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) setDone(result);
        else setSaved(result);
      }
    } catch (e) {
      setError(errorText(e));
    }
  }

  if (done) {
    const { sale } = done;
    const cash = sale.payment.kind === "cash";
    const showChange = cash && sale.change > 0;
    const number = receiptNumber(done.shiftNumber, sale.sequence);
    const itemCount = sale.lines.reduce((n, l) => n + l.quantity, 0);
    const cashPart = salePayments(sale).at(-1)!.amount;
    const resultLabel = showChange
      ? "Change to give"
      : sale.splits ? "Paid with " + paymentNames(sale)
      : cash ? "Exact cash, no change" : "Paid with " + sale.payment.name;
    return (
      <Sheet
        title={preview ? "Test sale complete" : "Sale complete"}
        onClose={onClose}
        footer={
          <>
            <button className="btn block" onClick={onClose}>
              {practice ? "Continue" : "New sale"}
            </button>
            <button type="button" className="btn ghost block compact" onClick={() => onReceipt(sale)}>
              <GlossyObject className="action-object" object="salesReceipt" />
              View receipt
            </button>
          </>
        }
      >
        <div key="done" className="confirm-sale">
          <div
            className={`hero sale-hero ${styles.stageFocus} ${styles.resultHero}`}
            ref={stageTarget}
            tabIndex={-1}
            role="group"
            aria-label={`Sale complete. Receipt ${number}. ${resultLabel}. ${formatMoney(showChange ? sale.change : sale.total, currency)}.`}
          >
            <div className="stack gap-8">
              <span className="row gap-8 hero-label">
                <DoneCheck small />
                {preview ? "Preview" : "Saved"} · {number}
              </span>
              <span className="hero-label sale-hero-what">
                {resultLabel}
              </span>
              <Money value={showChange ? sale.change : sale.total} currency={currency} className="due-num" />
              <span className="hero-label">
                {showChange
                  ? `From ${formatMoney(sale.received, currency)} cash for ${formatMoney(cashPart, currency)}${sale.splits ? " of " + formatMoney(sale.total, currency) : ""}`
                  : new Intl.DateTimeFormat("en", { timeZone: state.business!.timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(sale.createdAt))}
              </span>
            </div>
            <Popo pose="sale" motion="victoryHop" size={74} className={styles.resultMascot} />
          </div>
          <div className={`row gap-10 sale-items ${styles.resultDetails}`}>
            <ReceiptItemPreviews lines={sale.lines} photos={photos} max={5} announce />
            <span className="label">
              {itemCount} {itemCount === 1 ? "item" : "items"}
            </span>
          </div>
        </div>
      </Sheet>
    );
  }

  if (review !== null && chosen) {
    const isCash = chosen.kind === "cash";
    const change = review - due;
    const finishing = busy || Boolean(saved);
    return (
      <Sheet
        title={preview ? "Confirm test sale" : "Confirm sale"}
        onClose={backToCharge}
        busy={finishing}
        action={
          <button
            type="button"
            className="round flat"
            aria-label="Checkout sounds"
            aria-pressed={slideSound}
            disabled={finishing}
            onClick={() => {
              setSlideSound(!slideSound);
              try {
                localStorage.setItem("pop-pos-sale-sound", slideSound ? "off" : "on");
              } catch {
                // The toggle still applies to the current checkout.
              }
              if (!slideSound) saleSlideSound("grab");
            }}
          >
            {slideSound ? <Volume2 size={19} aria-hidden /> : <VolumeX size={19} aria-hidden />}
          </button>
        }
        footer={
          <>
            <ConfirmSaleSlider
              preview={Boolean(preview)}
              phase={saved ? "saved" : busy ? "saving" : "idle"}
              refusal={!finishing && (payRefusal || (review < due && "That's less than the total."))}
              sound={slideSound}
              onConfirm={() => void pay(review)}
            />
            <button
              className="btn ghost block compact"
              disabled={finishing}
              onClick={backToCharge}
            >
              Back
            </button>
          </>
        }
      >
        <div key="review" className="confirm-sale">
          <div className={`stack gap-8 confirm-main ${styles.stageFocus}`} ref={stageTarget} tabIndex={-1}>
            <p className="headline">
              <Money value={isCash && change > 0 ? change : due} currency={currency} />{" "}
              <span className="g">
                {!isCash ? "to receive in " + chosen.name + "." : change > 0 ? "change to give." : "exact, no change."}
              </span>
            </p>
          </div>
          <div className="card card-list">
            <div className="list-row">
              <span className="grow">Items</span>
              <ReceiptItemPreviews lines={reviewedLines} photos={photos} max={5} announce />
            </div>
            <div className="list-row">
              <span className="grow">
                Total
                {takenNames && <span className="label"> · {takenNames}</span>}
              </span>
              <Money value={total} currency={currency} />
            </div>
            {parts.map((part, index) => (
              <div className="list-row" key={index}>
                <span className="grow label">{methodName(part.tender)} paid</span>
                <Money value={part.amount} currency={currency} className="label" />
              </div>
            ))}
            <div className="list-row">
              <span className="grow">{isCash ? "Cash received" : chosen.name + " received"}</span>
              <Money value={review} currency={currency} />
            </div>
          </div>
          {!preview && !isCash && (
            <p className="label">
              Check that {formatMoney(due, currency)} arrived in {chosen.name} first.
            </p>
          )}
        </div>
        {blocked && <Notice tone="danger" live="assertive">An item sold out. Go back and remove it to charge.</Notice>}
        {(review < due || overpaid) && <Notice tone="warn" live="assertive">The total changed. Go back to review the new total.</Notice>}
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
      </Sheet>
    );
  }

  const quick = due > 0 ? quickCash(due, currency) : [];
  return (
    <Sheet
      title={preview ? "Test checkout" : "Charge"}
      onClose={onClose}
      busy={busy}
      action={
        <button className="btn ghost compact" disabled={busy} onClick={onClear}>
          Clear
        </button>
      }
      footer={
        chosen && chosen.kind !== "cash" ? (
          <button
            className="btn block"
            disabled={busy}
            {...blockedBy(payRefusal)}
            onClick={() => ask(due)}
          >
            {missing ? "Take the photo first ·" : preview ? "Simulate payment ·" : `${chosen.name} received ·`}
            {!busy && <Money value={Math.max(0, due)} currency={currency} />}
          </button>
        ) : chosen && typed !== undefined ? (
          <button
            className={`btn block${typed < due ? " secondary" : ""}`}
            disabled={busy}
            {...blockedBy(payRefusal || (typed < due && (split ? "That's less than what's left." : "That's less than the total.")))}
            onClick={() => ask(typed)}
          >
            {typed < due ? (
              <>
                Short by <Money value={due - typed} currency={currency} />
              </>
            ) : typed === due ? "Next · exact cash" : (
              <>
                Next · change{" "}
                <Money value={typed - due} currency={currency} />
              </>
            )}
          </button>
        ) : undefined
      }
    >
      <div key="charge">
        <OrderLines
          lines={lines}
          photos={photos}
          currency={currency}
          busy={busy}
          onQuantity={(index, value) => {
            setError("");
            void onQuantity(index, value).catch((error) => setError(errorText(error)));
          }}
        />
      </div>
      {blocked && <Notice tone="danger" live="assertive">Remove the sold-out item to charge.</Notice>}
      <div className={`due ${styles.stageFocus}`} ref={stageTarget} tabIndex={-1}>
        <span className="stack">
          <span className="strong">{split ? "Left to pay" : "Total"}</span>
          {split ? (
            <span className="label">
              {formatMoney(paidSoFar, currency)} paid of {formatMoney(total, currency)}
            </span>
          ) : order && taken.length > 0 && (
            <span className="label">
              <span className="struck">
                {formatMoney(order.subtotal, currency)}
              </span>{" "}
              − {formatMoney(order.subtotal - order.total, currency)}
            </span>
          )}
        </span>
        <Money value={split ? Math.max(0, due) : total} currency={currency} />
      </div>
      {overpaid && <Notice tone="warn" live="assertive">The parts cover more than the new total. Remove a part.</Notice>}
      {discounts.length > 0 && (
        <details className={styles.discount} ref={discountDetails}>
          <summary>
            <span className="ellipsis">
              {picked.length ? `${picked.length > 1 ? "Discounts" : "Discount"} · ${picked.map((d) => d.name).join(" + ")}` : "Discount"}
            </span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className={`chips ${styles.discountChoices}`} ref={discountChoices} role="group" aria-label="Discounts">
            <button
              type="button"
              aria-pressed={!picked.length}
              disabled={busy}
              onClick={() => {
                setDiscountIds([]);
                setIdPhotos({});
                setError("");
              }}
            >
              No discount
            </button>
            {discounts.map((d) => {
              const on = discountIds.includes(d.id);
              return (
              <button
                key={d.id}
                type="button"
                aria-pressed={on}
                disabled={busy}
                {...blockedBy(!on && order && lines.length > 0 && order.total === 0 && "The total is already zero.")}
                onClick={() => {
                  setDiscountIds((previous) => discounts.map((x) => x.id).filter((id) => id === d.id ? !on : previous.includes(id)));
                  if (on) setIdPhotos(({ [d.id]: _, ...rest }) => rest);
                  setError("");
                }}
              >
                {d.name} ·{" "}
                {d.type === "percent"
                  ? d.value + "%"
                  : formatMoney(d.value, currency)}
              </button>
              );
            })}
          </div>
        </details>
      )}
      <div
        className={"methods" + (methods.length % 3 === 0 ? " three" : "")}
        role="group"
        aria-label="Payment method"
      >
        {methods.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`method ${styles.paymentMethod}`}
            aria-pressed={method === m.id}
            disabled={busy}
            onClick={() => {
              setMethod(m.id);
              setError("");
            }}
          >
            <PaymentMethodIcon method={m} />
            <span className="ellipsis">{m.name}</span>
          </button>
        ))}
      </div>
      {methods.length > 1 && !preview && (
        <details className={styles.discount} open={split || undefined}>
          <summary>
            {split ? `Split payment · ${parts.length + 1} parts` : "Split payment"}
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className={`stack gap-10 ${styles.split}`}>
            {split && (
              <div className="card card-list" ref={collapseOnExit}>
                {parts.map((part, index) => {
                  const m = shift.settings.payments.find((p) => p.id === part.tender);
                  return (
                    <div className="list-row" key={index + part.tender} ref={collapseOnExit}>
                      {m && <PaymentMethodIcon method={m} size={18} />}
                      <span className="grow ellipsis">
                        {methodName(part.tender)}
                        {part.photo && <span className="label"> · Photo kept</span>}
                      </span>
                      <Money value={part.amount} currency={currency} />
                      <button
                        type="button"
                        className="round flat"
                        aria-label={`Remove ${methodName(part.tender)} part`}
                        disabled={busy}
                        onClick={() => removePart(index)}
                      >
                        <X size={16} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
            <MoneyField
              label={chosen ? `Part paid in ${chosen.name}` : "Part paid"}
              value={partAmount}
              onChange={setPartAmount}
              currency={currency}
              help={{
                title: "Split payment",
                body: "When a customer pays with more than one method, enter what they paid in the picked method and add it. Then pick the next method and take the rest as usual. Cash change is worked out on the last part.",
              }}
            />
            <button
              type="button"
              className="btn secondary block compact"
              disabled={busy}
              {...blockedBy(partRefusal)}
              onClick={addPart}
            >
              Add part
              {partTyped ? <> · <Money value={partTyped} currency={currency} /></> : null}
            </button>
          </div>
        </details>
      )}
      {(needsId.length > 0 || nonCash) && (
        <div className="card card-list proofs">
          {needsId.map((d) => (
            <ProofShot
              key={d.id}
              label={d.name + " ID"}
              hint="Photo of the ID, kept with the receipt."
              required
              value={idPhotos[d.id]}
              onChange={(photo) => setIdPhotos(({ [d.id]: _, ...rest }) => (photo ? { ...rest, [d.id]: photo } : rest))}
            />
          ))}
          {nonCash && chosen && (
            <ProofShot
              label={chosen.name + " payment"}
              hint={chosen.proof ? "Photo of the payment screen." : "Optional. A photo of the payment screen."}
              required={Boolean(chosen.proof)}
              value={payPhoto}
              onChange={setPayPhoto}
            />
          )}
        </div>
      )}
      {chosen?.kind === "cash" && (
        <div className="stack gap-10">
          <p className="label">{missing ? missingText : "Cash received"}</p>
          <div className={`quick ${styles.quickCash}`} role="group" aria-label="Cash received">
            <button
              type="button"
              data-primary={typed === undefined || typed < total ? true : undefined}
              disabled={busy}
              {...blockedBy(payRefusal)}
              onClick={() => ask(due)}
            >
              Exact
            </button>
            {quick.map((amount) => (
              <button
                key={amount}
                type="button"
                disabled={busy}
                {...blockedBy(payRefusal)}
                onClick={() => ask(amount)}
              >
                {formatMoney(amount, currency)}
              </button>
            ))}
          </div>
          <MoneyField
            label="Other amount"
            value={cash}
            onChange={setCash}
            currency={currency}
          />
        </div>
      )}
      {!preview && chosen && chosen.kind !== "cash" && (
        <p className="label">
          Check that {formatMoney(Math.max(0, due), currency)} arrived in {chosen.name}.
        </p>
      )}
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
    </Sheet>
  );
}

export interface SellProps {
  preview?: boolean;
  onEditMenu?: () => void;
  onPracticeDone?: () => void;
  state: RegisterState;
  status: string;
  online: boolean;
  pending: boolean;
  onCart: (cart: CartLine[]) => Promise<void>;
  /** Pull current checkout settings while opening the cached payment screen. */
  onCharge?: () => void;
  onCheckout: (
    tender: Tender,
    received: number,
    discountIds?: string[],
    proofs?: string[],
    parts?: SplitInput[],
  ) => Promise<Sale>;
  onAvailability: (targetId: string, soldOut: boolean) => Promise<void>;
  onReverse: (saleId: string, reason: string, pin: string) => Promise<void>;
  onMenuCategory?: (change: MenuCategoryChange, pin: string) => Promise<void>;
  onMenu: (menu: Product[], pin: string, stock?: Record<string, number>) => Promise<void>;
  onSaved: (text: string) => void;
  /** Opens the Till, where the shift is run and closed. */
  onTill: () => void;
}

/** Which shift this till is selling for. Tapping it opens the Till. */
/**
 * Which scheduled shift this till is selling for, as a strip at the top of Sell and Till.
 * On Sell it opens the Till; on the Till it opens the shift, or links one if there isn't one.
 */
export function ShiftStrip({ state, onTill, onTillPage = false }: { state: RegisterState; onTill: () => void; onTillPage?: boolean }) {
  const shift = state.shift!;
  const zone = state.business!.timeZone;
  const booking = state.bookings?.find((b) => b.id === shift.bookingId);
  const time = new Intl.DateTimeFormat("en", { timeZone: zone, hour: "numeric", minute: "2-digit" });
  if (!booking)
    return (
      <button type="button" className="shift-strip" onClick={onTill}>
        <span className="dot" aria-hidden="true" />
        <span className="grow ellipsis">{onTillPage ? "Not on a shift yet. Tap to add it." : "Not on a shift yet. Add it on the Till."}</span>
        <ChevronRight size={16} className="chev" />
      </button>
    );
  const people = booking.staff.map((s) => s.name.split(" ")[0]).join(", ");
  const name = shiftName(booking, state);
  return (
    <button type="button" className="shift-strip" onClick={onTill} aria-label={`Selling for ${name}. ${onTillPage ? "Open the shift." : "Open the Till."}`}>
      <CalendarDays size={16} strokeWidth={1.9} />
      <span className="grow stack" style={{ paddingBlock: 6 }}>
        <span className="strong ellipsis" title={name}>{name}</span>
        <span className="g ellipsis">
          Until {time.format(new Date(booking.endsAt))}
          {people ? " · " + people : ""}
        </span>
      </span>
      <ChevronRight size={16} className="chev" />
    </button>
  );
}

export function ClosedSellScreen({ otherTillOpen, onTill }: { otherTillOpen: boolean; onTill: () => void }) {
  return (
    <>
      <div className="page-top">
        <h1 className="headline">Sell</h1>
      </div>
      <EmptyState
        pose={otherTillOpen ? "connect" : "close"}
        object="cashDrawer"
        title={otherTillOpen ? "A shift is already open" : "Till closed"}
        text={otherTillOpen ? "Choose the open shift to sell on this device." : "Open the till to start selling."}
      >
        <button type="button" className="btn compact" onClick={onTill}>{otherTillOpen ? "Go to Till" : "Open till"}</button>
      </EmptyState>
    </>
  );
}

export function SellScreen({
  preview = false,
  onEditMenu,
  onPracticeDone,
  state,
  status,
  online,
  pending,
  onCart,
  onCharge,
  onCheckout,
  onAvailability,
  onReverse,
  onMenu,
  onMenuCategory,
  onSaved,
  onTill,
}: SellProps) {
  const [adding, setAdding] = useState(false);
  const withPin = usePin();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [category, setCategory] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);
  const [picked, setPicked] = useState<Product | null>(null);
  const [charging, setCharging] = useState(false);
  const [showSales, setShowSales] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  /** The sale just went through: keep the sheet up for its change and receipt though the cart is empty. */
  const [paid, setPaid] = useState(false);
  const [receipt, setReceipt] = useState<Sale | null>(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [addingProduct, setAddingProduct] = useState<string | null>(null);
  const lock = useRef(false);
  const shift = state.shift!;
  const business = state.business!;
  const simple = isSimpleMode(business.settings);
  const practice = Boolean(onPracticeDone);
  const canEdit = !preview && !practice && (!state.me || state.me.owner);
  const addItemReason = state.menu.length >= 1000 && "The menu can hold up to 1,000 items.";
  const currency = shift.settings.currency;
  const menu = shift.menu;
  const categories = useMemo(
    () => {
      const used = new Set(menuCategoryNames(menu));
      return menuCategoryNames(menu, business.settings.menuCategories).filter((name) => used.has(name));
    },
    [menu, business.settings.menuCategories],
  );
  const activeCategory = category && categories.includes(category) ? category : null;
  const busy = working || pending;
  let lines: ReceiptLine[] = [];
  let total = 0;
  let cartMenuError = false;
  try {
    lines = priceLines(menu, state.cart);
    total = totalLines(lines);
  } catch {
    cartMenuError = true;
  }
  let count = 0;
  const quantities = new Map<string, number>();
  for (const line of state.cart) {
    count += line.quantity;
    quantities.set(line.productId, (quantities.get(line.productId) ?? 0) + line.quantity);
  }
  const blocked = state.cart.some((l) =>
    [l.productId, ...l.optionIds].some((id) => state.soldOut.includes(id)),
  );
  const q = query.trim().toLocaleLowerCase();
  const items = menu
    .filter(
      (i) =>
        (!activeCategory || i.category.trim() === activeCategory) &&
        (!q || (i.name + " " + i.category).toLocaleLowerCase().includes(q)),
    )
    .sort((a, b) => a.name.trim().localeCompare(b.name.trim(), undefined, { sensitivity: "base", numeric: true }));
  const shiftSales = state.sales.filter(
    (s) => s.shiftId === shift.id && !s.reversedAt,
  );

  async function write(op: () => Promise<void>, reportOnPage = true) {
    if (lock.current || pending) return false;
    lock.current = true;
    setWorking(true);
    setError("");
    try {
      await op();
      return true;
    } catch (e) {
      if (!reportOnPage) throw e;
      setError(errorText(e));
      return false;
    } finally {
      lock.current = false;
      setWorking(false);
    }
  }
  function add(product: Product, optionIds: string[], quantity = 1) {
    const choices = [...optionIds].sort();
    const same = state.cart.findIndex(
      (l) =>
        l.productId === product.id &&
        l.optionIds.length === choices.length &&
        choices.every((id) => l.optionIds.includes(id)),
    );
    const cart =
      same < 0
        ? [...state.cart, { productId: product.id, optionIds: choices, quantity }]
        : state.cart.map((l, i) =>
            i === same ? { ...l, quantity: l.quantity + quantity } : l,
          );
    return write(async () => {
      haptic();
      setAddingProduct(product.id);
      try {
        await onCart(cart);
      } finally {
        setAddingProduct(null);
      }
    });
  }
  async function setQuantity(index: number, value: number, reportOnPage = true) {
    const next =
      value === 0
        ? state.cart.filter((_, i) => i !== index)
        : state.cart.map((l, i) => (i === index ? { ...l, quantity: value } : l));
    const saved = await write(() => onCart(next), reportOnPage);
    if (saved && !next.length) setCharging(false);
  }
  const left = stockLeft(shift, state.sales);
  const model = shiftStock(shift);
  // What the cart already takes, so a tile shows how many more can be made.
  const afterCart = { ...left };
  for (const line of state.cart)
    for (const use of model.uses.get(line.productId) ?? [])
      if (use.stockId in afterCart) afterCart[use.stockId] -= line.quantity * use.amount;
  const isOut = (p: Product) =>
    canMake(model, left, p.id) === 0 ||
    state.soldOut.includes(p.id) ||
    p.groups.some(
      (g) => g.required && g.options.every((o) => state.soldOut.includes(o.id)),
    );

  return (
    <>
      <div className="sell-head">
        <div className="page-top">
          <div className="grow stack" style={{ minWidth: 0 }}>
            <div className="page-title">
              {preview ? <h2 className="headline">Menu preview</h2> : <h1 className="headline">Sell</h1>}
              <Explain title="Selling" label="How selling works">
                <p>Tap an item to add it to the order, then {preview ? "Test checkout" : "Charge"}.</p>
                {!preview && !practice && (
                  <p>
                    Something ran out? Tap <Ban size={13} strokeWidth={2.2} className="inline-icon" aria-label="Mark sold out" /> at the
                    top, then the item. It shows Sold out until you tap it again.
                  </p>
                )}
              </Explain>
            </div>
            {preview ? (
              <p className="label">Try taking an order. Test sales aren’t saved.</p>
            ) : (
              <button type="button" className={`label row gap-6 ${styles.salesCount}`} aria-haspopup="dialog" onClick={() => {
                buzz.tap();
                setShowSales(true);
              }}>
                {!online ? <CloudOff size={13} strokeWidth={2} className="sync-mark" aria-hidden="true" />
                  : status !== "Online" && <span className="dot" />}
                <span className="ellipsis">
                  {shiftSales.length === 1 ? "1 sale" : shiftSales.length + " sales"}
                  {status !== "Online" ? " · " + status : ""}
                </span>
                <ChevronRight size={13} className="chev" aria-hidden />
              </button>
            )}
          </div>
          {menu.length > 8 && (
            <button
              className="round"
              aria-label="Search menu"
              aria-pressed={searching}
              onClick={() => {
                setSearching(!searching);
                setQuery("");
              }}
            >
              {searching ? <X size={19} /> : <Search size={19} />}
            </button>
          )}
          {!preview && !practice && (
            <button
              className="round"
              aria-label="Mark items sold out"
              aria-pressed={marking}
              onClick={() => setMarking(!marking)}
            >
              <Ban size={19} />
            </button>
          )}
        </div>
        {!preview && !practice && <ShiftStrip state={state} onTill={onTill} />}
        {marking && (
          <div className="mode-bar" role="status">
            <span className="grow">Tap what ran out. Tap again to bring it back.</span>
            <button className="btn compact" onClick={() => setMarking(false)}>
              Done
            </button>
          </div>
        )}
        {searching && (
          <input
            className="input"
            type="search"
            autoFocus
            aria-label="Search menu"
            placeholder="Search items"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
        {categories.length > 1 && <CategoryTabs categories={categories} value={activeCategory} onChange={setCategory} />}
      </div>
      {error && (
        <Notice tone="danger" live="assertive">
          {error}
        </Notice>
      )}
      <span className="sr-only" role="status" aria-atomic="true">
        {cartMenuError ? "" : count ? `Order: ${count} ${count === 1 ? "item" : "items"}. Total ${formatMoney(total, currency)}.` : "Order empty."}
      </span>
      {cartMenuError && (
        <Notice
          tone="warn"
          live="assertive"
          action={
            <button type="button" className="btn" disabled={busy} onClick={() => setConfirmClear(true)}>
              Clear
            </button>
          }
        >
          The menu changed. Clear the order and add its items again.
        </Notice>
      )}
      {blocked && (
        <Notice tone="danger" live="assertive">
          Something in this order just sold out. Remove it to charge.
        </Notice>
      )}
      <div>
        {items.length ? (
          <div className={preview || practice ? "items" : `items ${styles.menuGrid}`}>
            {items.map((product) => {
              const out = isOut(product);
              const making = canMake(model, afterCart, product.id);
              const qty = quantities.get(product.id) ?? 0;
              const adding = addingProduct === product.id;
              return (
                <button
                  key={product.id}
                  className={`item ${styles.product}` + (out ? " out" : "")}
                  aria-label={
                    (marking
                      ? out
                        ? "Mark available: "
                        : "Mark sold out: "
                      : "Add ") +
                    product.name +
                    ", " +
                    formatMoney(product.price, currency) +
                    (!marking && qty ? `, ${qty} in order` : "")
                  }
                  aria-busy={adding}
                  disabled={busy}
                  {...blockedBy(!marking && out && (canMake(model, left, product.id) === 0
                    ? `No stock left for ${product.name}.`
                    : `${product.name} is sold out.`))}
                  onClick={() => {
                    if (marking) {
                      if (product.groups.length) setPicked(product);
                      else
                        void write(() =>
                          onAvailability(
                            product.id,
                            !state.soldOut.includes(product.id),
                          ),
                        );
                    } else if (product.groups.length) setPicked(product);
                    else void add(product, []);
                  }}
                >
                  <ItemPreview name={product.name} image={product.image} tile />
                  <span className="name">{product.name}</span>
                  <span className="price">{formatMoney(product.price, currency)}</span>
                  {out && <span className="out-tag">Sold out</span>}
                  {!out && making !== undefined && (
                    <span className={"stock-tag" + (making <= 3 ? " low" : "")}>
                      {Math.max(0, making)} left
                    </span>
                  )}
                  {!marking && (qty > 0 || adding) && (
                    <span className="badge qty" aria-hidden="true">{adding ? "…" : qty}</span>
                  )}
                </button>
              );
            })}
            {canEdit && !marking && !q && !category && (
              <button
                type="button"
                className="item add-tile"
                {...blockedBy(addItemReason)}
                onClick={() => setAdding(true)}
                aria-label="Add an item to the menu"
                aria-haspopup="dialog"
              >
                <span className="add-plus" aria-hidden="true"><Plus size={22} /></span>
                <span className="name">Add</span>
                <span className="price">Sells from now</span>
              </button>
            )}
          </div>
        ) : menu.length ? (
          <EmptyState
            icon={<Search size={22} />}
            title={query.trim() ? `Nothing matches “${query.trim()}”` : "Nothing matches"}
            text="Try another name or category."
          />
        ) : (
          <EmptyState
            pose="menu"
            motion="curiousPeek"
            object="itemsSold"
            title={preview ? "Your menu is empty" : "No items on this shift"}
            text={preview ? "Add an item to your menu to try it here." : canEdit ? "Add your first item. It goes on sale right away." : "Ask the owner to add items."}
          >
            {onEditMenu && <button type="button" className="btn compact" onClick={onEditMenu}>Go to menu items</button>}
            {canEdit && (
              <button
                type="button"
                className="btn compact"
                {...blockedBy(addItemReason)}
                onClick={() => setAdding(true)}
                aria-haspopup="dialog"
              >
                <Plus size={16} aria-hidden="true" /> Add
              </button>
            )}
          </EmptyState>
        )}
      </div>
      {count > 0 && !marking && !cartMenuError && (
        <button
          className={`charge-bar ${styles.chargeBar}`}
          ref={fadeOnExit}
          disabled={busy}
          onClick={() => { setPaid(false); setCharging(true); onCharge?.(); }}
          aria-label={blocked ? "Review order with sold-out items" : preview ? "Test checkout" : `Charge ${formatMoney(total, currency)} for ${count} ${count === 1 ? "item" : "items"}`}
        >
          <span className="badge">{count}</span>
          <span className="grow" style={{ textAlign: "left" }}>
            {blocked ? "Review order" : preview ? "Test checkout" : "Charge"}
          </span>
          <Money value={total} currency={currency} />
          <span style={{ width: 8 }} />
        </button>
      )}
      {showSales && (
        <SalesSheet
          state={state}
          title="Sales"
          amount={shiftSales.reduce((sum, sale) => sum + sale.total, 0)}
          summary={`${shiftSales.length} ${shiftSales.length === 1 ? "sale" : "sales"} at this till`}
          sales={[...shiftSales].sort((a, b) => b.createdAt.localeCompare(a.createdAt))}
          currency={currency}
          onClose={() => setShowSales(false)}
        />
      )}
      {picked &&
        (marking ? (
          <OptionAvailability
            product={picked}
            soldOut={state.soldOut}
            busy={busy}
            onToggle={(id, out) => write(() => onAvailability(id, out))}
            onClose={() => setPicked(null)}
          />
        ) : (
          <ItemOptions
            product={picked}
            currency={currency}
            soldOut={state.soldOut}
            busy={busy}
            onAdd={(ids, qty) => add(picked, ids, qty)}
            onClose={() => setPicked(null)}
          />
        ))}
      {charging && (paid || (!cartMenuError && (count > 0 || busy))) && (
        <Checkout
          preview={preview}
          practice={practice}
          key={shift.menuVersion ?? "opening"}
          state={state}
          lines={lines}
          busy={busy}
          blocked={blocked}
          onQuantity={(index, value) => setQuantity(index, value, false)}
          onClear={() => setConfirmClear(true)}
          onPay={async (tender, received, discountIds, proofs, parts) => {
            if (lock.current || pending) return null;
            lock.current = true;
            setWorking(true);
            try {
              const sale = await onCheckout(tender, received, discountIds, proofs, parts);
              setPaid(true);
              return sale;
            } finally {
              lock.current = false;
              setWorking(false);
            }
          }}
          onClose={() => {
            setCharging(false);
            setPaid(false);
            if (paid) onPracticeDone?.();
          }}
          onReceipt={(sale) => {
            setCharging(false);
            setPaid(false);
            setReceipt(sale);
          }}
        />
      )}
      {adding && (
        <ItemSheet
          key={simple ? "simple" : "advanced"}
          simple={simple}
          currency={currency}
          menu={state.menu}
          menuCategories={business.settings.menuCategories}
          onAddCategory={onMenuCategory && (async (name, itemIds) => {
            const saved = await withPin((pin) => onMenuCategory({ action: "saveMenuCategory", name, itemIds }, pin));
            if (saved) onSaved("Added " + name);
            return saved;
          })}
          liveShift
          counted={Object.keys(left)}
          stockItems={shift.settings.stockItems}
          costItems={business.settings.stockItems}
          pricing={business.settings.pricing}
          onClose={() => setAdding(false)}
          onSave={async (item, counts) => {
            const done = await withPin((pin) => onMenu(saveMenuItem(state.menu, item), pin, counts));
            if (done) onSaved("Added " + item.name);
            return done;
          }}
        />
      )}
      {confirmClear && (
        <ConfirmSheet
          title="Clear this order?"
          detail="All items in the current order will be removed."
          confirmLabel="Clear"
          onClose={() => setConfirmClear(false)}
          onConfirm={async () => {
            const cleared = await write(() => onCart([]), false);
            if (cleared) setCharging(false);
            return cleared;
          }}
        />
      )}
      {receipt && (
        <ReceiptSheet
          preview={preview}
          sale={state.sales.find((s) => s.id === receipt.id) ?? receipt}
          shift={shift}
          business={business}
          photos={itemPhotos(shift.menu, state.menu)}
          pending={state.pending.some((e) => e.id === receipt.id)}
          pendingReversal={state.pending.some((e) => e.type === "reversal" && e.targetId === receipt.id)}
          deferredApproval={!online || state.pending.length > 0}
          canReverse={!preview && !onPracticeDone && !state.closingShiftId && (Boolean(online && !state.pending.length) || Boolean(state.offlineReversalKey) || business.id === "demo")}
          onReverse={(reason, pin) => onReverse(receipt.id, reason, pin)}
          onClose={() => {
            setReceipt(null);
            onPracticeDone?.();
          }}
        />
      )}
    </>
  );
}


/** The real Sell screen with a temporary till and no register writes. */
export function MenuPreview({ state, onEditMenu }: { state: RegisterState; onEditMenu: () => void }) {
  const business = state.business!;
  const [cart, setCart] = useState<CartLine[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [openedAt] = useState(() => new Date().toISOString());
  const shift: Shift = {
    id: "menu-preview",
    number: 1,
    businessId: business.id,
    deviceId: "menu-preview",
    openedAt,
    closedAt: null,
    openingCash: 0,
    menu: state.menu,
    settings: {
      ...business.settings,
      currency: business.currency,
      payments: business.settings.payments.map((method) => ({ ...method, proof: false })),
      discounts: business.settings.discounts.map((discount) => ({ ...discount, proof: false })),
    },
  };
  return (
    <SellScreen
      preview
      onEditMenu={onEditMenu}
      state={{ business, menu: state.menu, deviceId: shift.deviceId, shift, shifts: [shift], cart, sales, pending: [], soldOut: [] }}
      status="Online"
      online
      pending={false}
      onCart={async (next) => setCart(next)}
      onCheckout={async (tender, received, discountIds, _proofs, parts) => {
        const sale = makeSale({
          id: crypto.randomUUID(), shift, sequence: sales.length + 1, cart,
          soldOut: [], tender, received, discountIds, parts, createdAt: new Date().toISOString(),
        });
        setSales((previous) => [...previous, sale]);
        setCart([]);
        return sale;
      }}
      onAvailability={async () => {}}
      onReverse={async () => {}}
      onMenu={async () => {}}
      onSaved={() => {}}
      onTill={() => {}}
    />
  );
}
