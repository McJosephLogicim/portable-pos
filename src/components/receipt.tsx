"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, CloudOff } from "lucide-react";
import type { Business, Sale, Shift } from "@/lib/types";
import { ItemPreview } from "./item-preview";
import { errorText, Money, Sheet, useProof, usePin } from "./ui";
import { blocked } from "@/lib/reject";
import { saleDiscounts } from "@/lib/domain";
import { PaymentMethodIcon } from "./payment-method-icon";
import styles from "./receipt.module.css";

type ReceiptPhoto = { src: string; alt: string };

export function PhotoViewer({ photos, initialIndex, title, onClose }: {
  photos: ReceiptPhoto[];
  initialIndex: number;
  title: string;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(initialIndex);
  const [failed, setFailed] = useState<string>();
  const photo = photos[index];
  useEffect(() => {
    function navigate(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setIndex((current) => Math.max(0, current - 1));
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setIndex((current) => Math.min(photos.length - 1, current + 1));
      }
    }
    window.addEventListener("keydown", navigate);
    return () => window.removeEventListener("keydown", navigate);
  }, [photos.length]);
  return (
    <Sheet title={title} onClose={onClose} className={styles.viewer}>
      <div className={styles.gallery}>
        {failed === photo.src ? (
          <p role="status">Photo not available</p>
        ) : (
          <img key={photo.src} src={photo.src} alt={photo.alt} draggable={false} onError={() => setFailed(photo.src)} />
        )}
        {index > 0 && (
          <button type="button" className={`${styles.arrow} ${styles.previous}`} aria-label="Previous photo" onClick={() => setIndex(index - 1)}>
            <ChevronLeft size={26} aria-hidden="true" />
          </button>
        )}
        {index < photos.length - 1 && (
          <button type="button" className={`${styles.arrow} ${styles.next}`} aria-label="Next photo" onClick={() => setIndex(index + 1)}>
            <ChevronRight size={26} aria-hidden="true" />
          </button>
        )}
        <p className={styles.caption} role="status" aria-live="polite" aria-atomic="true">
          {photo.alt}{photos.length > 1 && ` · ${index + 1} of ${photos.length}`}
        </p>
      </div>
    </Sheet>
  );
}

