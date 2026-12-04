import { countRows } from "./cash";
import { APP_NAME, appIcons, leaderboardCrown } from "./app-brand";
import type { LeaderboardShare } from "./insights";
import { differenceText, expenseSourceLabel, floatSourceLabel, paymentAmounts, stockRowText, type ShiftReport } from "./report";
import { itemInitials } from "./item-photos";
import { round, unitText } from "./stock";
import { leaderboardColors } from "./theme";
import { REPORT_PAGE_HEIGHT, REPORT_EXPORT_SCALE, type ImagePages } from "./image-pages";
import { wrapReportText } from "./report-text";
import { closingNeedLabel } from "./closing-needs";

type Format = (minor: number) => string;
type Ctx = CanvasRenderingContext2D;
type Img = HTMLImageElement | null;

const W = 540;
const G = 20; // page gutter
const CARD = W - G * 2;
const P = 20; // card padding
const L = G + P;
const R = W - G - P;
const BRAND_ICON = appIcons.small;
const BRAND_SIZE = 24;

function loadImage(src: string) {
  return new Promise<Img>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
    setTimeout(() => resolve(null), 5000);
  });
}

function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, h / 2, w / 2)));
}

function drawCover(ctx: Ctx, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const scale = Math.max(w / img.width, h / img.height);
  ctx.drawImage(img, x + (w - img.width * scale) / 2, y + (h - img.height * scale) / 2, img.width * scale, img.height * scale);
}

/** Draw an image to fill a box, cropped to the middle, with rounded corners. */
function cover(ctx: Ctx, img: HTMLImageElement, x: number, y: number, w: number, h: number, r: number) {
  ctx.save();
  rr(ctx, x, y, w, h, r);
  ctx.clip();
  drawCover(ctx, img, x, y, w, h);
  ctx.restore();
}

function squircle(ctx: Ctx, x: number, y: number, size: number) {
  const middle = size / 2;
  const inset = size * 0.09;
  const outer = size - inset;
  ctx.beginPath();
  ctx.moveTo(x + middle, y);
  ctx.bezierCurveTo(x + outer, y, x + size, y + inset, x + size, y + middle);
  ctx.bezierCurveTo(x + size, y + outer, x + outer, y + size, x + middle, y + size);
  ctx.bezierCurveTo(x + inset, y + size, x, y + outer, x, y + middle);
  ctx.bezierCurveTo(x, y + inset, x + inset, y, x + middle, y);
  ctx.closePath();
}

function drawAvatar(ctx: Ctx, img: Img, x: number, y: number, size: number, background: string) {
  squircle(ctx, x, y, size);
  if (img) {
    ctx.save();
    ctx.clip();
    drawCover(ctx, img, x, y, size, size);
    ctx.restore();
  } else {
    ctx.fillStyle = background;
    ctx.fill();
  }
}

