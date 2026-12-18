"use client";

import { blocked } from "@/lib/reject";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowLeft, Building2, CalendarClock, CalendarDays, ChevronDown, ChevronRight, MapPin, Share } from "lucide-react";
import { appIcons, leaderboardCrown } from "@/lib/app-brand";
import { leaderboard, leaderboardShareRows, leaderboardText, type Board, type LeaderboardShare, type Rank } from "@/lib/insights";
import { leaderboardImage } from "@/lib/report-image";
import { addDays, dayOf, weekday, zonedInstant } from "@/lib/team";
import { leaderboardColors } from "@/lib/theme";
import type { RegisterState } from "@/lib/types";
import { ImageShareSheet } from "./share";
import { useBookingExpenses, useBookingSales, useShiftFormats } from "./shift-list";
import { Avatar, PersonName } from "./team";
import { profileOf, topBadges, type AchievementId } from "@/lib/achievements";
import { BadgeButton, StreakMark } from "./badge";
import { bookingProfit, shiftRoleNames } from "@/lib/team";
import type { Booking } from "@/lib/types";
import { buzz, EmptyState, Explain, formatMoney, Money, Sheet, useFaces } from "./ui";
import { BookingSalesSheet, SalesFigure, type LoadBookingRecords } from "./booking-sales";
import type { SalesFocus } from "./sales";
import styles from "./leaderboard.module.css";
import sheetStyles from "./operations.module.css";

const categories = [
  { value: "people", label: "People" },
  { value: "event", label: "Event" },
  { value: "organizer", label: "Organizer" },
  { value: "place", label: "Places" },
  { value: "shift", label: "Shifts" },
] as const;

const periods = [
  { value: "all", label: "All time" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "year", label: "This year" },
] as const;
type Period = (typeof periods)[number]["value"];

const icons = { organizer: Building2, event: CalendarDays, place: MapPin, shift: CalendarClock };
const colors = Object.fromEntries(Object.entries(leaderboardColors).map(([name, value]) => [`--board-${name}`, value])) as CSSProperties;

function leaderboardPeriod(range: Period, zone: string, now: number) {
  if (range === "all") return { since: 0, title: "All time" };
  const today = dayOf(now, zone);
  const weekStart = addDays(today, -((weekday(today) + 6) % 7));
  const start = range === "week" ? weekStart : range === "month" ? today.slice(0, 8) + "01" : today.slice(0, 4) + "-01-01";
  const since = Date.parse(zonedInstant(start, "00:00", zone));
  const title = range === "year" ? start.slice(0, 4) : new Intl.DateTimeFormat("en", {
    timeZone: zone,
    month: range === "week" ? "short" : "long",
    day: range === "week" ? "numeric" : undefined,
    year: "numeric",
  }).format(since);
  return { since, title: range === "week" ? `Week of ${title}` : title };
}

function RankPortrait({ rank, board }: { rank: Rank; board: Board }) {
  if (board === "people") return <Avatar name={rank.label} id={rank.key} link={false} />;
  const Icon = icons[board];
  return <span className={styles.categoryIcon} aria-hidden="true"><Icon strokeWidth={1.6} /></span>;
}

