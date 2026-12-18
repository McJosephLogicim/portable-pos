"use client";

import { useMemo, useState, type ReactNode } from "react";
import { MapPin, Minus, Plus, X } from "lucide-react";
import { amountText, parseMoney } from "@/lib/domain";
import { blocked, type Reason } from "@/lib/reject";
import { bookingTitle, dayOf, shiftRoleNames, shiftTimes, timeOf, type BookingInput } from "@/lib/team";
import type { Booking, Member, Place, ShiftRole } from "@/lib/types";
import { SuggestInput } from "./combobox";
import { LocationPicker } from "./places";
import { andText, plural, RecordGroup } from "./records";
import { PersonPicker, resolveOrganizer, type ScheduleProps } from "./schedule";
import { useShiftFormats } from "./shift-list";
import { Avatar } from "./team";
import { buzz, errorText, Explain, formatMoney, MoneyField, Sheet, usePin } from "./ui";
import styles from "./operations.module.css";

type Part = "time" | "where" | "place" | "people" | "money";

/** What the owner chose to change. Anything left out keeps each shift's own value. */
interface Changes {
  time?: { start: string; end: string };
  where?: { organizer: string; event: string };
  /** null clears the location. */
  place?: Place | null;
  seats?: number;
  add: { member: Member; role: ShiftRole }[];
  off: string[];
  money?: { rent: string; quota: string; incentive: string };
}

/** Shifts that started (or whose till opened early) keep their time, place, event and people. */
export function shiftStarted(b: Booking, tillOpened: boolean, now = Date.now()) {
  return tillOpened || Boolean(b.tillClosed) || Date.parse(b.startsAt) <= now;
}

/** One value shared by every shift, or undefined when they differ. */
function common<T>(list: Booking[], of: (b: Booking) => T) {
  const values = list.map((b) => JSON.stringify(of(b)));
  return values.every((v) => v === values[0]) && list.length ? of(list[0]) : undefined;
}

/**
 * Changes several scheduled shifts at once: time of day, organizer and event, location,
 * people, and money. Each part starts as "keep as is" and opens only when the owner taps
 * Change. Saving shows what will change on which shifts before anything is written.
 */
