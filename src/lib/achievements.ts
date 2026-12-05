import { addDays, dayOf, rolesOf, weekday } from "./team";
import type { Booking, Role } from "./types";

/**
 * Streaks, badges and achievements, worked out from the shifts everyone on the team can
 * already see. Nothing is stored: the same shifts always give the same badges, on every phone.
 */

export type AchievementId = "shifts" | "quotas" | "steady" | "hotStreak" | "explorer" | "allRounder" | "topMonth";

export interface AchievementDef {
  id: AchievementId;
  /** One name per level. */
  names: string[];
  /** What each level needs. */
  goals: number[];
  /** What is counted, for "3 of 10 shifts". */
  unit: (n: number) => string;
  how: string;
  /** The to-do line for reaching a goal. */
  todo: (goal: number) => string;
}

const plural = (word: string, many = word + "s") => (n: number) => (n === 1 ? word : many);

export const achievements: AchievementDef[] = [
  { id: "shifts", names: ["First shift", "Regular", "Mainstay", "Veteran", "Centurion"], goals: [1, 10, 25, 50, 100],
    unit: plural("shift"), how: "Work finished shifts.",
    todo: (n) => `Work ${n} finished ${n === 1 ? "shift" : "shifts"}` },
  { id: "quotas", names: ["On target", "Sharpshooter", "Quota pro", "Quota legend"], goals: [1, 5, 15, 30],
    unit: plural("quota"), how: "Be on shifts that reach their sales quota.",
    todo: (n) => `Be on ${n === 1 ? "a shift" : n + " shifts"} that hit the quota` },
  { id: "steady", names: ["Steady", "Reliable", "Rock solid", "Unstoppable"], goals: [2, 4, 8, 12],
    unit: plural("week"), how: "Work at least one shift every week in a row.",
    todo: (n) => `Work a shift ${n} weeks in a row` },
  { id: "hotStreak", names: ["Hot streak", "On fire", "Untouchable"], goals: [3, 5, 10],
    unit: plural("quota"), how: "Hit the quota on shifts in a row. A missed quota starts it over.",
    todo: (n) => `Hit the quota on ${n} shifts in a row` },
  { id: "explorer", names: ["Explorer", "Circuit regular", "Everywhere"], goals: [3, 6, 12],
    unit: plural("event"), how: "Work at different events and places.",
    todo: (n) => `Work at ${n} different events or places` },
  { id: "allRounder", names: ["All-rounder"], goals: [3],
    unit: plural("shift"), how: "Work at least 3 shifts as cashier and 3 as server.",
    todo: () => "Work 3 shifts as cashier and 3 as server" },
  { id: "topMonth", names: ["Top of the month", "Repeat champion", "Dynasty"], goals: [1, 3, 6],
    unit: plural("month"), how: "Finish a month first on the team leaderboard, by quotas hit then shifts worked.",
    todo: (n) => n === 1 ? "Finish a month first on the leaderboard" : `Finish ${n} months first on the leaderboard` },
];

export interface Progress {
  def: AchievementDef;
  value: number;
  /** 0 until the first goal is reached. */
  level: number;
  /** When each reached level was earned. */
  earnedAt: string[];
}

export interface Badge {
  id: AchievementId;
  level: number;
  name: string;
  earnedAt: string;
}

export interface WorkedShift {
  booking: Booking;
  roles: Role[];
  hit: boolean;
  /** Where it was, for counting different events. */
  where?: string;
}

export interface ActivityItem {
  at: string;
  kind: "shift" | "badge";
  shift?: WorkedShift;
  badge?: Badge;
}

export interface Profile {
  shifts: WorkedShift[];
  hits: number;
  /** Weeks in a row with a shift, up to this week. Still counts if this week has none yet. */
  weekStreak: number;
  bestWeekStreak: number;
  /** The streak needs a shift before this week ends. */
  streakAtRisk: boolean;
  /** Monday of each of the last 12 weeks, and whether a shift was worked. */
  weeks: { start: string; worked: boolean }[];
  quotaStreak: number;
  progress: Progress[];
  badges: Badge[];
  activity: ActivityItem[];
  firstShift?: string;
  /** Hours on finished shifts. */
  hours: number;
  /** Share of shifts with a quota that hit it, or null when none had one. */
  hitRate: number | null;
  /** Different events and places worked. */
  places: number;
}

/** Monday of the week a day falls in. */
export function weekStart(day: string) {
  return addDays(day, -((weekday(day) + 6) % 7));
}

function whereOf(b: Booking) {
  return b.event?.id ?? (b.place ? "place:" + b.place.name.toLowerCase() : undefined);
}

/** Finished shifts in time order, with whether each hit its quota. */
export function finished(bookings: Booking[], hitOf: (b: Booking) => boolean, now: number) {
  return bookings
    .filter((b) => Date.parse(b.endsAt) <= now && b.staff.length)
    .sort((a, b) => a.endsAt.localeCompare(b.endsAt))
    .map((b) => ({ booking: b, hit: hitOf(b) }));
}

/** Who finished each month first, by quotas hit then shifts worked. Months still running don't count. */
export function monthWinners(done: { booking: Booking; hit: boolean }[], timeZone: string, now: number) {
  const thisMonth = dayOf(now, timeZone).slice(0, 7);
  const months = new Map<string, Map<string, { hits: number; shifts: number }>>();
  for (const { booking, hit } of done) {
    const month = dayOf(booking.endsAt, timeZone).slice(0, 7);
    if (month >= thisMonth) continue;
    const table = months.get(month) ?? new Map();
    for (const s of booking.staff) {
      const row = table.get(s.memberId) ?? { hits: 0, shifts: 0 };
      row.shifts++;
      if (hit) row.hits++;
      table.set(s.memberId, row);
    }
    months.set(month, table);
  }
  const winners: { month: string; memberId: string }[] = [];
  for (const [month, table] of [...months].sort(([a], [b]) => a.localeCompare(b))) {
    const ranked = [...table].sort(([, a], [, b]) => b.hits - a.hits || b.shifts - a.shifts);
    const [first, second] = ranked;
    // A tie for first gives nobody the month.
    if (first && (!second || second[1].hits !== first[1].hits || second[1].shifts !== first[1].shifts))
      winners.push({ month, memberId: first[0] });
  }
  return winners;
}

