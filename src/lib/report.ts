import { APP_NAME } from "./app-brand";
import { closingNeedLabel } from "./closing-needs";
import { itemPhotos } from "./item-photos";
import { joinLink } from "./join-link";
import { countRows, type CashCount } from "./cash";
import { shiftTotals, stockActivity } from "./domain";
import { carriedFromName, stockChangeLines, stockSummaryText } from "./stock-activity";
import { brandShareText } from "./share-brand";
import { shiftName } from "./shift-name";
import { round, stockModel, unitText } from "./stock";
import { dayOf, seatsOpen, shiftRoleNames } from "./team";
import type { Booking, Business, CashFloatAddition, ClosingNeed, Expense, Product, Sale, Shift } from "./types";

export interface StockRow {
  id: string;
  name: string;
  unit: string;
  image?: string;
  start: number;
  /** Brought in, taken out, and the net change from totals set by hand during the shift. */
  added: number;
  removed: number;
  adjusted: number;
  /** Hand-made changes, one line each, like "2:30 PM · +10 added · Ana". */
  changes: string[];
  /** Where it started, like "Carried over from Night market • Dec 3 • Shift 1". */
  origin?: string;
  used: number;
  /** What should be left after the sales. */
  expected: number;
  /** What was counted at closing, when it was. */
  counted?: number;
}

/** Everything a shift's end-of-day message says, worked out once for the text and the image. */
export interface ShiftReport {
  business: { name: string; logo?: string; brand?: string };
  currency: string;
  name: string;
  date: string;
  hours: string;
  place?: string;
  people: string[];
  /** What each person did on the shift, like "Cashier", by name. */
  roles: Record<string, string>;
  /** Profile photos, by person's name. */
  faces: Record<string, string>;
  /** Biggest hour of sales, like "3 PM". */
  peak?: { hour: string; total: number };
  /** Sales total per hour of the shift, oldest first. */
  hourly: { label: string; total: number }[];
  closed: boolean;
  sales: { total: number; count: number; reversed: number; discounts: number };
  methods: { name: string; kind: string; amount: number; count: number; expenses: number }[];
  sold: { productId: string; name: string; quantity: number; revenue: number; image?: string }[];
  stock: StockRow[];
  closingNeeds?: ClosingNeed[];
  expenses: Expense[];
  tillExpenses: number;
  pocketExpenses: number;
  otherExpenses: number;
  floatAdditions?: (CashFloatAddition & { time: string })[];
  cash: {
    float: number;
    floatCount?: CashCount;
    sales: number;
    expenses: number;
    expected: number;
    counted?: number;
    count?: CashCount;
    difference?: number;
  };
  /** Pocket expenses owed back, by who paid. */
  payBack: { name: string; amount: number }[];
}