export function ShiftBulkEditSheet({
  bookings,
  tills,
  props,
  onDone,
  onClose,
}: {
  bookings: Booking[];
  /** Ids of shifts whose till is open or already closed. */
  tills: Set<string>;
  props: ScheduleProps;
  onDone: () => void;
  onClose: () => void;
}) {
  const { state } = props;
  const business = state.business!;
  const zone = business.timeZone;
  const currency = business.currency;
  const organizers = state.organizers ?? [];
  const team = state.team ?? [];
  const f = useShiftFormats(zone);
  const withPin = usePin();
  const [now] = useState(() => Date.now());
  const ahead = bookings.filter((b) => !shiftStarted(b, tills.has(b.id), now));
  const started = bookings.length - ahead.length;
  const [c, setC] = useState<Changes>({ add: [], off: [] });
  const [open, setOpen] = useState<Part[]>([]);
  const [locating, setLocating] = useState(false);
  const [adding, setAdding] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<Changes>) => setC((x) => ({ ...x, ...patch }));
  const money = (v?: number) => (v ? amountText(v, currency).replace(/\.0+$/, "") : "");
  const parse = (v: string) => (v.trim() ? parseMoney(v, currency) : undefined);

  const time = (b: Booking) => f.time.format(new Date(b.startsAt)) + " – " + f.time.format(new Date(b.endsAt));
  const sharedTime = common(ahead, (b) => [timeOf(b.startsAt, zone), timeOf(b.endsAt, zone)]);
  const sharedOrganizer = common(ahead, (b) => b.organizer?.name ?? "");
  const sharedEvent = common(ahead, (b) => b.event?.name ?? "");
  const sharedPlace = common(ahead, (b) => b.place?.name ?? "");
  const sharedSeats = common(ahead, (b) => b.seats);
  const sharedRent = common(bookings, (b) => b.rent ?? 0);
  const sharedQuota = common(bookings, (b) => b.quota);
  const sharedIncentive = common(bookings, (b) => b.incentive);
  const onShifts = useMemo(() => {
    const seen = new Map<string, { memberId: string; name: string; count: number }>();
    for (const b of ahead)
      for (const s of b.staff) {
        const x = seen.get(s.memberId) ?? { memberId: s.memberId, name: s.name, count: 0 };
        x.count++;
        seen.set(s.memberId, x);
      }
    return [...seen.values()];
  }, [ahead]);

  function toggle(part: Part) {
    buzz.tap();
    if (open.includes(part)) {
      setOpen(open.filter((p) => p !== part));
      if (part === "time") set({ time: undefined });
      if (part === "where") set({ where: undefined });
      if (part === "place") set({ place: undefined });
      if (part === "people") set({ seats: undefined, add: [], off: [] });
      if (part === "money") set({ money: undefined });
      return;
    }
    setOpen([...open, part]);
    if (part === "time") set({ time: { start: sharedTime?.[0] ?? "10:00", end: sharedTime?.[1] ?? "20:00" } });
    if (part === "where") set({ where: { organizer: sharedOrganizer ?? "", event: sharedEvent ?? "" } });
    if (part === "place") setLocating(true);
    if (part === "money") set({ money: { rent: money(sharedRent), quota: money(sharedQuota), incentive: money(sharedIncentive) } });
  }

  // The staff each shift would have, so seats never drop below the people on it.
  const staffAfter = (b: Booking) => {
    const kept = b.staff.filter((s) => !c.off.includes(s.memberId));
    const added = c.add
      .filter((a) => !kept.some((s) => s.memberId === a.member.id))
      .map((a) => ({ memberId: a.member.id, name: a.member.name, role: a.role, salary: a.member.rate }));
    return [...kept, ...added];
  };
  const fewestSeats = Math.max(1, ...ahead.map((b) => staffAfter(b).length));

  let next: BookingInput[] = [];
  let problem: Reason = null;
  let tags: ReturnType<typeof resolveOrganizer> | null = null;
  try {
    if (c.where) tags = resolveOrganizer(organizers, c.where);
    const rent = c.money && parse(c.money.rent);
    const quota = c.money && parse(c.money.quota);
    const incentive = c.money && parse(c.money.incentive);
    next = bookings.map((b) => {
      const { sales: _s, expenses: _e, shiftOfDay: _o, hit: _h, tillClosed: _t, rentDue: _r, ...input } = b;
      const out: BookingInput = { ...input };
      if (c.money) {
        if (rent !== undefined) out.rent = rent;
        if (quota !== undefined) out.quota = quota;
        if (incentive !== undefined) out.incentive = incentive;
      }
      if (shiftStarted(b, tills.has(b.id), now)) return out;
      if (c.time) Object.assign(out, shiftTimes(dayOf(b.startsAt, zone), c.time.start, c.time.end, zone));
      if (tags) Object.assign(out, { organizer: tags.organizer, event: tags.event });
      if (c.place !== undefined) out.place = c.place;
      const staff = staffAfter(b);
      out.staff = staff;
      out.seats = Math.max(c.seats ?? b.seats, staff.length);
      return out;
    });
  } catch (e) {
    problem = errorText(e);
  }
  const before = new Map(bookings.map((b) => [b.id, b]));
  const plain = (b: BookingInput | Booking) =>
    JSON.stringify([b.startsAt, b.endsAt, b.place, b.organizer, b.event, b.seats, b.staff, b.rent ?? 0, b.quota, b.incentive]);
  const changed = problem ? [] : next.filter((b) => plain(b) !== plain(before.get(b.id)!));
  const saveBlocked: Reason = problem || (!changed.length && (open.length ? "These are already the values on every shift." : "Tap Change on what should change first."));

  /** One line per change, for the review. */
  const lines: { label: string; value: ReactNode }[] = [];
  if (c.time && changed.some((b) => b.startsAt !== before.get(b.id)!.startsAt || b.endsAt !== before.get(b.id)!.endsAt))
    lines.push({ label: "Time", value: time({ ...ahead[0], ...shiftTimes(dayOf(ahead[0].startsAt, zone), c.time.start, c.time.end, zone) }) });
  if (tags) lines.push({ label: "Event", value: [tags.event?.name, tags.organizer?.name].filter(Boolean).join(" · ") || "None" });
  if (c.place !== undefined) lines.push({ label: "Location", value: c.place?.name ?? "None" });
  if (c.seats !== undefined) lines.push({ label: "People needed", value: String(c.seats) });
  for (const a of c.add) lines.push({ label: "Add", value: `${a.member.name} as ${shiftRoleNames[a.role].toLowerCase()}` });
  for (const id of c.off) lines.push({ label: "Take off", value: onShifts.find((p) => p.memberId === id)?.name ?? "" });
  if (c.money) {
    const each = (v: string) => { const n = parse(v); return n === undefined ? null : formatMoney(n, currency) + " each"; };
    const fields = [
      ["Rent", c.money.rent, (b: Booking) => b.rent ?? 0],
      ["Sales quota", c.money.quota, (b: Booking) => b.quota],
      ["Incentive", c.money.incentive, (b: Booking) => b.incentive],
    ] as const;
    for (const [label, v, of] of fields) {
      const text = each(v);
      if (text && bookings.some((b) => of(b) !== parse(v))) lines.push({ label, value: text });
    }
  }
  // Who sees it: everyone on the changed shifts, before or after.
  const people = [...new Set(changed.flatMap((b) => [...b.staff, ...before.get(b.id)!.staff].map((s) => s.name)))];

  async function save() {
    setBusy(true);
    setError("");
    try {
      const done = await withPin(async (pin) => {
        if (tags && tags.organizers !== organizers) await props.onAction({ action: "organizers", organizers: tags.organizers, pin });
        await props.onAction({ action: "editBookings", bookings: changed, pin });
      });
      if (done) {
        buzz.tick();
        props.onSaved("Changed " + plural(changed.length, "shift"));
        onDone();
      }
    } catch (e) {
      setError(errorText(e));
      buzz.error();
    } finally {
      setBusy(false);
    }
  }

  const aheadOnly: Reason = !ahead.length && "These shifts already started. Only their money can change.";
  const partNote = started > 0 && ahead.length > 0 && (
    <p className="label">Changes the {plural(ahead.length, "shift")} that haven't started.</p>
  );
  const row = (part: Part, title: string, value: string, reason?: Reason) => (
    <button type="button" className="list-row" aria-expanded={open.includes(part)} {...blocked(reason)} onClick={() => toggle(part)}>
      <span className="grow stack">
        <span>{title}</span>
        <span className="label ellipsis">{value}</span>
      </span>
      <span className={"record-end " + (open.includes(part) ? "" : styles.bulkChange)}>{open.includes(part) ? "Keep as is" : "Change"}</span>
    </button>
  );
  const what = plural(bookings.length, "shift");
  return (
    <>
      <Sheet
        title={"Edit " + what}
        onClose={onClose}
        busy={busy}
        help={
          <>
            <p>Tap Change on what should be the same on every shift. Everything else keeps each shift's own value, and each shift keeps its date.</p>
            <p>Shifts that already started keep their time, event, location and people. Their rent, quota and incentive can still change.</p>
            <p>To move a shift to another day, open it on its own.</p>
          </>
        }
        footer={
          <button className="btn block" aria-label={"Review changes to " + what} {...blocked(saveBlocked)} onClick={() => setReviewing(true)}>
            Review changes
          </button>
        }
      >
        {started > 0 && (
          <p className="label">
            {started === bookings.length
              ? `${bookings.length === 1 ? "This shift" : "These shifts"} already started, so only rent, quota and incentive can change.`
              : `${plural(started, "shift")} already started and ${started === 1 ? "keeps its" : "keep their"} time, event, location and people.`}
          </p>
        )}
        <div className="card card-list">
          {row("time", "Time", sharedTime ? time(ahead[0]) : ahead.length ? "Different times" : "Already started", aheadOnly)}
          {open.includes("time") && c.time && (
            <div className={"stack gap-10 " + styles.bulkPart}>
              <div className="grid-2 time-pair">
                <label className="field">
                  <span>Starts</span>
                  <input className="input" type="time" value={c.time.start} onChange={(e) => e.target.value && set({ time: { ...c.time!, start: e.target.value } })} />
                </label>
                <label className="field">
                  <span>Ends</span>
                  <input className="input" type="time" value={c.time.end} onChange={(e) => e.target.value && set({ time: { ...c.time!, end: e.target.value } })} />
                </label>
              </div>
              {c.time.end <= c.time.start && <p className="label">Ends the next morning.</p>}
              {partNote}
            </div>
          )}

          {row(
            "where",
            "Organizer and event",
            sharedOrganizer !== undefined && sharedEvent !== undefined
              ? [sharedEvent, sharedOrganizer].filter(Boolean).join(" · ") || "None yet"
              : ahead.length ? "Different events" : "Already started",
            aheadOnly,
          )}
          {open.includes("where") && c.where && (
            <div className={"stack gap-14 " + styles.bulkPart}>
              <div className="field">
                <span>Organizer</span>
                <SuggestInput
                  label="Organizer"
                  placeholder="Who runs the market"
                  maxLength={80}
                  value={c.where.organizer}
                  newText="New organizer"
                  suggestions={organizers.map((o) => ({ key: o.id, name: o.name }))}
                  onChange={(organizer) => set({ where: { ...c.where!, organizer } })}
                />
              </div>
              <div className="field">
                <span className="field-head">
                  Event
                  <Explain title="Organizers and events">New names are added to your list when you save. Rename or remove them in Settings.</Explain>
                </span>
                <SuggestInput
                  label="Event"
                  placeholder="e.g. Christmas Bazaar"
                  maxLength={80}
                  value={c.where.event}
                  newText="New event"
                  suggestions={(organizers.find((o) => o.name.trim().toLocaleLowerCase() === c.where!.organizer.trim().toLocaleLowerCase())?.events ?? []).map((e) => ({ key: e.id, name: e.name }))}
                  onChange={(event) => set({ where: { ...c.where!, event } })}
                />
              </div>
              {partNote}
            </div>
          )}

          {row("place", "Location", sharedPlace !== undefined ? sharedPlace || "None yet" : ahead.length ? "Different places" : "Already started", aheadOnly)}
          {open.includes("place") && (
            <div className={"stack gap-10 " + styles.bulkPart}>
              <div className={styles.locationRow}>
                <button type="button" className="input place-button" aria-haspopup="dialog" onClick={() => setLocating(true)}>
                  <MapPin size={18} strokeWidth={1.8} />
                  <span className={"grow ellipsis" + (c.place ? "" : " g")}>{c.place ? c.place.name : c.place === null ? "No location" : "Search a venue or address"}</span>
                </button>
                {c.place && (
                  <button type="button" className="round flat" aria-label="Clear location" onClick={() => set({ place: null })}>
                    <X size={16} />
                  </button>
                )}
              </div>
              {partNote}
            </div>
          )}

          {row(
            "people",
            "People",
            ahead.length
              ? (sharedSeats !== undefined ? `${sharedSeats} needed` : "Different numbers needed") +
                  (onShifts.length ? " · " + andText(onShifts.map((p) => p.name), 2) : "")
              : "Already started",
            aheadOnly,
          )}
          {open.includes("people") && (
            <div className={"stack gap-6 " + styles.bulkPart}>
              <div className="list-row">
                <span className="grow stack">
                  <span>People needed</span>
                  <span className="label">{c.seats === undefined ? "Each keeps its own" : "On every shift"}</span>
                </span>
                <div className="stepper" role="group" aria-label="People needed">
                  <button
                    type="button"
                    aria-label="One fewer"
                    {...blocked((c.seats ?? sharedSeats ?? fewestSeats) <= fewestSeats && (fewestSeats > 1 ? `A shift has ${fewestSeats} people on it. Take someone off first.` : "Keep at least one seat."))}
                    onClick={() => set({ seats: (c.seats ?? sharedSeats ?? fewestSeats) - 1 })}
                  >
                    <Minus size={16} />
                  </button>
                  <span aria-live="polite" className="num">{c.seats ?? sharedSeats ?? "–"}</span>
                  <button
                    type="button"
                    aria-label="One more"
                    {...blocked((c.seats ?? sharedSeats ?? fewestSeats) >= 50 && "A shift can have up to 50 seats.")}
                    onClick={() => set({ seats: Math.max(fewestSeats, (c.seats ?? sharedSeats ?? fewestSeats - 1) + 1) })}
                  >
                    <Plus size={16} />
                  </button>
                </div>
              </div>
              {onShifts.map((p) => {
                const off = c.off.includes(p.memberId);
                return (
                  <div className="list-row" key={p.memberId}>
                    <Avatar id={p.memberId} name={p.name} link={false} />
                    <span className="grow stack">
                      <span className={"ellipsis" + (off ? " g" : "")}>{p.name}</span>
                      <span className="label">{off ? "Comes off" : p.count === ahead.length ? "On every shift" : `On ${p.count} of ${ahead.length}`}</span>
                    </span>
                    <button
                      type="button"
                      className="btn ghost small"
                      onClick={() => set({ off: off ? c.off.filter((id) => id !== p.memberId) : [...c.off, p.memberId] })}
                    >
                      {off ? "Keep" : "Take off"}
                    </button>
                  </div>
                );
              })}
              {c.add.map((a) => (
                <div className="list-row" key={a.member.id}>
                  <Avatar id={a.member.id} name={a.member.name} link={false} />
                  <span className="grow stack">
                    <span className="ellipsis">{a.member.name}</span>
                    <span className="label">Goes on every shift · {shiftRoleNames[a.role]}</span>
                  </span>
                  <button type="button" className="round flat" aria-label={"Don't add " + a.member.name} onClick={() => set({ add: c.add.filter((x) => x.member.id !== a.member.id) })}>
                    <X size={16} />
                  </button>
                </div>
              ))}
              <button type="button" className="list-row" onClick={() => setAdding(true)}>
                <span className="avatar seat" aria-hidden="true">
                  <Plus size={16} />
                </span>
                <span className="grow">Put someone on every shift</span>
              </button>
              {partNote}
            </div>
          )}

          {row(
            "money",
            "Rent, quota and incentive",
            [
              sharedRent !== undefined ? (sharedRent ? formatMoney(sharedRent, currency) + " rent" : "No rent") : "Different rent",
              sharedQuota !== undefined ? (sharedQuota ? formatMoney(sharedQuota, currency) + " quota" : "No quota") : "Different quotas",
            ].join(" · "),
          )}
          {open.includes("money") && c.money && (
            <div className={"stack gap-14 " + styles.bulkPart}>
              <MoneyField
                label="Rent or booth fee, each"
                placeholder={sharedRent === undefined ? "Keep as is" : "0"}
                value={c.money.rent}
                onChange={(rent) => set({ money: { ...c.money!, rent } })}
                currency={currency}
              />
              <div className="grid-2">
                <MoneyField
                  label="Sales quota"
                  placeholder={sharedQuota === undefined ? "Keep as is" : "0"}
                  value={c.money.quota}
                  onChange={(quota) => set({ money: { ...c.money!, quota } })}
                  currency={currency}
                />
                <MoneyField
                  label="Incentive"
                  placeholder={sharedIncentive === undefined ? "Keep as is" : "0"}
                  value={c.money.incentive}
                  onChange={(incentive) => set({ money: { ...c.money!, incentive } })}
                  currency={currency}
                />
              </div>
            </div>
          )}
        </div>
        {problem && <p className="alert" role="alert">{problem}</p>}
      </Sheet>

      {locating && (
        <LocationPicker
          recent={[...new Map((state.bookings ?? []).filter((b) => b.place).map((b) => [b.place!.name, b.place!])).values()].slice(-8)}
          timeZone={zone}
          onClose={() => {
            setLocating(false);
            if (c.place === undefined) setOpen((o) => o.filter((p) => p !== "place"));
          }}
          onPick={(place) => {
            set({ place });
            setLocating(false);
          }}
        />
      )}
      {adding && (
        <PersonPicker
          team={team}
          myMemberId={state.me?.memberId}
          currency={currency}
          title="Put someone on every shift"
          exclude={[...c.add.map((a) => a.member.id), ...onShifts.filter((p) => p.count === ahead.length && !c.off.includes(p.memberId)).map((p) => p.memberId)]}
          onClose={() => setAdding(false)}
          onPick={(member, role) => {
            set({ add: [...c.add, { member, role }], off: c.off.filter((id) => id !== member.id) });
            setAdding(false);
          }}
        />
      )}
      {reviewing && (
        <Sheet
          title={"Change " + plural(changed.length, "shift") + "?"}
          onClose={() => setReviewing(false)}
          busy={busy}
          footer={
            <>
              {error && <p className="alert" role="alert">{error}</p>}
              <div className="grid-2">
                <button type="button" className="btn" disabled={busy} aria-label={"Change " + plural(changed.length, "shift")} onClick={() => void save()}>
                  {busy ? "Saving…" : "Change " + plural(changed.length, "shift")}
                </button>
                <button type="button" className="btn secondary" disabled={busy} onClick={() => setReviewing(false)}>
                  Back
                </button>
              </div>
            </>
          }
        >
          <div className="card card-list">
            {lines.map((l, i) => (
              <div className="list-row" key={i}>
                <span className="grow label">{l.label}</span>
                <span className="record-end strong ellipsis">{l.value}</span>
              </div>
            ))}
          </div>
          <RecordGroup title={"On these shifts · " + changed.length}>
            {changed.slice(0, 6).map((b) => {
              const old = before.get(b.id)!;
              const moved = b.startsAt !== old.startsAt || b.endsAt !== old.endsAt;
              return (
                <div className="list-row" key={b.id}>
                  <span className="grow stack">
                    <span className="ellipsis">{f.day.format(new Date(old.startsAt))}</span>
                    <span className="label ellipsis">{bookingTitle({ ...old, ...b })}</span>
                  </span>
                  <span className="record-end num">
                    {moved ? (
                      <>
                        <span className="g">{f.time.format(new Date(old.startsAt))} → </span>
                        {f.time.format(new Date(b.startsAt))}
                      </>
                    ) : (
                      f.time.format(new Date(b.startsAt))
                    )}
                  </span>
                </div>
              );
            })}
            {changed.length > 6 && <p className="label list-more">and {plural(changed.length - 6, "more shift")}</p>}
          </RecordGroup>
          {people.length > 0 && <p className="label">{andText(people, 3)} will see the change on their schedule right away.</p>}
          {changed.length < bookings.length && (
            <p className="label">{plural(bookings.length - changed.length, "shift")} already {bookings.length - changed.length === 1 ? "has" : "have"} these values and stay as they are.</p>
          )}
        </Sheet>
      )}
    </>
  );
}
