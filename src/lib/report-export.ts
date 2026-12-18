import { APP_NAME, appIcons } from "./app-brand";
import { REPORT_PAGE_HEIGHT as H, REPORT_PAGE_WIDTH as W, REPORT_EXPORT_SCALE as SCALE, type ImagePages } from "./image-pages";
import { reportImagePages } from "./report-image";
import { wrapReportText as wrapReceiptText } from "./report-text";
import type { ShiftReport } from "./report";
import type { Business, Sale, Shift } from "./types";
import { paymentNames, saleDiscounts } from "./domain";

export interface ReceiptTextRow {
  text: string;
  amount?: string;
  muted?: boolean;
}

export interface ReceiptExportPage {
  sale: Sale;
  rows: ReceiptTextRow[];
  photo?: number;
  part: number;
  parts: number;
}

export { wrapReportText as wrapReceiptText } from "./report-text";

/** Only small descriptors are planned up front. Photo data is loaded for the requested page. */
export function receiptExportPages(
  sales: readonly Sale[],
  shiftId: string,
  fmt: (amount: number) => string,
  measure: (text: string) => number,
) {
  const pages: ReceiptExportPage[] = [];
  let receipts = 0;
  let photos = 0;
  for (const sale of sales) {
    if (sale.shiftId !== shiftId || !sale.proofs?.length) continue;
    receipts++;
    photos += sale.proofs.length;
    const rows: ReceiptTextRow[] = [];
    for (const line of sale.lines) {
      const amount = fmt(line.unitPrice * line.quantity);
      wrapReceiptText(`${line.quantity > 1 ? line.quantity + "× " : ""}${line.name}`, measure, Math.max(160, 460 - measure(amount) - 24))
        .forEach((text, index) => rows.push({ text, ...(index === 0 ? { amount } : {}) }));
      for (const text of wrapReceiptText(line.options.join(", "), measure, 460)) rows.push({ text, muted: true });
    }
    const discounts = saleDiscounts(sale);
    if (discounts.length) rows.push({ text: "Subtotal", amount: fmt(sale.subtotal) });
    for (const discount of discounts)
      wrapReceiptText(discount.name, measure, 340).forEach((text, index) => rows.push({ text, ...(index === 0 ? { amount: "−" + fmt(discount.amount) } : {}) }));
    if (sale.splits) for (const part of sale.splits) rows.push({ text: part.name, amount: fmt(part.amount), muted: true });
    if (sale.payment.kind === "cash") {
      rows.push({ text: "Cash received", amount: fmt(sale.received), muted: true }, { text: "Change", amount: fmt(sale.change), muted: true });
    }
    if (sale.reversedAt) {
      for (const text of wrapReceiptText(`Reversed · ${sale.reason || "Sale reversed"}`, measure, 460)) rows.push({ text, muted: true });
    }
    const start = pages.length;
    const payment = wrapReceiptText(`Paid with ${paymentNames(sale)}${sale.reversedAt ? " · Reversed" : ""}`, measure, 460);
    const top = Math.max(208, 184 + payment.length * 20);
    const detailCapacity = Math.max(1, Math.floor((776 - top) / 22));
    // Keep a readable photo area, and use any remaining space for receipt details.
    const photoCapacity = Math.max(0, Math.floor((794 - top - 20 - 30 - 280) / 22));
    const detailPages = Math.max(0, Math.ceil((rows.length - photoCapacity * sale.proofs.length) / detailCapacity));
    for (let i = 0; i < detailPages; i++) pages.push({ sale, rows: rows.slice(i * detailCapacity, (i + 1) * detailCapacity), part: 0, parts: 0 });
    const withPhoto = rows.slice(detailPages * detailCapacity);
    for (let photo = 0; photo < sale.proofs.length; photo++) {
      pages.push({ sale, rows: withPhoto.slice(photo * photoCapacity, (photo + 1) * photoCapacity), photo, part: 0, parts: 0 });
    }
    for (let i = start; i < pages.length; i++) {
      pages[i].part = i - start + 1;
      pages[i].parts = pages.length - start;
    }
  }
  return { pages, receipts, photos };
}

