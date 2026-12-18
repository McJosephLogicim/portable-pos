import assert from "node:assert/strict";
import test from "node:test";
import { monthWinners, profileOf, weekStart } from "../src/lib/achievements";
import type { Booking } from "../src/lib/types";

const zone = "Asia/Manila";
const now = Date.parse("2026-12-05T12:00:00+08:00");
let n = 0;
function shift(day: string, people: [string, "cashier" | "server" | "both"][], over: Partial<Booking> = {}): Booking {
  return {
    id: "b" + n++, startsAt: `${day}T10:00:00+08:00`, endsAt: `${day}T16:00:00+08:00`,
    place: { name: "Mall " + (over.event?.id ?? "a") }, organizer: null, event: null, seats: 2, quota: 1000, incentive: 0,
    staff: people.map(([memberId, role]) => ({ memberId, name: memberId, role })), ...over,
  };
}

test("weeks start on Monday", () => {
  assert.equal(weekStart("2026-12-06"), "2026-11-30");
  assert.equal(weekStart("2026-11-30"), "2026-11-30");
});

test("a week streak survives an empty current week and breaks after a missed one", () => {
  const days = ["2026-11-09", "2026-11-16", "2026-11-23"];
  const hit = () => true;
  const p = profileOf("bea", days.map((d) => shift(d, [["bea", "cashier"]])), hit, zone, now);
  assert.equal(p.weekStreak, 3);
  assert.equal(p.streakAtRisk, true);
  const gap = profileOf("bea", ["2026-11-02", "2026-11-23", "2026-11-30"].map((d) => shift(d, [["bea", "cashier"]])), hit, zone, now);
  assert.equal(gap.weekStreak, 2);
  assert.equal(gap.bestWeekStreak, 2);
  assert.equal(profileOf("bea", [shift("2026-12-02", [["bea", "server"]])], hit, zone, now).streakAtRisk, false);
});

test("badges level up, remember when they were earned, and ignore unfinished shifts", () => {
  const books = Array.from({ length: 10 }, (_, i) => shift(`2026-10-${String(i + 1).padStart(2, "0")}`, [["bea", i % 2 ? "server" : "cashier"]]));
  books.push(shift("2026-12-20", [["bea", "cashier"]]));
  const p = profileOf("bea", books, () => true, zone, now);
  assert.equal(p.shifts.length, 10);
  const shifts = p.progress.find((x) => x.def.id === "shifts")!;
  assert.equal(shifts.level, 2);
  assert.equal(shifts.earnedAt[1], books[9].endsAt);
  assert.equal(p.progress.find((x) => x.def.id === "allRounder")!.level, 1);
  assert.equal(p.progress.find((x) => x.def.id === "hotStreak")!.value, 10);
  assert.equal(profileOf("kim", books, () => true, zone, now).badges.length, 0);
});

test("a missed quota ends the hot streak, and a tied month has no winner", () => {
  const books = ["01", "02", "03", "04"].map((d) => shift("2026-10-" + d, [["bea", "cashier"], ["kim", "cashier"]]));
  const hitOf = (b: Booking) => b.id !== books[2].id;
  assert.equal(profileOf("bea", books, hitOf, zone, now).quotaStreak, 1);
  assert.equal(profileOf("bea", books, hitOf, zone, now).progress.find((x) => x.def.id === "hotStreak")!.value, 2);
  const done = books.map((booking) => ({ booking, hit: true }));
  assert.deepEqual(monthWinners(done, zone, now), []);
  done.push({ booking: shift("2026-10-09", [["bea", "cashier"]]), hit: true });
  assert.deepEqual(monthWinners(done, zone, now), [{ month: "2026-10", memberId: "bea" }]);
  assert.equal(profileOf("bea", done.map((d) => d.booking), () => true, zone, now).progress.find((x) => x.def.id === "topMonth")!.level, 1);
});