export function profileOf(
  memberId: string,
  bookings: Booking[],
  hitOf: (b: Booking) => boolean,
  timeZone: string,
  now = Date.now(),
): Profile {
  const done = finished(bookings, hitOf, now);
  const mine: WorkedShift[] = [];
  for (const { booking, hit } of done) {
    const slot = booking.staff.find((s) => s.memberId === memberId);
    if (slot) mine.push({ booking, roles: rolesOf(slot.role), hit, where: whereOf(booking) });
  }

  // Walk the shifts in order, so each level remembers when it was earned.
  const values: Record<AchievementId, number> = { shifts: 0, quotas: 0, steady: 0, hotStreak: 0, explorer: 0, allRounder: 0, topMonth: 0 };
  const earned: Record<AchievementId, string[]> = { shifts: [], quotas: [], steady: [], hotStreak: [], explorer: [], allRounder: [], topMonth: [] };
  const bump = (id: AchievementId, value: number, at: string) => {
    values[id] = Math.max(values[id], value);
    const def = achievements.find((a) => a.id === id)!;
    while (earned[id].length < def.goals.length && values[id] >= def.goals[earned[id].length]) earned[id].push(at);
  };
  const places = new Set<string>();
  const roleCount = { cashier: 0, server: 0 };
  let quotaRun = 0;
  let weekRun = 0;
  let lastWeek = "";
  for (const shift of mine) {
    const at = shift.booking.endsAt;
    bump("shifts", values.shifts + 1, at);
    if (shift.hit) bump("quotas", values.quotas + 1, at);
    if (shift.booking.quota > 0) {
      quotaRun = shift.hit ? quotaRun + 1 : 0;
      bump("hotStreak", quotaRun, at);
    }
    if (shift.where) {
      places.add(shift.where);
      bump("explorer", places.size, at);
    }
    for (const role of shift.roles) roleCount[role]++;
    bump("allRounder", Math.min(roleCount.cashier, roleCount.server), at);
    const week = weekStart(dayOf(shift.booking.startsAt, timeZone));
    if (week !== lastWeek) {
      weekRun = lastWeek && addDays(lastWeek, 7) === week ? weekRun + 1 : 1;
      lastWeek = week;
      bump("steady", weekRun, at);
    }
  }
  for (const win of monthWinners(done, timeZone, now))
    if (win.memberId === memberId) bump("topMonth", values.topMonth + 1, addDays(win.month + "-01", 32).slice(0, 7) + "-01T00:00:00.000Z");

  const thisWeek = weekStart(dayOf(now, timeZone));
  const workedWeeks = new Set(mine.map((s) => weekStart(dayOf(s.booking.startsAt, timeZone))));
  let weekStreak = 0;
  // This week only adds to the streak; it can't break it until it's over.
  for (let week = workedWeeks.has(thisWeek) ? thisWeek : addDays(thisWeek, -7); workedWeeks.has(week); week = addDays(week, -7))
    weekStreak++;
  const weeks = Array.from({ length: 12 }, (_, i) => {
    const start = addDays(thisWeek, -7 * (11 - i));
    return { start, worked: workedWeeks.has(start) };
  });

  const quotaShifts = mine.filter((s) => s.booking.quota > 0);
  const progress = achievements.map((def) => ({ def, value: values[def.id], level: earned[def.id].length, earnedAt: earned[def.id] }));
  const badges = progress
    .flatMap((p) => p.earnedAt.map((at, i) => ({ id: p.def.id, level: i + 1, name: p.def.names[i], earnedAt: at })))
    .sort((a, b) => b.earnedAt.localeCompare(a.earnedAt));
  const activity: ActivityItem[] = [
    ...mine.map((shift) => ({ at: shift.booking.endsAt, kind: "shift" as const, shift })),
    ...badges.map((badge) => ({ at: badge.earnedAt, kind: "badge" as const, badge })),
  ].sort((a, b) => b.at.localeCompare(a.at) || (a.kind === "badge" ? -1 : 1));

  return {
    shifts: mine,
    hits: values.quotas,
    weekStreak,
    bestWeekStreak: values.steady,
    streakAtRisk: weekStreak > 0 && !workedWeeks.has(thisWeek),
    weeks,
    quotaStreak: quotaRun,
    progress,
    badges,
    activity,
    firstShift: mine[0]?.booking.startsAt,
    hours: mine.reduce((sum, s) => sum + (Date.parse(s.booking.endsAt) - Date.parse(s.booking.startsAt)) / 3_600_000, 0),
    hitRate: quotaShifts.length ? quotaShifts.filter((s) => s.hit).length / quotaShifts.length : null,
    places: places.size,
  };
}

/** The highest level reached on each achievement, best first: what shows beside a name. */
export function topBadges(profile: Profile) {
  return profile.progress
    .filter((p) => p.level > 0)
    .map((p) => ({ id: p.def.id, level: p.level, name: p.def.names[p.level - 1], rare: p.level / p.def.goals.length }))
    .sort((a, b) => b.rare - a.rare || b.level - a.level);
}