/** Proof photos kept with a sale. Only people on the business can load them. */
function Proofs({ urls }: { urls: string[] }) {
  const load = useProof();
  const [shown, setShown] = useState<(string | null)[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    const made: string[] = [];
    void Promise.all(
      urls.map((u) =>
        load(u)
          .then((src) => {
            if (src.startsWith("blob:")) made.push(src);
            return src;
          })
          .catch(() => null),
      ),
    ).then((list) => alive && setShown(list));
    return () => {
      alive = false;
      made.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [urls, load]);
  const photos = shown.flatMap((src, i) => src ? [{ src, alt: "Proof photo " + (i + 1) }] : []);
  return (
    <div className="stack gap-10">
      <p className="group-title">Proof photos</p>
      <div className={`proof-row ${styles.proofs}`}>
        {urls.map((u, i) =>
          shown[i] ? (
            <button key={u} type="button" className="proof-thumb" aria-haspopup="dialog" onClick={() => setOpen(shown.slice(0, i).filter(Boolean).length)}>
              <img src={shown[i]!} alt={"Proof photo " + (i + 1)} />
            </button>
          ) : (
            <span key={u} className="proof-thumb empty">
              {shown.length ? "Not available" : "Loading…"}
            </span>
          ),
        )}
      </div>
      {open !== null && (
        <PhotoViewer photos={photos} initialIndex={open} title="Proof photos" onClose={() => setOpen(null)} />
      )}
    </div>
  );
}

export function receiptNumber(shiftNumber: number, sequence: number) {
  return "#" + shiftNumber + "-" + String(sequence).padStart(3, "0");
}

export function shiftCurrency(shift: Shift | undefined, business: Business) {
  return shift?.settings?.currency ?? business.currency;
}

export function ReceiptBody({
  sale,
  shift,
  business,
  photos,
  pending,
  pendingReversal,
}: {
  sale: Sale;
  shift: Shift;
  business: Business;
  photos: ReadonlyMap<string, string>;
  pending?: boolean;
  pendingReversal?: boolean;
}) {
  const [openPhoto, setOpenPhoto] = useState<number | null>(null);
  const photoLines = sale.lines.filter((line, index) => photos.get(line.productId) &&
    sale.lines.findIndex((other) => other.productId === line.productId) === index);
  const receiptPhotos = photoLines.map((line) => ({ src: photos.get(line.productId)!, alt: line.name }));
  const currency = shiftCurrency(shift, business);
  const created = new Intl.DateTimeFormat("en", {
    timeZone: business.timeZone,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(sale.createdAt));
  const note = shift.settings.receiptNote || business.settings.receiptNote;
  return (
    <div className="receipt">
      <div className="stack gap-4" style={{ textAlign: "center", alignItems: "center" }}>
        {business.settings.logo && <img className="receipt-logo" src={business.settings.logo} alt="" />}
        <p className="strong">{business.name}</p>
        <p className="label">
          {receiptNumber(shift.number, sale.sequence)} · {created}
        </p>
        {pending && !pendingReversal && (
          <p className="label">
            <CloudOff size={13} strokeWidth={2} className="sync-mark" aria-hidden="true" /> Not synced
          </p>
        )}
        {sale.reversedAt && (
          <p className="row gap-6 danger" style={{ justifyContent: "center" }}>
            <span className="dot danger" /> {pendingReversal ? "Reversal pending approval" : "Reversed"} · {sale.reason}
          </p>
        )}
      </div>
      <hr />
      <ul className="receipt-lines">
        {sale.lines.map((line, index) => (
          <li key={index} className="row gap-10 receipt-line">
            {photos.get(line.productId) ? (
              <button type="button" className={styles.itemPhoto} aria-label={`View ${line.name} photo`} aria-haspopup="dialog"
                onClick={() => setOpenPhoto(photoLines.findIndex((photo) => photo.productId === line.productId))}>
                <ItemPreview name={line.name} image={photos.get(line.productId)} />
              </button>
            ) : <span className={styles.itemPhoto}><ItemPreview name={line.name} /></span>}
            <span className="grow">
              <span>
                {line.quantity > 1 && (
                  <span className="muted">{line.quantity}× </span>
                )}
                {line.name}
              </span>
              {line.options.length > 0 && (
                <span className="label" style={{ display: "block" }}>
                  {line.options.join(", ")}
                </span>
              )}
            </span>
            <Money value={line.unitPrice * line.quantity} currency={currency} />
          </li>
        ))}
      </ul>
      <hr />
      <dl className="stack gap-8">
        {saleDiscounts(sale).length > 0 && (
          <>
            <div className="kv">
              <dt>Subtotal</dt>
              <dd>
                <Money value={sale.subtotal} currency={currency} />
              </dd>
            </div>
            {saleDiscounts(sale).map((discount) => (
              <div className="kv" key={discount.id}>
                <dt>{discount.name}</dt>
                <dd>
                  <Money
                    value={-discount.amount}
                    currency={currency}
                    sign
                  />
                </dd>
              </div>
            ))}
          </>
        )}
        <div className="kv" style={{ alignItems: "baseline" }}>
          <dt className="strong" style={{ color: "var(--ink)" }}>
            Total
          </dt>
          <dd>
            <Money
              value={sale.total}
              currency={currency}
              className={sale.reversedAt ? "struck" : ""}
            />
          </dd>
        </div>
        {sale.splits ? sale.splits.map((part, index) => (
          <div className="kv" key={index}>
            <dt className="row gap-6"><PaymentMethodIcon method={part} size={18} />{part.name}</dt>
            <dd>
              <Money value={part.amount} currency={currency} />
            </dd>
          </div>
        )) : (
          <div className="kv">
            <dt>Paid with</dt>
            <dd className="row gap-6"><PaymentMethodIcon method={sale.payment} size={18} />{sale.payment.name}</dd>
          </div>
        )}
        {sale.payment.kind === "cash" && (
          <>
            <div className="kv">
              <dt>Cash received</dt>
              <dd>
                <Money value={sale.received} currency={currency} />
              </dd>
            </div>
            <div className="kv">
              <dt>Change</dt>
              <dd>
                <Money value={sale.change} currency={currency} />
              </dd>
            </div>
          </>
        )}
      </dl>
      {note && (
        <>
          <hr />
          <p className="label" style={{ textAlign: "center" }}>
            {note}
          </p>
        </>
      )}
      {openPhoto !== null && (
        <PhotoViewer photos={receiptPhotos} initialIndex={openPhoto} title="Receipt photos" onClose={() => setOpenPhoto(null)} />
      )}
    </div>
  );
}

const reasons = ["Rang up twice", "Wrong item", "Customer changed mind"];

export function ReceiptSheet({
  sale,
  shift,
  business,
  preview = false,
  photos,
  pending,
  pendingReversal,
  canReverse,
  deferredApproval,
  reverseBlocked,
  pastReasons = [],
  onReverse,
  onClose,
}: {
  sale: Sale;
  shift: Shift;
  business: Business;
  preview?: boolean;
  photos: ReadonlyMap<string, string>;
  pending?: boolean;
  pendingReversal?: boolean;
  canReverse: boolean;
  deferredApproval?: boolean;
  reverseBlocked?: string;
  /** Reasons typed on earlier reversals, offered again as chips. */
  pastReasons?: string[];
  onReverse: (reason: string, pin: string) => Promise<void>;
  onClose: () => void;
}) {
  const [reversing, setReversing] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const withPin = usePin();
  const currency = shiftCurrency(shift, business);
  if (reversing)
    return (
      <Sheet
        title={"Reverse " + receiptNumber(shift.number, sale.sequence)}
        onClose={() => setReversing(false)}
        busy={busy}
        footer={
          <button
            className="btn block"
            disabled={busy}
            {...blocked(!reason.trim() && "Enter a reason for reversing the sale.")}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                const done = await withPin((pin) =>
                  onReverse(reason.trim(), pin), { fresh: deferredApproval, remember: !deferredApproval });
                if (done) onClose();
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Reversing…" : "Reverse "}
            {!busy && <Money value={sale.total} currency={currency} />}
          </button>
        }
      >
        <p className="muted">
          {sale.splits
            ? `Refund each part (${sale.splits.map((p) => p.name).join(", ")}) first, then record it here.`
            : sale.payment.kind === "cash"
            ? "Hand back the cash, then record it here. It comes off the drawer total."
            : `Refund it in ${sale.payment.name} first, then record it here.`}
        </p>
        {deferredApproval && <p className="label">This reversal updates the till now. The owner PIN is checked when it syncs.</p>}
        <div className="chips" role="group" aria-label="Reason">
          {Array.from(new Set([...pastReasons, ...reasons])).slice(0, 6).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={reason === r}
              onClick={() => setReason(r)}
            >
              {r}
            </button>
          ))}
        </div>
        <label className="field">
          <span>Reason</span>
          <input
            className="input"
            maxLength={200}
            value={reason}
            placeholder="Or type one"
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
      </Sheet>
    );
  return (
    <Sheet
      title={preview ? "Test receipt" : "Receipt"}
      onClose={onClose}
      footer={
        !sale.reversedAt && (canReverse || reverseBlocked) ? (
          <>
            <button
              className="btn secondary block"
              {...blocked(!canReverse && (reverseBlocked || "This sale can't be reversed."))}
              onClick={() => setReversing(true)}
            >
              Reverse sale
            </button>
            {reverseBlocked && (
              <p className="label" style={{ textAlign: "center" }}>
                {reverseBlocked}
              </p>
            )}
          </>
        ) : undefined
      }
    >
      <ReceiptBody
        sale={sale}
        shift={shift}
        business={business}
        photos={photos}
        pending={pending} pendingReversal={pendingReversal}
      />
      {sale.proofs?.length ? <Proofs urls={sale.proofs} /> : null}
    </Sheet>
  );
}