function drawShareBrand(ctx: Ctx, icon: Img, top: number, family: string, color: string) {
  ctx.save();
  ctx.font = `500 16px ${family}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  const iconSpace = icon ? BRAND_SIZE + 10 : 0;
  const x = (W - ctx.measureText(APP_NAME).width - iconSpace) / 2;
  ctx.fillText(APP_NAME, x + iconSpace, top + BRAND_SIZE / 2);
  if (icon) ctx.drawImage(icon, x, top, BRAND_SIZE, BRAND_SIZE);
  ctx.restore();
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
}

/**
 * The shift report as bounded image pages, drawn like a screen of the app:
 * grey page, white cards, one black card, a sentence that says what happened, and
 * real photos of what sold.
 */
export async function reportImagePages(r: ShiftReport, fmt: Format, extraPages = 0): Promise<ImagePages> {
  const P = 16;
  const L = G + P;
  const R = W - G - P;
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const family = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
  await document.fonts?.ready;
  const font = (size: number, weight = 400) => `${weight} ${size}px ${family}`;
  const canvasBg = v("--canvas", "#ededed");
  const surface = v("--surface", "#ffffff");
  const muted = v("--surface-muted", "#f2f2f2");
  const ink = v("--ink", "#0a0a0a");
  const ink2 = v("--ink-secondary", "#6b6b6b");
  const ink3 = v("--ink-tertiary", "#8c8c8c");
  const line = v("--line", "#ebebeb");
  const track = v("--track", "#eeeeee");
  const accent = v("--accent", "#0a0a0a");
  const onAccent = v("--on-accent", "#ffffff");
  const danger = v("--danger", "#d93025");
  const dangerDot = v("--danger-dot", "#e5484d");
  const success = v("--success", "#1e9e5a");
  const px = (name: string, fallback: number) => parseFloat(v(name, "")) || fallback;
  const rLg = Math.min(px("--radius-lg", 24), 28);
  const rSm = Math.min(px("--radius-sm", 14), 18);

  const m = document.createElement("canvas").getContext("2d")!;
  const width = (text: string, f: string) => {
    m.font = f;
    return m.measureText(text).width;
  };
  const fit = (text: string, f: string, max: number) => {
    if (width(text, f) <= max) return text;
    let t = text;
    while (t.length > 1 && width(t + "…", f) > max) t = t.slice(0, -1);
    return t + "…";
  };
  /** Wrap words that keep their own color, like the app's black-and-grey headlines. */
  const wrap = (parts: { text: string; color: string }[], f: string, max: number) => {
    const words = parts.flatMap((p) => p.text.split(/(?<= )/).filter(Boolean).map((w) => ({ w, color: p.color })));
    const lines: { w: string; color: string; x: number }[][] = [[]];
    let x = 0;
    for (const word of words) {
      const ww = width(word.w.trimEnd(), f);
      if (x > 0 && x + ww > max) {
        lines.push([]);
        x = 0;
      }
      lines[lines.length - 1].push({ ...word, x });
      x += width(word.w, f);
    }
    return lines;
  };

  const sold = r.sold;
  const [brandIcon, logo] = await Promise.all([
    loadImage(BRAND_ICON),
    r.business.logo ? loadImage(r.business.logo) : Promise.resolve(null),
  ]);
  const imagesFor = new WeakMap<Ctx, Map<string, Img>>();
  // Match the item preview mask used by the app.
  const squircle = new Path2D("M50 0C91 0 100 9 100 50S91 100 50 100 0 91 0 50 9 0 50 0Z");
  const people = r.people;
  const pages: { ops: ((ctx: Ctx) => void)[]; sources: Set<string>; label?: string }[] = [];
  let pageLabel: string | undefined;
  let ops: ((ctx: Ctx) => void)[] = [];
  let sources = new Set<string>();
  let y = 28;

  const text = (ctx: Ctx, s: string, x: number, ty: number, f: string, color: string, align: CanvasTextAlign = "left") => {
    ctx.font = f;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(s, x, ty);
    ctx.textAlign = "left";
  };
  const dot = (ctx: Ctx, x: number, cy: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x + 4, cy, 4, 0, Math.PI * 2);
    ctx.fill();
  };
  const bar = (ctx: Ctx, x: number, ty: number, w: number, frac: number, color = accent) => {
    ctx.fillStyle = track;
    rr(ctx, x, ty, w, 3, 1.5);
    ctx.fill();
    if (frac > 0) {
      ctx.fillStyle = color;
      rr(ctx, x, ty, Math.max(3, w * Math.min(1, frac)), 3, 1.5);
      ctx.fill();
    }
  };
  const avatar = (ctx: Ctx, name: string, img: Img, x: number, ty: number, size: number) => {
    drawAvatar(ctx, img, x, ty, size, muted);
    if (img) return;
    ctx.textBaseline = "middle";
    text(ctx, initials(name), x + size / 2, ty + size / 2 + 0.5, font(size * 0.34, 500), ink2, "center");
    ctx.textBaseline = "top";
  };
  function space(height: number) {
    if (y + height <= REPORT_PAGE_HEIGHT - 80) return;
    pages.push({ ops, sources, label: pageLabel });
    const continuedLabel = pageLabel ?? "Shift report";
    ops = [(ctx) => {
      text(ctx, fit(r.name, font(16, 500), CARD), G, 26, font(16, 500), ink);
      text(ctx, `${continuedLabel} · continued`, G, 51, font(13), ink2);
    }];
    sources = new Set();
    y = 88;
  }
  /** Fill the current page before continuing a section, keeping every row at its normal size. */
  function* sections<T>(rows: T[], heightOf: (row: T) => number, trim: number): Generator<[number, T[]]> {
    const overhead = P * 2 + 32 + 12 - trim;
    let start = 0, part = 0;
    while (start < rows.length) {
      space(overhead + heightOf(rows[start]));
      let end = start, height = overhead;
      while (end < rows.length && y + height + heightOf(rows[end]) <= REPORT_PAGE_HEIGHT - 80) height += heightOf(rows[end++]);
      if (end === start) throw Error("A report row is too long to fit. Shorten its item name or unit.");
      yield [part++, rows.slice(start, end)];
      start = end;
    }
  }
  /** A white card, with an optional section title and a grey note on the right. */
  const card = (h: number, draw: (ctx: Ctx, top: number) => void, title?: string, note?: string, photos: (string | undefined)[] = []) => {
    const head = title ? 32 : 0;
    const total = P + head + h + P;
    space(total + 12);
    const t = y;
    for (const src of photos) if (src) sources.add(src);
    ops.push((ctx) => {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.05)";
      ctx.shadowBlur = 24;
      ctx.shadowOffsetY = 8;
      ctx.fillStyle = surface;
      rr(ctx, G, t, CARD, total, rLg);
      ctx.fill();
      ctx.restore();
      if (title) text(ctx, title, L, t + P, font(18, 500), ink);
      if (title && note) text(ctx, note, R, t + P + 3, font(14), ink3, "right");
      draw(ctx, t + P + head);
    });
    y += total + 12;
  };
  const itemPreview = (ctx: Ctx, item: { name: string; image?: string }, x: number, top: number, size: number) => {
    ctx.save();
    ctx.translate(x, top);
    ctx.scale(size / 100, size / 100);
    ctx.clip(squircle);
    const photo = item.image ? imagesFor.get(ctx)?.get(item.image) : null;
    if (photo) {
      drawCover(ctx, photo, 0, 0, 100, 100);
    } else {
      ctx.fillStyle = muted;
      ctx.fillRect(0, 0, 100, 100);
      ctx.textBaseline = "middle";
      text(ctx, itemInitials(item.name), 50, 50, font(35, 600), ink2, "center");
    }
    ctx.restore();
  };

  const divider = (ctx: Ctx, ty: number) => {
    ctx.fillStyle = line;
    ctx.fillRect(L, ty, R - L, 1);
  };

  /* ---------- header: the business and the shift ---------- */
  {
    const t = y;
    const where = [r.date, r.hours].join(" · ");
    ops.push((ctx) => {
      const size = 44;
      if (logo) cover(ctx, logo, G, t, size, size, rSm);
      else {
        const g = ctx.createLinearGradient(0, t, 0, t + size);
        g.addColorStop(0, "#3a3a3a");
        g.addColorStop(1, "#0e0e0e");
        ctx.fillStyle = accent === "#0a0a0a" ? g : accent;
        rr(ctx, G, t, size, size, rSm);
        ctx.fill();
        ctx.textBaseline = "middle";
        text(ctx, initials(r.business.name), G + size / 2, t + size / 2 + 0.5, font(16, 500), onAccent, "center");
        ctx.textBaseline = "top";
      }
      text(ctx, fit(r.name, font(16, 500), W - G * 2 - 60), G + size + 12, t + 3, font(16, 500), ink);
      text(ctx, fit(where, font(13), W - G * 2 - 60), G + size + 12, t + 25, font(13), ink2);
    });
    y += 44 + 14;
  }

  /* ---------- the sentence ---------- */
  {
    const t = y;
    const f = font(26, 500);
    const sales = `${r.sales.count} ${r.sales.count === 1 ? "sale" : "sales"}`;
    const sellingMethods = r.methods.filter((method) => method.count);
    const only = sellingMethods.length === 1 ? ` ${sellingMethods[0].kind === "cash" ? "in cash" : `by ${sellingMethods[0].name}`}` : "";
    const parts = [
      { text: `${fmt(r.sales.total)} in sales `, color: ink },
      { text: `from ${sales}${only}${r.place ? ` at ${r.place}` : ""}${r.closed ? "." : " so far."}`, color: ink3 },
    ];
    const lines = wrap(parts, f, W - G * 2);
    ops.push((ctx) => {
      ctx.font = f;
      lines.forEach((ln, i) =>
        ln.forEach((w) => {
          ctx.fillStyle = w.color;
          ctx.fillText(w.w, G + w.x, t + i * 30);
        }),
      );
    });
    y += lines.length * 30 + 16;
  }

  /* ---------- the drawer: the one black card ---------- */
  {
    const t = y;
    const h = 104;
    const counted = r.cash.counted;
    const diff = r.cash.difference;
    ops.push((ctx) => {
      const g = ctx.createRadialGradient(G, t, 0, G, t, CARD * 1.2);
      if (accent === "#0a0a0a") {
        g.addColorStop(0, "#333333");
        g.addColorStop(0.45, "#111111");
        g.addColorStop(1, "#050505");
        ctx.fillStyle = g;
      } else ctx.fillStyle = accent;
      rr(ctx, G, t, CARD, h, rLg);
      ctx.fill();
      const soft = onAccent === "#ffffff" ? "rgba(255,255,255,0.62)" : "rgba(0,0,0,0.55)";
      text(ctx, counted !== undefined ? "Cash on hand" : "Expected in the drawer", L, t + 14, font(14), soft);
      text(ctx, fmt(counted ?? r.cash.expected), L, t + 34, font(36, 500), onAccent);
      if (counted !== undefined && diff !== undefined) {
        dot(ctx, L, t + 86, diff === 0 ? success : dangerDot);
        text(
          ctx,
          diff === 0 ? `Matches the ${fmt(r.cash.expected)} expected` : `${differenceText(diff, fmt)} of the ${fmt(r.cash.expected)} expected`,
          L + 16,
          t + 78,
          font(14),
          onAccent,
        );
      } else text(ctx, `Float ${fmt(r.cash.float)} plus cash sales, less till expenses`, L, t + 78, font(14), soft);
    });
    y += h + 12;
  }

  /* ---------- three numbers ---------- */
  {
    const t = y;
    const avg = r.sales.count ? Math.round(r.sales.total / r.sales.count) : 0;
    const items = r.sold.reduce((n, s) => n + s.quantity, 0);
    const tiles = [
      { label: "Items sold", value: String(round(items)), note: `${r.sold.length} ${r.sold.length === 1 ? "kind" : "kinds"}` },
      { label: "Average sale", value: fmt(avg), note: r.peak && r.sales.count > 1 ? `Busiest at ${r.peak.hour}` : "per sale" },
      { label: "Expenses", value: fmt(r.tillExpenses + r.pocketExpenses + r.otherExpenses), note: `${r.expenses.length} logged` },
    ];
    const gap = 10;
    const tw = (CARD - gap * 2) / 3;
    const h = 64;
    ops.push((ctx) => {
      tiles.forEach((tile, i) => {
        const x = G + i * (tw + gap);
        text(ctx, tile.label, x, t, font(13), ink2);
        const vf = font(22, 500);
        let size = 22;
        while (size > 15 && width(tile.value, font(size, 500)) > tw - 32) size--;
        text(ctx, tile.value, x, t + 20, size === 22 ? vf : font(size, 500), tile.label === "Expenses" ? danger : ink);
        text(ctx, fit(tile.note, font(12.5), tw - 16), x, t + 48, font(12.5), ink3);
      });
    });
    y += h + 12;
  }

  /* ---------- who worked ---------- */
  for (const [part, group] of sections(people, () => 44, 8)) {
    const row = 44;
    card(group.length * row - 8, (ctx, top) => {
      group.forEach((p, i) => {
        const ty = top + i * row;
        if (i) divider(ctx, ty - 8);
        avatar(ctx, p, imagesFor.get(ctx)?.get(r.faces[p]) ?? null, L, ty, 32);
        const role = r.roles[p];
        text(ctx, fit(p, font(15, 500), R - L - 52), L + 50, role ? ty : ty + 9, font(15, 500), ink);
        if (role) text(ctx, role, L + 50, ty + 20, font(13.5), ink2);
      });
    }, part ? "On shift · continued" : "On shift", r.place ? undefined : r.hours, group.map((p) => r.faces[p]));
  }

  /* ---------- what sold ---------- */
  for (const [part, group] of sections(sold, () => 64, 12)) {
    const row = 64;
    card(group.length * row - 12, (ctx, top) => {
      group.forEach((s, i) => {
        const ty = top + i * row;
        if (i) divider(ctx, ty - 12);
        const size = 48;
        itemPreview(ctx, s, L, ty, size);
        const money = fmt(s.revenue);
        const mw = width(money, font(15, 500));
        text(ctx, fit(s.name, font(15, 500), R - L - size - 30 - mw), L + size + 14, ty + 6, font(15, 500), ink);
        text(ctx, `${round(s.quantity)} sold`, L + size + 14, ty + 28, font(13.5), ink2);
        text(ctx, money, R, ty + 6, font(15, 500), ink, "right");
      });
    }, part ? "What sold · continued" : "What sold", part ? undefined : `${r.sold.reduce((n, s) => n + s.quantity, 0)} items`, group.map((s) => s.image));
  }

  /* ---------- how they paid ---------- */
  // One way of paying needs no card: the sentence already has the total.
  if (r.methods.length > 1 || r.methods.some((method) => method.expenses)) {
    const row = 74;
    const total = r.methods.reduce((n, x) => n + x.amount, 0) || 1;
    for (const [part, group] of sections(r.methods, () => row, 10)) card(group.length * row - 10, (ctx, top) => {
      group.forEach((x, i) => {
        const ty = top + i * row;
        const count = `${x.count} ${x.count === 1 ? "sale" : "sales"}`;
        text(ctx, fit(x.name, font(15, 500), R - L - width(count, font(13)) - 12), L, ty, font(15, 500), ink);
        text(ctx, count, R, ty, font(13), ink2, "right");
        const { sale, deduction, result } = paymentAmounts(x, fmt);
        let size = 16;
        while (size > 10 && width(sale + deduction + result, font(size, 600)) > R - L) size--;
        const f = font(size, 500);
        const expenseX = L + width(sale, f);
        text(ctx, sale, L, ty + 22, f, ink);
        text(ctx, deduction, expenseX, ty + 22, f, danger);
        text(ctx, result, expenseX + width(deduction, f), ty + 22, font(size, 600), ink);
        bar(ctx, L, ty + 48, R - L, x.amount / total);
      });
    }, part ? "By payment · continued" : "By payment");
  }

  /* ---------- stock ---------- */
  // Each item: what's left, how it started and moved, then any hand-made changes.
  const stockNotes = (s: ShiftReport["stock"][number]) => {
    const shown = s.changes.length > 6 ? s.changes.slice(0, 5) : s.changes;
    const more = s.changes.length - shown.length;
    return [...(s.origin ? [s.origin] : []), ...shown, ...(more ? [`${more} more changes`] : [])];
  };
  const stockOff = (s: ShiftReport["stock"][number]) => s.counted !== undefined ? round(s.counted - s.expected) : 0;
  const stockRowHeight = (s: ShiftReport["stock"][number]) => 52 + stockNotes(s).length * 19 + (stockOff(s) ? 18 : 0);
  for (const [part, group] of sections(r.stock, stockRowHeight, 10)) {
    const heights = group.map(stockRowHeight);
    card(heights.reduce((a, b) => a + b, 0) - 10, (ctx, top) => {
      let ty = top;
      group.forEach((s, i) => {
        const start = L + 44;
        const left = s.counted ?? s.expected;
        const off = stockOff(s);
        if (i) divider(ctx, ty - 10);
        itemPreview(ctx, s, L, ty, 34);
        text(ctx, fit(s.name, font(15, 500), 196), start, ty, font(15, 500), ink);
        text(ctx, `${unitText(left, s.unit)} left`, R, ty + 1, font(14), ink2, "right");
        text(ctx, fit(stockRowText(s), font(12.5), R - start), start, ty + 23, font(12.5), ink2);
        let ly = ty + 43;
        for (const note of stockNotes(s)) {
          text(ctx, fit(note, font(12.5), R - start), start, ly, font(12.5), ink2);
          ly += 19;
        }
        if (off) {
          dot(ctx, start, ly + 7, dangerDot);
          text(
            ctx,
            off < 0 ? `${unitText(-off, s.unit)} missing` : `${unitText(off, s.unit)} more than expected`,
            start + 16,
            ly,
            font(13.5),
            off < 0 ? danger : ink2,
          );
        }
        ty += heights[i];
      });
    }, part ? "Stock · continued" : "Stock", undefined, group.map((s) => s.image));
  }

  /* ---------- the drawer, step by step ---------- */
  {
    const steps: { label: string; value: string; strong?: boolean }[] = [
      { label: "Float", value: fmt(r.cash.float) },
      { label: "Cash sales", value: "+ " + fmt(r.cash.sales) },
      ...(r.cash.expenses ? [{ label: "Paid from the till", value: "− " + fmt(r.cash.expenses) }] : []),
      { label: "Expected", value: fmt(r.cash.expected), strong: true },
      ...(r.cash.counted !== undefined ? [{ label: "Counted", value: fmt(r.cash.counted), strong: true }] : []),
    ];
    const coins = countRows(r.cash.count).map((c) => `${fmt(c.value)} × ${c.qty}`).join("   ");
    const coinLines = coins ? wrap([{ text: coins, color: ink2 }], font(13.5), R - L) : [];
    const row = 32;
    card(steps.length * row - 12 + (coinLines.length ? 18 + coinLines.length * 20 : 0), (ctx, top) => {
      steps.forEach((s, i) => {
        const ty = top + i * row;
        if (s.label === "Expected") divider(ctx, ty - 11);
        const f = font(15, s.strong ? 500 : 400);
        text(ctx, s.label, L, ty, f, s.strong ? ink : ink2);
        text(ctx, s.value, R, ty, f, s.label === "Paid from the till" ? danger : ink, "right");
      });
      const ct = top + steps.length * row + 6;
      ctx.font = font(13.5);
      coinLines.forEach((ln, i) =>
        ln.forEach((w) => {
          ctx.fillStyle = ink2;
          ctx.fillText(w.w, L + w.x, ct + i * 20);
        }),
      );
    }, "Cash drawer");
  }

  if (r.floatAdditions?.length) {
    const row = 58;
    for (const [part, additions] of sections(r.floatAdditions, () => row, 14)) card(additions.length * row - 14, (ctx, top) => {
      additions.forEach((entry, i) => {
        const ty = top + i * row;
        if (i) divider(ctx, ty - 14);
        const amount = fmt(entry.amount);
        text(ctx, fit(floatSourceLabel(entry), font(15, 500), R - L - width(amount, font(15, 500)) - 16), L, ty, font(15, 500), ink);
        text(ctx, fit(`${entry.time}${entry.by ? ` · recorded by ${entry.by}` : ""}`, font(13.5), R - L), L, ty + 22, font(13.5), ink2);
        text(ctx, fmt(entry.amount), R, ty, font(15, 500), ink, "right");
      });
    }, part ? "Cash added · continued" : "Cash added", "included in float");
  }

  /* ---------- expenses ---------- */
  if (r.expenses.length) {
    const row = 58;
    for (const [part, expenses] of sections(r.expenses, () => row, 14)) card(expenses.length * row - 14, (ctx, top) => {
      expenses.forEach((e, i) => {
        const ty = top + i * row;
        if (i) divider(ctx, ty - 14);
        const amount = fmt(e.amount);
        text(ctx, fit(e.label, font(15, 500), R - L - width(amount, font(15, 500)) - 16), L, ty, font(15, 500), ink);
        text(ctx, expenseSourceLabel(e), L, ty + 22, font(13.5), ink2);
        text(ctx, amount, R, ty, font(15, 500), danger, "right");
      });
    }, part ? "Expenses · continued" : "Expenses");
  }

  /* ---------- pay back ---------- */
  if (r.payBack.length) {
    const row = 52;
    for (const [part, group] of sections(r.payBack, () => row, 8)) card(group.length * row - 8, (ctx, top) => {
      group.forEach((p, i) => {
        const ty = top + i * row;
        if (i) divider(ctx, ty - 8);
        avatar(ctx, p.name, imagesFor.get(ctx)?.get(r.faces[p.name]) ?? null, L, ty, 36);
        text(ctx, p.name, L + 50, ty + 9, font(15, 500), ink);
        text(ctx, fmt(p.amount), R, ty + 9, font(15, 500), ink, "right");
      });
    }, part ? "Pay back · continued" : "Pay back", "paid from their pocket", group.map((p) => r.faces[p.name]));
  }

  pages.push({ ops, sources });
  // The packing/prep list always starts on its own page, separate from cash and stock counts.
  if (r.closingNeeds?.length) {
    pageLabel = "Needed for next shift";
    sources = new Set();
    ops = [(ctx) => {
      text(ctx, "Needed for next shift", G, 26, font(25, 600), ink);
      text(ctx, fit(r.name, font(14), CARD), G, 66, font(14), ink2);
      text(ctx, r.date, G, 88, font(13), ink2);
    }];
    y = 122;
    const groups = new Map<string, NonNullable<ShiftReport["closingNeeds"]>>();
    for (const item of r.closingNeeds) {
      const items = groups.get(item.group) ?? [];
      items.push(item);
      groups.set(item.group, items);
    }
    for (const [group, items] of groups) {
      const rows = items.map((item) => {
        const amount = closingNeedLabel(item);
        const lines = wrapReportText(item.name, (s) => width(s, font(16, 500)), CARD - P * 2 - width(amount, font(15)) - 24);
        return { amount, lines, height: Math.max(44, lines.length * 22 + 18) };
      });
      // Plan bounded cards before drawing, so every name and quantity survives long lists.
      for (const [part, block] of sections(rows, (row) => row.height, 14)) {
        const height = block.reduce((sum, row) => sum + row.height, 0);
        card(height - 14, (ctx, top) => {
          let ty = top;
          for (const row of block) {
            row.lines.forEach((name, i) => text(ctx, name, L, ty + i * 22, font(16, 500), ink));
            text(ctx, row.amount, R, ty + 1, font(15), ink2, "right");
            ty += row.height;
          }
        }, fit(part ? `${group} · continued` : group, font(18, 500), CARD - P * 2));
      }
    }
    pages.push({ ops, sources, label: pageLabel });
  }
  return {
    count: pages.length,
    label: (page) => pages[page]?.label ?? `Shift report · ${page + 1} of ${pages.length}`,
    async render(page, signal) {
      signal?.throwIfAborted();
      const plan = pages[page];
      if (!plan) throw Error("That report page is unavailable.");
      const photos = await Promise.all([...plan.sources].map(async (src) => [src, await loadImage(src)] as const));
      signal?.throwIfAborted();
      const c = document.createElement("canvas");
      c.width = W * REPORT_EXPORT_SCALE;
      c.height = REPORT_PAGE_HEIGHT * REPORT_EXPORT_SCALE;
      const ctx = c.getContext("2d")!;
      ctx.scale(REPORT_EXPORT_SCALE, REPORT_EXPORT_SCALE);
      ctx.imageSmoothingQuality = "high";
      imagesFor.set(ctx, new Map(photos));
      ctx.fillStyle = canvasBg;
      ctx.fillRect(0, 0, W, REPORT_PAGE_HEIGHT);
      ctx.textBaseline = "top";
      for (const op of plan.ops) op(ctx);
      text(ctx, fit(r.business.name, font(12.5), CARD), W / 2, REPORT_PAGE_HEIGHT - 64, font(12.5), ink3, "center");
      drawShareBrand(ctx, brandIcon, REPORT_PAGE_HEIGHT - 40, family, ink2);
      text(ctx, `Page ${page + 1} of ${pages.length + extraPages}`, R, REPORT_PAGE_HEIGHT - 34, font(12), ink3, "right");
      try {
        return await new Promise<Blob>((resolve, reject) => c.toBlob((b) => b ? resolve(b) : reject(Error("Couldn't draw the report.")), "image/png"));
      } finally {
        imagesFor.delete(ctx);
        c.width = c.height = 0;
      }
    },
  };
}

/** Draw the filtered leaderboard with the POP POS podium and all ranked rows. */
export async function leaderboardImage(report: LeaderboardShare): Promise<Blob> {
  const css = getComputedStyle(document.documentElement);
  const color = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const family = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
  const palette = leaderboardColors;
  const sources = [...new Set(report.rows.flatMap((row) => row.photo ? [row.photo] : []))];
  const [logo, icon, brandIcon, crown, photos] = await Promise.all([
    report.business.logo ? loadImage(report.business.logo) : null,
    report.icon ? loadImage(report.icon) : null,
    loadImage(BRAND_ICON),
    loadImage(leaderboardCrown),
    Promise.all(sources.map(async (source) => [source, await loadImage(source)] as const)),
    document.fonts?.ready,
  ]);
  const portraits = new Map(photos);
  const top = report.rows.slice(0, 3);
  const remaining = report.rows.slice(3);
  const listTop = top.length > 1 ? 535 : 411;
  const rowHeight = 66;
  const end = listTop + remaining.length * rowHeight;
  const brandTop = end + 18;
  const height = brandTop + BRAND_SIZE + G;
  // Bound the canvas on tall boards while keeping every rank in the PNG.
  const scale = Math.min(2, 8192 / height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(W * scale);
  canvas.height = Math.ceil(height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw Error("Couldn't draw the leaderboard.");
  const ctx = context;
  ctx.scale(scale, scale);
  ctx.textBaseline = "middle";

  function box(x: number, y: number, w: number, h: number, r: number, fill: string) {
    ctx.fillStyle = fill;
    rr(ctx, x, y, w, h, r);
    ctx.fill();
  }

  function text(value: string, x: number, y: number, size: number, weight: number, fill: string, max = CARD, align: CanvasTextAlign = "left") {
    ctx.font = `${weight} ${size}px ${family}`;
    ctx.fillStyle = fill;
    ctx.textAlign = align;
    if (ctx.measureText(value).width > max) {
      const chars = Array.from(value);
      while (chars.length && ctx.measureText(chars.join("") + "…").width > max) chars.pop();
      value = chars.join("") + "…";
    }
    ctx.fillText(value, x, y);
  }

  function glow(x: number, y: number, width: number, height: number, color: string) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(width, height);
    const light = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    light.addColorStop(0, color);
    light.addColorStop(1, "transparent");
    ctx.fillStyle = light;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }

  function drawPortrait(row: LeaderboardShare["rows"][number], x: number, y: number, size: number, ring?: string) {
    const stroke = ring ? Math.round(size * 0.04) : 0;
    if (ring) drawAvatar(ctx, null, x - stroke, y - stroke, size + stroke * 2, ring);
    const photo = row.photo ? portraits.get(row.photo) : null;
    drawAvatar(ctx, photo ?? null, x, y, size, "#2a3e64");
    if (!photo) {
      if (icon) {
        const glyph = Math.round(size * 0.46);
        const inset = (size - glyph) / 2;
        ctx.drawImage(icon, x + inset, y + inset, glyph, glyph);
      } else {
        text(initials(row.name), x + size / 2, y + size / 2, size * 0.32, 600, palette.ink, size - 6, "center");
      }
    }
  }

  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, W, height);
  glow(W / 2, 0, W * 0.72, 196, "#244992");

  if (logo) {
    cover(ctx, logo, G, 22, 38, 38, 10);
  } else {
    box(G, 22, 38, 38, 10, color("--accent", "#0a0a0a"));
    text(initials(report.business.name), G + 19, 41, 14, 600, color("--on-accent", "#fff"), 32, "center");
  }
  text(report.business.name, G + 50, 41, 17, 600, palette.ink, CARD - 50);
  text(`${report.category} leaderboard`, W / 2, 93, 33, 650, palette.ink, CARD, "center");
  text(`${report.period} · ${report.ranking}`, W / 2, 126, 15, 500, palette.muted, CARD, "center");

  const centers = top.length === 2 ? [W * 0.68, W * 0.32] : [W / 2, W / 6 + 8, W * 5 / 6 - 8];
  const winner = centers[0];
  glow(winner, 233, 141, 113, "#2761af");
  glow(winner, 321, 77, 182, palette.halo);

  top.forEach((row, i) => {
    const first = i === 0;
    const center = centers[i];
    const face = first ? 106 : 80;
    const portraitTop = first ? 188 : 330;
    const ring = [palette.first, palette.second, palette.third][i];
    const badgeSize = first ? 30 : 24;
    const portraitLeft = center - face / 2;
    drawPortrait(row, portraitLeft, portraitTop, face, ring);

    if (first && crown) {
      const width = 56;
      const height = width * crown.height / crown.width;
      ctx.drawImage(crown, center - width / 2, portraitTop - height + 4, width, height);
    }

    const badgeLeft = portraitLeft + face - badgeSize * 0.65;
    const badgeTop = portraitTop + 2;
    box(badgeLeft - 1.5, badgeTop - 1.5, badgeSize + 3, badgeSize + 3, badgeSize, ring);
    box(badgeLeft, badgeTop, badgeSize, badgeSize, badgeSize, first ? "#2c5498" : "#2e3d5e");
    text(String(i + 1), badgeLeft + badgeSize / 2, badgeTop + badgeSize / 2, first ? 17 : 14, 650, palette.ink, badgeSize, "center");

    const width = top.length === 1 ? 260 : 150;
    const labelTop = portraitTop + face + 19;
    text(row.name, center, labelTop, first ? 20 : 17, 600, palette.ink, width, "center");
    text(row.score, center, labelTop + 24, first ? 24 : 19, 700, palette.ink, width, "center");
    row.details.forEach((detail, j) => text(detail, center, labelTop + 45 + j * 17, 13, 500, palette.muted, width, "center"));
  });

  remaining.forEach((row, i) => {
    const y = listTop + i * rowHeight;
    box(G, y, CARD, rowHeight - 7, 16, palette.surface);
    text(String(i + 4), G + 23, y + 29, 16, 600, palette.muted, 32, "center");
    drawPortrait(row, G + 43, y + 12, 36);
    const nameX = G + 90;
    ctx.font = `650 16px ${family}`;
    const scoreWidth = Math.min(155, ctx.measureText(row.score).width);
    text(row.name, nameX, y + 20, 16, 600, palette.ink, R - nameX - scoreWidth - 12);
    text(row.score, R, y + 20, 16, 650, palette.ink, 155, "right");
    text(row.details.join(" · "), nameX, y + 41, 13, 400, palette.muted, R - nameX);
  });
  drawShareBrand(ctx, brandIcon, brandTop, family, palette.muted);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(Error("Couldn't draw the leaderboard.")), "image/png");
  });
}