export function shiftReport(
  shift: Shift,
  allSales: Sale[],
  allExpenses: Expense[],
  business: Business,
  booking?: Booking,
  /** The menu to find item photos in, and each team member's current name and photo, by member id. */
  extra: { menu?: Product[]; faces?: Record<string, string>; names?: Record<string, string>; bookings?: Booking[] } = {},
): ShiftReport {
  const currency = shift.settings?.currency ?? business.currency;
  const sales = allSales.filter((s) => s.shiftId === shift.id);
  const expenses = allExpenses
    .filter((e) => e.shiftId === shift.id && !e.voidedAt)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const totals = shiftTotals(shift, sales, expenses);
  const zone = business.timeZone;
  const day = new Intl.DateTimeFormat("en", { timeZone: zone, weekday: "short", month: "short", day: "numeric" });
  const time = new Intl.DateTimeFormat("en", { timeZone: zone, hour: "numeric", minute: "2-digit" });

  const sold = new Map<string, ShiftReport["sold"][number]>();
  const photos = itemPhotos(shift.menu, extra.menu ?? []);
  const hourly = new Map<number, number>();
  const hourOf = new Intl.DateTimeFormat("en", { timeZone: zone, hour: "numeric", hourCycle: "h23" });
  for (const sale of sales) {
    if (sale.reversedAt) continue;
    const h = Number(hourOf.format(new Date(sale.createdAt)));
    hourly.set(h, (hourly.get(h) ?? 0) + sale.total);
    for (const line of sale.lines) {
      const row = sold.get(line.productId) ?? {
        productId: line.productId,
        name: line.name,
        quantity: 0,
        revenue: 0,
        ...(photos.get(line.productId) ? { image: photos.get(line.productId) } : {}),
      };
      row.quantity += line.quantity;
      row.revenue += line.quantity * line.unitPrice;
      sold.set(line.productId, row);
    }
  }
  const label = (h: number) => (h % 12 || 12) + (h < 12 ? " AM" : " PM");
  const hourKeys = [...hourly.keys()].sort((a, b) => a - b);
  const hours = hourKeys.length
    ? Array.from({ length: hourKeys[hourKeys.length - 1] - hourKeys[0] + 1 }, (_, i) => {
        const h = hourKeys[0] + i;
        return { label: label(h), total: hourly.get(h) ?? 0 };
      })
    : [];
  const top = hours.reduce<{ label: string; total: number } | undefined>((a, b) => (!a || b.total > a.total ? b : a), undefined);

  const { items } = stockModel(shift.settings.stockItems, shift.menu);
  const replay = stockActivity(shift, sales);
  const stock: StockRow[] = Object.keys(replay.left).map((id) => {
    const item = items.find((i) => i.id === id);
    const image = photos.get(id);
    const unit = item?.unit ?? "piece";
    const summary = replay.summary[id];
    const used = shift.usedStock?.[id] ?? round(replay.used[id] ?? 0);
    const origin = replay.entries[id]?.[0];
    return {
      id,
      name: item?.name ?? "Stock item",
      unit,
      ...(image ? { image } : {}),
      start: summary.start,
      added: summary.added,
      removed: summary.removed,
      adjusted: summary.adjusted,
      changes: stockChangeLines(replay.entries[id] ?? [], unit, time),
      ...(origin?.kind === "start" && origin.origin === "carried"
        ? { origin: `Carried over from ${carriedFromName(shift, { business, bookings: extra.bookings })}` } : {}),
      used,
      expected: round(replay.left[id]),
      ...(shift.closingStock?.[id] !== undefined ? { counted: shift.closingStock[id] } : {}),
    };
  });

  const owed = new Map<string, { name: string; amount: number }>();
  for (const expense of expenses) {
    if (expense.source !== "pocket") continue;
    const member = expense.deduction;
    const name = (member && extra.names?.[member.id]) || member?.name || expense.by || "Staff";
    const id = member?.id ?? name;
    owed.set(id, { name, amount: (owed.get(id)?.amount ?? 0) + expense.amount });
  }
  for (const addition of shift.floatAdditions ?? []) {
    if (addition.source !== "pocket") continue;
    const { id, name: saved } = addition.deduction;
    const name = extra.names?.[id] || saved;
    owed.set(id, { name, amount: (owed.get(id)?.amount ?? 0) + addition.amount });
  }

  const nameOf = (s: { memberId: string; name: string }) => extra.names?.[s.memberId] || s.name;
  const staff = booking?.staff.map(nameOf).filter(Boolean) ?? [];
  const people = staff.length ? staff : shift.openedBy ? [shift.openedBy] : [];
  const place = booking
    ? [booking.place?.name, booking.event?.name].filter(Boolean).join(" · ") || undefined
    : undefined;

  return {
    business: { name: business.name, logo: business.settings.logo, brand: business.settings.brand },
    currency,
    name: shiftName(booking ?? shift, { business, bookings: extra.bookings }),
    date: day.format(new Date(shift.openedAt)),
    hours:
      time.format(new Date(shift.openedAt)) +
      " – " +
      (shift.closedAt ? time.format(new Date(shift.closedAt)) : "now"),
    place,
    people,
    roles: Object.fromEntries((booking?.staff ?? []).map((s) => [nameOf(s), shiftRoleNames[s.role] ?? s.role])),
    faces: Object.fromEntries(
      [
        ...Object.entries(extra.names ?? {}).map(([id, name]) => [name, extra.faces?.[id]] as const),
        ...(booking?.staff ?? []).map((s) => [nameOf(s), extra.faces?.[s.memberId]] as const),
      ].filter((x): x is readonly [string, string] => Boolean(x[1])),
    ),
    hourly: hours,
    ...(top ? { peak: { hour: top.label, total: top.total } } : {}),
    closed: Boolean(shift.closedAt),
    sales: {
      total: totals.total,
      count: totals.count,
      reversed: totals.reversed,
      discounts: totals.discounts,
    },
    methods: totals.methods.filter((m) => m.count || m.expenses).map(({ name, kind, amount, count, expenses }) => ({ name, kind, amount, count, expenses })),
    sold: [...sold.values()].sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue),
    stock,
    ...(shift.closingNeeds?.length ? { closingNeeds: shift.closingNeeds } : {}),
    expenses,
    tillExpenses: totals.tillExpenses,
    pocketExpenses: totals.pocketExpenses,
    otherExpenses: totals.otherExpenses,
    ...(shift.floatAdditions?.length ? { floatAdditions: shift.floatAdditions.map((entry) => ({ ...entry, time: time.format(new Date(entry.createdAt)) })) } : {}),
    cash: {
      float: shift.openingCash,
      ...(shift.openingCount ? { floatCount: shift.openingCount } : {}),
      sales: totals.cash,
      expenses: totals.cashExpenses,
      expected: totals.expectedCash,
      ...(shift.countedCash !== undefined ? { counted: shift.countedCash } : {}),
      ...(shift.closingCount ? { count: shift.closingCount } : {}),
      ...(shift.difference !== undefined ? { difference: shift.difference } : {}),
    },
    payBack: [...owed.values()],
  };
}