function loadPhoto(src: string, signal?: AbortSignal) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    signal?.throwIfAborted();
    const image = new Image();
    image.crossOrigin = "anonymous";
    const clean = () => { clearTimeout(timer); signal?.removeEventListener("abort", abort); image.onload = image.onerror = null; };
    const abort = () => { clean(); image.src = ""; reject(signal?.reason); };
    const timer = setTimeout(() => { clean(); image.src = ""; reject(Error("Photo loading timed out.")); }, 20000);
    image.onload = () => { clean(); resolve(image); };
    image.onerror = () => { clean(); reject(Error("Photo not available.")); };
    signal?.addEventListener("abort", abort, { once: true });
    image.src = src;
  });
}

export async function reportExport(
  report: ShiftReport,
  sales: readonly Sale[],
  shift: Shift,
  business: Business,
  fmt: (amount: number) => string,
  loadProof: (source: string) => Promise<string>,
): Promise<ImagePages & { receipts: number; photos: number }> {
  await document.fonts.ready;
  const family = getComputedStyle(document.body).fontFamily;
  const measuring = document.createElement("canvas").getContext("2d")!;
  measuring.font = `400 15px ${family}`;
  const evidence = receiptExportPages(sales, shift.id, fmt, (text) => measuring.measureText(text).width);
  const booth = [
    ...(shift.openingPhotos ?? []).map((source, index, photos) => ({ source, title: "Opening booth", index, total: photos.length, at: shift.openedAt })),
    ...(shift.closingPhotos ?? []).map((source, index, photos) => ({ source, title: "Closing booth", index, total: photos.length, at: shift.closedAt ?? shift.openedAt })),
  ];
  const summary = await reportImagePages(report, fmt, evidence.pages.length + booth.length);
  const count = summary.count + evidence.pages.length + booth.length;
  const css = getComputedStyle(document.documentElement);
  const background = css.getPropertyValue("--canvas").trim() || "#f5f5f5";
  const ink = css.getPropertyValue("--ink").trim() || "#111";
  const muted = css.getPropertyValue("--ink-secondary").trim() || "#777";
  const surface = css.getPropertyValue("--surface").trim() || "#fff";
  const brand = await loadPhoto(appIcons.small).catch(() => null);
  const date = new Intl.DateTimeFormat("en", { timeZone: business.timeZone, dateStyle: "medium", timeStyle: "short" });
  const number = (sale: Sale) => `#${shift.number}-${String(sale.sequence).padStart(3, "0")}`;
  return {
    count,
    receipts: evidence.receipts,
    photos: evidence.photos + booth.length,
    label(page) {
      if (page < summary.count) return summary.label(page);
      const photo = booth[page - summary.count];
      if (photo) return `${photo.title} · Photo ${photo.index + 1} of ${photo.total}`;
      const part = evidence.pages[page - summary.count - booth.length];
      return `Receipt ${number(part.sale)} · ${part.photo === undefined ? `details ${part.part} of ${part.parts}` : `Photo ${part.photo + 1} of ${part.sale.proofs!.length}`}`;
    },
    async render(page, signal) {
      signal?.throwIfAborted();
      if (page < summary.count) return summary.render(page, signal);
      const boothPhoto = booth[page - summary.count];
      if (boothPhoto) {
        const canvas = document.createElement("canvas");
        canvas.width = W * SCALE; canvas.height = H * SCALE;
        const ctx = canvas.getContext("2d")!;
        ctx.scale(SCALE, SCALE); ctx.textBaseline = "top"; ctx.imageSmoothingQuality = "high";
        let source: string | undefined;
        const text = (value: string, x: number, y: number, size = 15, color = ink) => {
          ctx.fillStyle = color; ctx.font = `500 ${size}px ${family}`; ctx.fillText(value, x, y);
        };
        try {
          ctx.fillStyle = background; ctx.fillRect(0, 0, W, H);
          text(`${boothPhoto.title} photos`, 20, 26, 23);
          text(business.name, 20, 62, 14, muted);
          text(date.format(new Date(boothPhoto.at)), 20, 87, 13, muted);
          text(`Photo ${boothPhoto.index + 1} of ${boothPhoto.total}`, 20, 118, 14, muted);
          source = await loadProof(boothPhoto.source);
          signal?.throwIfAborted();
          const image = await loadPhoto(source, signal);
          ctx.fillStyle = surface; ctx.beginPath(); ctx.roundRect(20, 154, 500, 660, 14); ctx.fill();
          const scale = Math.min(480 / image.naturalWidth, 640 / image.naturalHeight);
          const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
          ctx.drawImage(image, (W - width) / 2, 164 + (640 - height) / 2, width, height);
          if (brand) ctx.drawImage(brand, 20, 852, 24, 24);
          text(APP_NAME, brand ? 54 : 20, 855, 15, muted);
          ctx.textAlign = "right";
          text(`Page ${page + 1} of ${count}`, 520, 857, 12, muted);
          signal?.throwIfAborted();
          return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(Error("Couldn't save the booth photo.")), "image/png"));
        } catch (error) {
          signal?.throwIfAborted();
          throw Error(`Couldn't load ${boothPhoto.title.toLowerCase()} photo ${boothPhoto.index + 1}. Reconnect and retry.`, { cause: error });
        } finally {
          if (source?.startsWith("blob:")) URL.revokeObjectURL(source);
          canvas.width = canvas.height = 0;
        }
      }
      const plan = evidence.pages[page - summary.count - booth.length];
      if (!plan) throw Error("That receipt page is unavailable.");
      const { sale } = plan;
      let source: string | undefined;
      const canvas = document.createElement("canvas");
      canvas.width = W * SCALE;
      canvas.height = H * SCALE;
      const ctx = canvas.getContext("2d")!;
      ctx.scale(SCALE, SCALE);
      ctx.imageSmoothingQuality = "high";
      ctx.textBaseline = "top";
      const text = (value: string, x: number, y: number, size = 15, weight = 400, color = ink, align: CanvasTextAlign = "left") => {
        ctx.font = `${weight} ${size}px ${family}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(value, x, y);
      };
      try {
        ctx.fillStyle = background; ctx.fillRect(0, 0, W, H);
        text("Receipts with photo evidence", 20, 25, 21, 500);
        text(business.name, 20, 57, 13, 400, muted);
        ctx.fillStyle = surface; ctx.beginPath(); ctx.roundRect(20, 88, 500, 730, 24); ctx.fill();
        text(`Receipt ${number(sale)}`, 40, 110, 20, 500);
        text(fmt(sale.total), 500, 110, 20, 500, ink, "right");
        text(date.format(new Date(sale.createdAt)), 40, 144, 13, 400, muted);
        ctx.font = `500 14px ${family}`;
        const payment = wrapReceiptText(`Paid with ${paymentNames(sale)}${sale.reversedAt ? " · Reversed" : ""}`, (value) => ctx.measureText(value).width, 460);
        payment.forEach((line, i) => text(line, 40, 170 + i * 20, 14, 500));
        let y = Math.max(208, 184 + payment.length * 20);
        for (const row of plan.rows) {
          text(row.text, 40, y, 15, 400, row.muted ? muted : ink);
          if (row.amount) text(row.amount, 500, y, 15, 500, row.muted ? muted : ink, "right");
          y += 22;
        }
        if (plan.photo !== undefined) {
          y += plan.rows.length ? 20 : 0;
          text(`Photo ${plan.photo + 1} of ${sale.proofs!.length}`, 40, y, 14, 500, muted);
          y += 30;
          try {
            source = await loadProof(sale.proofs![plan.photo]);
            signal?.throwIfAborted();
            const image = await loadPhoto(source, signal);
            const height = 794 - y;
            ctx.fillStyle = background; ctx.beginPath(); ctx.roundRect(40, y, 460, height, 10); ctx.fill();
            const scale = Math.min(460 / image.naturalWidth, height / image.naturalHeight);
            const width = image.naturalWidth * scale;
            const imageHeight = image.naturalHeight * scale;
            ctx.drawImage(image, 40 + (460 - width) / 2, y + (height - imageHeight) / 2, width, imageHeight);
          } catch (error) {
            signal?.throwIfAborted();
            throw Error(`Couldn't load photo ${plan.photo + 1} of ${sale.proofs!.length} for receipt ${number(sale)}. Reconnect and retry.`, { cause: error });
          }
        }
        text(`${plan.part} of ${plan.parts} for this receipt`, 40, 795, 11, 400, muted);
        if (brand) ctx.drawImage(brand, 20, 852, 24, 24);
        text(APP_NAME, brand ? 54 : 20, 855, 15, 500, muted);
        text(`Page ${page + 1} of ${count}`, 520, 857, 12, 400, muted, "right");
        signal?.throwIfAborted();
        return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(Error("Couldn't save the receipt photo.")), "image/png"));
      } finally {
        if (source?.startsWith("blob:")) URL.revokeObjectURL(source);
        canvas.width = canvas.height = 0;
      }
    },
  };
}