export function LeaderboardPage({ state, demo, onBack, onProfile, onSales, onLoadBookingRecords }: {
  state: RegisterState;
  demo: boolean;
  onBack: () => void;
  onProfile?: (memberId: string) => void;
  onSales?: (focus: SalesFocus) => void;
  onLoadBookingRecords?: LoadBookingRecords;
}) {
  const [board, setBoard] = useState<Board>("people");
  const [range, setRange] = useState<Period>("month");
  const [share, setShare] = useState<LeaderboardShare | null>(null);
  const [selectedRank, setSelectedRank] = useState<{ rank: Rank; position: number } | null>(null);
  const [openShift, setOpenShift] = useState<Booking | null>(null);
  const buildShareImage = useMemo(() => share && (() => leaderboardImage(share)), [share]);
  const heading = useRef<HTMLHeadingElement>(null);
  const podiumList = useRef<HTMLOListElement>(null);
  const myRow = useRef<HTMLLIElement>(null);
  const business = state.business!;
  const faces = useFaces();
  const owner = Boolean(state.me?.owner);
  const now = Date.now();
  const salesOf = useBookingSales(state, demo);
  const { since, title: period } = leaderboardPeriod(range, business.timeZone, now);
  const expensesOf = useBookingExpenses(state);
  const bookings = (state.bookings ?? []).map((booking) => ({ ...booking, expenses: expensesOf(booking) }));
  const rows = leaderboard(bookings, board, state.me, salesOf, since, now, business.timeZone);
  const podium = rows.slice(0, 3);
  // Streaks and badges count every finished shift, whatever period the board is showing.
  const standing = useMemo(() => {
    const none = new Map<string, { streak: number; badges: { id: AchievementId; level: number }[] }>();
    if (board !== "people") return none;
    const hitOf = (b: import("@/lib/types").Booking) => (owner ? bookingProfit({ ...b, sales: salesOf(b) ?? 0 }).hit : Boolean(b.hit));
    return new Map(rows.map((rank) => {
      const profile = profileOf(rank.key, bookings, hitOf, business.timeZone, now);
      return [rank.key, { streak: profile.weekStreak, badges: topBadges(profile).slice(0, 3) }];
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, range, state.bookings, state.sales, owner]);
  const standingOf = (rank: Rank) => standing.get(rank.key);
  const myIndex = rows.findIndex((rank) => rank.me);
  const myRank = myIndex >= podium.length ? rows[myIndex] : undefined;
  const ranking = owner ? "Ranked by sales" : "Ranked by quotas hit, then shifts worked";
  const format = (amount: number) => formatMoney(amount, business.currency);
  const sales: SalesProps = { state, demo, load: onLoadBookingRecords, onSales };

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!themeColor) return;
    const previous = themeColor.content;
    themeColor.content = "#101d3a";
    return () => { themeColor.content = previous; };
  }, []);

  function openShare() {
    buzz.tap();
    const label = categories.find((option) => option.value === board)!.label;
    const category = board === "event" || board === "organizer" ? label + "s" : label;
    const icon = podiumList.current?.querySelector(`.${styles.categoryIcon} svg`)?.cloneNode(true) as SVGSVGElement | undefined;
    icon?.setAttribute("stroke", leaderboardColors.ink);
    setShare({
      business: { name: business.name, logo: business.settings.logo, brand: business.settings.brand },
      category,
      period,
      ranking,
      owner,
      icon: icon ? `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(icon))}` : undefined,
      rows: leaderboardShareRows(rows, owner, format, board === "people" ? faces.byId : undefined),
    });
  }

  function score(rank: Rank) {
    return owner ? format(rank.sales ?? 0) : `${rank.hits} ${rank.hits === 1 ? "quota" : "quotas"} hit`;
  }

  /** Streak and badges as icons; tap a badge for its name. */
  function marks(rank: Rank) {
    const found = standingOf(rank);
    if (!found || (found.streak < 2 && !found.badges.length)) return null;
    return (
      <span className={styles.marks}>
        {found.streak >= 2 && <StreakMark weeks={found.streak} tone="dark" />}
        {found.badges.map((b) => <BadgeButton key={b.id} id={b.id} level={b.level} size="tiny" tone="dark" />)}
      </span>
    );
  }

  /** Teammates open a person's profile straight away; every other row opens its details. */
  function sheetFor(kind: Board) {
    return owner || kind !== "people";
  }

  function shifts(rank: Rank) {
    return `${rank.shifts} ${rank.shifts === 1 ? "shift" : "shifts"}`;
  }

  function details(rank: Rank) {
    const lead = board === "shift" ? [] : [shifts(rank)];
    if (!owner) return lead;
    const profit = rank.profit ?? 0;
    const result = [...lead, `${profit < 0 ? "Loss" : "Profit"} ${format(Math.abs(profit))}`];
    if (rank.hits) result.push(`${rank.hits} ${rank.hits === 1 ? "quota" : "quotas"} hit`);
    return result;
  }

  function jumpToMyRank() {
    buzz.tap();
    myRow.current?.focus({ preventScroll: true });
    myRow.current?.scrollIntoView({ block: "center" });
  }

  return (
    <div className={styles.page} style={colors}>
      <div className={styles.content} data-my-rank={myRank ? "" : undefined}>
        <header className={styles.header}>
          <button type="button" className={`round ${styles.back}`} aria-label="Back to shifts" onClick={onBack}>
            <ArrowLeft size={19} aria-hidden="true" />
          </button>
          <img className={styles.appIcon} src={appIcons.small} width={54} height={54} alt="" />
          <button type="button" className={`btn responsive-icon ${styles.share}`} {...blocked(!rows.length && "There are no results to share yet.")} aria-haspopup="dialog" onClick={openShare}>
            <Share size={17} aria-hidden="true" /> <span className="button-label">Share</span>
          </button>
          <h1 ref={heading} tabIndex={-1} className={styles.heading}>Leaderboard</h1>
        </header>

        <div className={styles.filters}>
          <div className={styles.filterControl}>
            <select
              className={styles.filter}
              aria-label="Leaderboard category"
              value={board}
              onChange={(event) => {
                buzz.tap();
                setBoard(event.target.value as Board);
                setSelectedRank(null);
              }}
            >
              {categories.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
            <ChevronDown className={styles.filterChevron} size={15} aria-hidden="true" />
          </div>
          <div className={styles.filterControl}>
            <select
              className={styles.filter}
              aria-label="Date range"
              value={range}
              onChange={(event) => {
                buzz.tap();
                setRange(event.target.value as Period);
              }}
            >
              {periods.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
            <ChevronDown className={styles.filterChevron} size={15} aria-hidden="true" />
          </div>
        </div>

        {podium.length > 0 ? (
          <>
            <p id="leaderboard-ranking" className="sr-only">{ranking}</p>
            <ol ref={podiumList} className={styles.podium} data-count={podium.length} aria-label="Top ranks" aria-describedby="leaderboard-ranking" role="list">
              {podium.map((rank, i) => (
                <li key={rank.key} className={styles.placement} data-place={i + 1}>
                  <div className={styles.medal}>
                    {i === 0 && <img className={styles.crown} src={leaderboardCrown} alt="" />}
                    <div className={styles.portrait}><RankPortrait rank={rank} board={board} /></div>
                    <span className={styles.position}><span className="sr-only">Rank </span>{i + 1}</span>
                  </div>
                  <div className={styles.identity}>
                    <p className={styles.name} title={rank.label}>{rank.label}{rank.me && <span className={styles.you}> · you</span>}</p>
                    {rank.detail && <p className={styles.detail} title={rank.detail}>{rank.detail}</p>}
                    <p className={styles.score}>{score(rank)}</p>
                    {board !== "shift" && <p className={styles.shifts}>{shifts(rank)}</p>}
                    {marks(rank) && <div className={styles.badgeLine}>{marks(rank)}</div>}
                  </div>
                  {(sheetFor(board) || onProfile) && (
                    <button
                      type="button"
                      className={styles.rankDetailsButton}
                      aria-label={sheetFor(board) ? `View rank ${i + 1} details for ${rank.label}` : `Open ${rank.label}’s profile`}
                      aria-haspopup={sheetFor(board) ? "dialog" : undefined}
                      onClick={() => {
                        buzz.tap();
                        if (sheetFor(board)) setSelectedRank({ rank, position: i + 1 });
                        else onProfile!(rank.key);
                      }}
                    />
                  )}
                </li>
              ))}
            </ol>
          </>
        ) : (
          <EmptyState
            pose="sale"
            object="leaderboardTrophy"
            title="No rankings yet"
            text={bookings.some((booking) => Date.parse(booking.endsAt) <= now)
              ? "Try another category or date range."
              : "Rankings start once the first scheduled shift is over."}
          />
        )}

        {rows.length > 3 && (
          <ol start={4} className={styles.rankList} aria-label="Remaining ranks" role="list">
            {rows.slice(3).map((rank, i) => (
              <li className={styles.rankRow} key={rank.key} ref={rank.me ? myRow : undefined} tabIndex={rank.me ? -1 : undefined}>
                {sheetFor(board) ? (
                  <button type="button" className={styles.rankDetailsButton} aria-label={`View rank ${i + 4} details for ${rank.label}`} aria-haspopup="dialog" onClick={() => { buzz.tap(); setSelectedRank({ rank, position: i + 4 }); }} />
                ) : board === "people" && onProfile && (
                  <button type="button" className={styles.rankDetailsButton} aria-label={`Open ${rank.label}’s profile`} onClick={() => { buzz.tap(); onProfile(rank.key); }} />
                )}
                <span className={styles.rowPosition}><span className="sr-only">Rank </span>{i + 4}</span>
                <div className={styles.rowPortrait}><RankPortrait rank={rank} board={board} /></div>
                <p className={styles.rowName}>{rank.label}{rank.me && <span className={styles.you}> · you</span>}</p>
                <span className={styles.rowScore}>{score(rank)}</span>
                <div className={styles.rowDetails}>
                  <p>{[rank.detail, ...details(rank)].filter(Boolean).join(" · ")}</p>
                  {marks(rank)}
                </div>
              </li>
            ))}
          </ol>
        )}

        {myRank && (
          <button type="button" className={styles.jump} aria-label={`Jump to your rank, number ${myIndex + 1}`} onClick={jumpToMyRank}>
            <Avatar name={myRank.label} id={myRank.key} small link={false} />
            You · #{myIndex + 1}
            <ChevronDown size={22} aria-hidden="true" />
          </button>
        )}
      </div>

      {selectedRank && (board === "shift" ? (
        <ShiftInfoSheet
          key={"rank-" + selectedRank.rank.key}
          booking={selectedRank.rank.bookings[0]}
          heading={selectedRank.rank.label}
          rankLine={`Rank ${selectedRank.position} · ${period}`}
          owner={owner}
          currency={business.currency}
          timeZone={business.timeZone}
          salesOf={salesOf}
          sales={sales}
          onClose={() => setSelectedRank(null)}
        />
      ) : (
        <RankSheet
          key={"rank-" + selectedRank.rank.key}
          rank={selectedRank.rank}
          board={board}
          rankLine={`Rank ${selectedRank.position} · ${period}`}
          owner={owner}
          currency={business.currency}
          timeZone={business.timeZone}
          salesOf={salesOf}
          onShift={(booking) => { buzz.tap(); setOpenShift(booking); }}
          onProfile={board === "people" && onProfile ? () => onProfile(selectedRank.rank.key) : undefined}
          sales={sales}
          onClose={() => setSelectedRank(null)}
        />
      ))}

      {openShift && (
        <ShiftInfoSheet
          key={"shift-" + openShift.id}
          booking={openShift}
          heading={openShift.event?.name ?? openShift.place?.name ?? openShift.organizer?.name ?? "Shift"}
          owner={owner}
          currency={business.currency}
          timeZone={business.timeZone}
          salesOf={salesOf}
          sales={sales}
          onClose={() => setOpenShift(null)}
        />
      )}

      {share && buildShareImage && (
        <ImageShareSheet
          title={`Share ${share.category.toLowerCase()} leaderboard`}
          filename={`${share.business.name} ${share.category} leaderboard - ${share.period}`}
          text={leaderboardText(share)}
          build={buildShareImage}
          onClose={() => setShare(null)}
        />
      )}
    </div>
  );
}

type SalesOf = (booking: Booking) => number | undefined;
type SalesProps = { state: RegisterState; demo: boolean; load?: LoadBookingRecords; onSales?: (focus: SalesFocus) => void };

function ProfitHelp() {
  return (
    <Explain title="How profit adds up">
      <p>Profit is sales minus salaries, earned incentives and logged expenses. It doesn&apos;t include the cost of goods.</p>
    </Explain>
  );
}

function FactRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="list-row">
      <span className="grow label">{label}</span>
      <span className={styles.fact}>{children}</span>
    </div>
  );
}