type Format = (minor: number) => string;

export function expenseSourceLabel(expense: Omit<Expense, "shiftId">) {
  if (expense.source === "pocket") return `Paid by ${expense.deduction?.name ?? (expense.by || "staff")}`;
  if (expense.source === "other") return "Other";
  return expense.deduction ? `From till · ${expense.deduction.name}` : "From the till";
}

export function floatSourceLabel(addition: CashFloatAddition) {
  return `${addition.source === "pocket" ? "From team" : "From till"} · ${addition.deduction.name}`;
}

export function differenceText(value: number, fmt: Format) {
  return value === 0 ? "matches" : `${fmt(Math.abs(value))} ${value < 0 ? "short" : "over"}`;
}

export function countText(count: CashCount | undefined, fmt: Format) {
  return countRows(count)
    .map((r) => `${fmt(r.value)} × ${r.qty}`)
    .join(", ");
}

/** Format the same payment equation for the till, its detail sheet, and exports. */
export function paymentAmounts(method: { amount: number; expenses: number }, fmt: Format) {
  const net = method.amount - method.expenses;
  const total = net < 0 ? "−" + fmt(-net) : fmt(net);
  return {
    sale: fmt(method.amount),
    deduction: " − " + fmt(method.expenses),
    total,
    result: " = " + total,
  };
}

type ReportLine = string | { lead: string; expense: string; tail?: string };

export function reportLines(r: ShiftReport, fmt: Format): ReportLine[] {
  const out: ReportLine[] = [];
  out.push(r.name);
  out.push([r.date, r.hours].join(" · "));
  if (r.place) out.push(r.place);
  if (r.people.length) out.push(r.people.map((p) => (r.roles[p] ? `${p} (${r.roles[p]})` : p)).join(", "));
  out.push("");
  out.push(`SALES ${fmt(r.sales.total)} (${r.sales.count} ${r.sales.count === 1 ? "sale" : "sales"})`);
  for (const m of r.methods) {
    const { sale, deduction, result } = paymentAmounts(m, fmt);
    out.push({ lead: m.name + " " + sale, expense: deduction, tail: result });
  }
  if (r.sales.discounts) out.push(`Discounts given ${fmt(r.sales.discounts)}`);
  if (r.sales.reversed) out.push(`${r.sales.reversed} reversed`);
  if (r.sold.length) {
    out.push("", "SOLD");
    for (const s of r.sold) out.push(`${s.name} ${s.quantity}`);
  }
  if (r.stock.length) {
    out.push("", "STOCK");
    for (const s of r.stock) {
      const left = s.counted ?? s.expected;
      let line = `${s.name}: ${stockRowText(s)} · ${unitText(left, s.unit)} left`;
      const off = s.counted !== undefined ? round(s.counted - s.expected) : 0;
      if (off) line += ` (${off > 0 ? "+" : ""}${num(off)} vs expected)`;
      out.push(line);
      if (s.origin) out.push(`  ${s.origin}`);
      for (const change of s.changes) out.push(`  ${change}`);
    }
  }
  if (r.closingNeeds?.length) {
    out.push("", "NEEDED FOR NEXT SHIFT");
    for (const item of r.closingNeeds) out.push(`${item.group} · ${item.name}: ${closingNeedLabel(item)}`);
  }
  if (r.expenses.length) {
    out.push("", "EXPENSES");
    for (const expense of r.expenses) {
      const source = expenseSourceLabel(expense);
      out.push({ lead: expense.label + " ", expense: fmt(expense.amount), tail: ` (${source[0].toLowerCase() + source.slice(1)})` });
    }
  }
  if (r.floatAdditions?.length) {
    out.push("", "CASH ADDED (included in float)");
    for (const addition of r.floatAdditions)
      out.push(`${fmt(addition.amount)} · ${floatSourceLabel(addition)} · ${addition.time}${addition.by ? ` · recorded by ${addition.by}` : ""}`);
  }
  out.push("", "CASH");
  out.push(`Float ${fmt(r.cash.float)}`);
  out.push(`+ Cash sales ${fmt(r.cash.sales)}`);
  if (r.cash.expenses) out.push({ lead: "− Till expenses ", expense: fmt(r.cash.expenses) });
  out.push(`= Expected ${fmt(r.cash.expected)}`);
  if (r.cash.counted !== undefined) {
    out.push(`Cash on hand ${fmt(r.cash.counted)}${r.cash.difference !== undefined ? ` (${differenceText(r.cash.difference, fmt)})` : ""}`);
    if (r.cash.count) out.push(countText(r.cash.count, fmt));
  }
  if (r.payBack.length) {
    out.push("");
    for (const p of r.payBack) out.push(`Pay back ${p.name} ${fmt(p.amount)}`);
  }
  out.push("", APP_NAME);
  return out;
}