/** More info for an event, organizer, place or person: totals, who runs it, and its shifts. */
function RankSheet({ rank, board, rankLine, owner, currency, timeZone, salesOf, sales, onShift, onProfile, onClose }: {
  rank: Rank;
  board: Board;
  rankLine: string;
  owner: boolean;
  currency: string;
  timeZone: string;
  salesOf: SalesOf;
  sales: SalesProps;
  onShift: (booking: Booking) => void;
  onProfile?: () => void;
  onClose: () => void;
}) {
  const f = useShiftFormats(timeZone);
  const [showSales, setShowSales] = useState(false);
  const profit = rank.profit ?? 0;
  const organizers = [...new Set(rank.bookings.flatMap((b) => b.organizer ? [b.organizer.name] : []))];
  const places = [...new Set(rank.bookings.flatMap((b) => b.place ? [b.place.name] : []))];
  return (
    <>
    <Sheet
      title={rank.label}
      truncateTitle
      onClose={onClose}
      footer={onProfile && <button type="button" className="btn secondary block" onClick={onProfile}>Open profile</button>}
    >
      <p className="label">{rankLine}</p>

      <section className={`card ${sheetStyles.shiftMoney}`} aria-label="Totals">
        {owner ? (
          <div className={sheetStyles.moneyHead}>
            <span className="label">Sales</span>
            <SalesFigure value={rank.sales ?? 0} currency={currency} onOpen={() => setShowSales(true)} />
          </div>
        ) : (
          <div className={sheetStyles.moneyHead}>
            <span className="label">Quotas hit</span>
            <span className="tile-num">{rank.hits}</span>
          </div>
        )}
        <div className={`card-list ${sheetStyles.moneyRows} ${styles.flushRows}`}>
          {board === "event" && <FactRow label="Organizer">{rank.detail ?? "None"}</FactRow>}
          {board !== "organizer" && board !== "event" && organizers.length > 0 && (
            <FactRow label={organizers.length === 1 ? "Organizer" : "Organizers"}>{organizers.join(", ")}</FactRow>
          )}
          {board !== "place" && places.length > 0 && <FactRow label={places.length === 1 ? "Place" : "Places"}>{places.join(", ")}</FactRow>}
          <FactRow label="Shifts">{rank.shifts}</FactRow>
          {owner && <FactRow label="Quotas hit">{rank.hits}</FactRow>}
          {owner && (
            <div className="list-row">
              <span className="grow strong title-help">{profit < 0 ? "Loss" : "Profit"}<ProfitHelp /></span>
              <Money value={profit} currency={currency} className={"strong" + (profit < 0 ? " danger" : "")} />
            </div>
          )}
        </div>
      </section>

      <div className="stack gap-10">
        <p className="group-title">Shifts · {rank.bookings.length}</p>
        <div className="card card-list">
          {rank.bookings.map((b) => (
            <button type="button" className="list-row" key={b.id} aria-haspopup="dialog" onClick={() => onShift(b)}>
              <span className="grow stack">
                <span className="ellipsis">{f.day.format(new Date(b.startsAt))}</span>
                <span className="label ellipsis">
                  {[board === "event" ? null : b.event?.name, board === "place" ? null : b.place?.name].filter(Boolean).join(" · ") || f.time.format(new Date(b.startsAt))}
                </span>
              </span>
              {owner && <Money value={salesOf(b) ?? 0} currency={currency} />}
              <ChevronRight size={18} className="chev" aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>
    </Sheet>
      {showSales && (
        <BookingSalesSheet
          state={sales.state}
          bookings={rank.bookings.map((b) => ({ ...b, sales: salesOf(b) }))}
          summaryTitle={rank.label}
          amount={rank.sales ?? 0}
          currency={currency}
          demo={sales.demo}
          load={sales.load}
          onSales={sales.onSales}
          onClose={() => setShowSales(false)}
        />
      )}
    </>
  );
}

/** More info for one shift: when and where, who ran it, the money and the people. */
function ShiftInfoSheet({ booking: b, heading, rankLine, owner, currency, timeZone, salesOf, sales, onClose }: {
  booking: Booking;
  heading: string;
  rankLine?: string;
  owner: boolean;
  currency: string;
  timeZone: string;
  salesOf: SalesOf;
  sales: SalesProps;
  onClose: () => void;
}) {
  const f = useShiftFormats(timeZone);
  const [showSales, setShowSales] = useState(false);
  const p = owner ? bookingProfit({ ...b, sales: salesOf(b) ?? 0 }) : null;
  const hit = p ? p.hit : Boolean(b.hit);
  return (
    <>
    <Sheet title={heading} truncateTitle onClose={onClose}>
      <div className="stack gap-4">
        <p className="strong">{f.long.format(new Date(b.startsAt))}</p>
        <p className="label">
          {f.time.format(new Date(b.startsAt))} to {f.time.format(new Date(b.endsAt))}
          {rankLine ? " · " + rankLine : ""}
        </p>
      </div>

      <div className="card card-list">
        <FactRow label="Event">{b.event?.name ?? "None"}</FactRow>
        <FactRow label="Organizer">{b.organizer?.name ?? "None"}</FactRow>
        <FactRow label="Place">{b.place?.name ?? "None"}</FactRow>
        {b.quota > 0 && <FactRow label="Quota">{hit ? "Hit" : "Not hit"}{owner ? " · " + formatMoney(b.quota, currency) : ""}</FactRow>}
      </div>

      {p && (
        <section className={`card ${sheetStyles.shiftMoney}`} aria-label="Money">
          <div className={sheetStyles.moneyHead}>
            <span className="label">Sales</span>
            <SalesFigure value={p.sales} currency={currency} onOpen={() => setShowSales(true)} />
          </div>
          <div className={`card-list ${sheetStyles.moneyRows} ${styles.flushRows}`}>
            <div className="list-row">
              <span className="grow">Salaries</span>
              <Money value={-p.salaries} currency={currency} sign />
            </div>
            {p.hit && (
              <div className="list-row">
                <span className="grow">Incentives · {b.staff.length} people</span>
                <Money value={-p.incentives} currency={currency} sign />
              </div>
            )}
            <div className="list-row">
              <span className="grow">Expenses</span>
              <Money value={-p.expenses} currency={currency} sign />
            </div>
            <div className="list-row">
              <span className="grow strong title-help">{p.net < 0 ? "Loss" : "Profit"}<ProfitHelp /></span>
              <Money value={p.net} currency={currency} className={"strong" + (p.net < 0 ? " danger" : "")} />
            </div>
          </div>
        </section>
      )}

      <div className="stack gap-10">
        <p className="group-title">People · {b.staff.length}</p>
        <div className="card card-list">
          {b.staff.length ? b.staff.map((s) => (
            <div className="list-row" key={s.memberId}>
              <Avatar id={s.memberId} name={s.name} />
              <span className="grow stack">
                <span className="ellipsis"><PersonName id={s.memberId} name={s.name}>{s.name}</PersonName></span>
                <span className="label">{shiftRoleNames[s.role]}</span>
              </span>
            </div>
          )) : <div className="list-row"><span className="grow label">Nobody was on this shift.</span></div>}
        </div>
      </div>
    </Sheet>
      {p && showSales && (
        <BookingSalesSheet
          state={sales.state}
          bookings={[{ ...b, sales: p.sales }]}
          summaryTitle={heading}
          amount={p.sales}
          currency={currency}
          demo={sales.demo}
          load={sales.load}
          onSales={sales.onSales}
          onClose={() => setShowSales(false)}
        />
      )}
    </>
  );
}