export function plainReportText(lines: ReportLine[]) {
  return lines.map((line) => typeof line === "string" ? line : line.lead + line.expense + (line.tail ?? "")).join("\n");
}

export function reportText(r: ShiftReport, fmt: Format) {
  return plainReportText(reportLines(r, fmt));
}

/** "Started 20 · +10 added · −3 removed · 12 sold" for one report row. */
export function stockRowText(s: StockRow) {
  return stockSummaryText({ ...s, sold: s.used }, s.unit);
}

function num(n: number) {
  return round(n).toLocaleString("en", { maximumFractionDigits: 3 });
}

/** Group a schedule by place and event, with a direct link for each shift. */
export function scheduleText(
  bookings: Booking[],
  timeZone: string,
  { origin, businessId }: { origin: string; businessId: string },
) {
  const day = new Intl.DateTimeFormat("en", { timeZone, month: "short", day: "numeric" });
  const time = new Intl.DateTimeFormat("en", { timeZone, hour: "numeric", minute: "2-digit" });
  const groups = new Map<string, Map<string, Booking[]>>();
  for (const b of [...bookings].sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
    const name = [b.place?.name, b.event?.name].filter(Boolean).join(" - ") || b.organizer?.name || "Shifts";
    const days = groups.get(name) ?? new Map<string, Booking[]>();
    const date = dayOf(b.startsAt, timeZone);
    days.set(date, [...(days.get(date) ?? []), b]);
    groups.set(name, days);
  }
  const text = [...groups]
    .map(([name, days]) => {
      const lines = [...days.values()].flatMap((shifts) =>
        shifts.map((b) => {
          const starts = new Date(b.startsAt);
          const people = [...new Set(b.staff.map((s) => s.name.split(" ")[0]))].join(", ");
          const label = [day.format(starts), shifts.length > 1 ? time.format(starts) : "", people]
            .filter(Boolean)
            .join(" ");
          return `${label} - ${joinLink(origin, businessId, b.id)}`;
        }),
      );
      return [name, ...lines].join("\n");
    })
    .join("\n\n");
  return brandShareText(text);
}

export function scheduledShiftText(booking: Booking, business: Business, title: string, origin: string, now = Date.now()) {
  const timeZone = business.timeZone;
  const day = new Intl.DateTimeFormat("en", { timeZone, weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const time = new Intl.DateTimeFormat("en", { timeZone, hour: "numeric", minute: "2-digit" });
  const start = new Date(booking.startsAt);
  const end = new Date(booking.endsAt);
  const overnight = dayOf(booking.startsAt, timeZone) !== dayOf(booking.endsAt, timeZone);
  const people = booking.staff.map((person) => person.name).join(", ");
  const open = seatsOpen(booking);
  const venue = [...new Set([booking.place?.name, booking.place?.address].filter(Boolean))].join(" · ");
  const details = [
    `${business.name} — ${title}`,
    overnight
      ? `${day.format(start)} at ${time.format(start)} to ${day.format(end)} at ${time.format(end)}`
      : `${day.format(start)} · ${time.format(start)} to ${time.format(end)}`,
    venue,
    people ? `Working this shift: ${people}` : "",
    open > 0 && end.getTime() > now ? `${open} open ${open === 1 ? "seat" : "seats"}` : "",
  ];
  const link = `View shift: ${joinLink(origin, business.id, booking.id)}`;
  return brandShareText([details.filter(Boolean).join("\n"), link].join("\n\n"));
}
