"use client";

import { useMemo, useState } from "react";
import {
  CalendarCheck, CalendarRange, Compass, Flame, IdCard, Shuffle, Target, Trophy, type LucideIcon,
} from "lucide-react";
import { achievements, profileOf, type AchievementId, type Badge, type Progress } from "@/lib/achievements";
import { staffDetailsDone, staffSteps, stepsDone } from "@/lib/staff-details";
import { bookingProfit, bookingTitle, rolesText } from "@/lib/team";
import type { Booking, RegisterState } from "@/lib/types";
import type { OwnerAction } from "@/lib/demo";
import { Row, SubPage } from "./settings";
import { useBookingSales } from "./shift-list";
import { StaffDetailsSheet } from "./staff-details";
import { Avatar } from "./team";
import { EmptyState, Explain, Notice, usePin } from "./ui";
import styles from "./profile.module.css";

const icons: Record<AchievementId, LucideIcon> = {
  shifts: CalendarCheck,
  quotas: Target,
  steady: CalendarRange,
  hotStreak: Flame,
  explorer: Compass,
  allRounder: Shuffle,
  topMonth: Trophy,
};

const levelWords = ["", "I", "II", "III", "IV", "V"];

/** A badge: black when earned, an outline while locked. The ticks under it show its level. */
export function BadgeMark({ id, level, size = "large" }: { id: AchievementId; level: number; size?: "large" | "small" }) {
  const Icon = icons[id];
  const goals = achievements.find((a) => a.id === id)!.goals.length;
  return (
    <span className={styles.badge} data-size={size} data-locked={level ? undefined : ""} aria-hidden="true">
      <span className={styles.medal}>
        <Icon size={size === "large" ? 22 : 15} strokeWidth={1.8} />
      </span>
      {size === "large" && goals > 1 && (
        <span className={styles.ticks}>
          {Array.from({ length: goals }, (_, i) => <span key={i} data-on={i < level ? "" : undefined} />)}
        </span>
      )}
    </span>
  );
}

function monthYear(at: string, timeZone: string) {
  return new Intl.DateTimeFormat("en", { timeZone, month: "short", year: "numeric" }).format(new Date(at));
}
function shortDay(at: string, timeZone: string) {
  return new Intl.DateTimeFormat("en", { timeZone, weekday: "short", month: "short", day: "numeric" }).format(new Date(at));
}

function AchievementRow({ progress }: { progress: Progress }) {
  const { def, value, level } = progress;
  const maxed = level === def.goals.length;
  const goal = def.goals[Math.min(level, def.goals.length - 1)];
  const name = def.names[maxed ? level - 1 : level];
  return (
    <div className="list-row">
      <BadgeMark id={def.id} level={level} size="small" />
      <span className="row-text">
        <span>
          {name}
          {def.goals.length > 1 && <span className="label"> · Level {levelWords[maxed ? level : level + 1]}</span>}
        </span>
        <span className="label">{maxed ? "Top level reached" : def.how}</span>
        {!maxed && (
          <span className={styles.meter} role="meter" aria-valuemin={0} aria-valuemax={goal} aria-valuenow={Math.min(value, goal)}
            aria-label={`${Math.min(value, goal)} of ${goal} ${def.unit(goal)}`}>
            <span style={{ width: `${Math.min(100, (value / goal) * 100)}%` }} />
          </span>
        )}
      </span>
      <span className={"record-end " + styles.count}>{maxed ? "" : `${Math.min(value, goal)}/${goal}`}</span>
    </div>
  );
}

export function ProfilePage({ state, demo, memberId, onBack, backLabel, onAction, onSaved, onShifts }: {
  state: RegisterState;
  demo: boolean;
  memberId: string;
  onBack: () => void;
  backLabel?: string;
  onAction: (input: OwnerAction) => Promise<void>;
  onSaved: (text: string) => void;
  /** For your own empty profile: go find a shift. */
  onShifts?: () => void;
}) {
  const business = state.business!;
  const zone = business.timeZone;
  const me = state.me;
  const self = me?.memberId === memberId;
  const owner = Boolean(me?.owner);
  const salesOf = useBookingSales(state, demo);
  const person = state.team?.find((m) => m.id === memberId) ?? state.teamRoster?.find((m) => m.id === memberId);
  const slot = state.bookings?.flatMap((b) => b.staff).find((s) => s.memberId === memberId);
  const name = (self && me?.name) || person?.name || slot?.name || "Teammate";
  const details = self ? me?.details : state.team?.find((m) => m.id === memberId)?.details;
  const access = !person ? (slot ? "Former teammate" : "") : person.primaryOwner ? "Owner" : person.owner ? "Co-owner" : "Team member";
  const hitOf = (b: Booking) => (owner ? bookingProfit({ ...b, sales: salesOf(b) ?? 0 }).hit : Boolean(b.hit));
  const bookings = state.bookings ?? [];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const profile = useMemo(() => profileOf(memberId, bookings, hitOf, zone), [memberId, bookings, zone, owner, state.sales]);
  const [allActivity, setAllActivity] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  const withPin = usePin();
  const canSeeDetails = self || (owner && Boolean(person && "joined" in person && person.joined));
  const top = [...profile.badges].reduce<Badge[]>((list, badge) => {
    // One badge per achievement: its highest level.
    if (!list.some((b) => b.id === badge.id)) list.push(profile.badges.filter((b) => b.id === badge.id).sort((a, b) => b.level - a.level)[0]);
    return list;
  }, []);
  const activity = allActivity ? profile.activity : profile.activity.slice(0, 5);
  const first = name.split(/\s+/)[0];

  const staffRow = canSeeDetails && (
    <div className="card card-list">
      <Row
        icon={<IdCard size={18} strokeWidth={1.8} />}
        title="Staff details"
        description={staffDetailsDone(details) ? "Contact, emergency contact and ID"
          : stepsDone(details) ? `${staffSteps.length - stepsDone(details)} of ${staffSteps.length} steps left` : "Not filled in yet"}
        detail={!staffDetailsDone(details) && <span className="dot warn" aria-label="Not finished" />}
        onClick={() => setEditingDetails(true)}
      />
    </div>
  );

  return (
    <SubPage title="Profile" onBack={onBack} backLabel={backLabel}>
      <section className={"card " + styles.hero} aria-label={name}>
        <div className={styles.portrait}><Avatar id={memberId} name={name} large /></div>
        <h2 className={styles.name}>{name}{self && <span className="label"> · you</span>}</h2>
        <p className="label">
          {[access, profile.firstShift && "First shift " + monthYear(profile.firstShift, zone)].filter(Boolean).join(" · ")}
        </p>
        <dl className={styles.stats}>
          <div><dt>Shifts</dt><dd>{profile.shifts.length}</dd></div>
          <div><dt>Quotas hit</dt><dd>{profile.hits}</dd></div>
          <div><dt>Badges</dt><dd>{profile.badges.length}</dd></div>
        </dl>
      </section>

      {!profile.shifts.length ? (
        <>
          <EmptyState
            pose="plan"
            title={self ? "Your first badge is one shift away" : "No finished shifts yet"}
            text={self
              ? "Badges, streaks and your activity show up here after your first finished shift."
              : `Badges, streaks and activity show up here after ${first}’s first finished shift.`}
          >
            {self && onShifts && <button type="button" className="btn compact" onClick={onShifts}>See shifts</button>}
          </EmptyState>
          {staffRow}
        </>
      ) : (
        <>
          <section className={"card card-pad " + styles.streak} aria-labelledby="streak-title">
            <div className="between">
              <h2 id="streak-title" className="field-head label">
                Week streak
                <Explain title="Week streak">
                  <p>Weeks in a row with at least one finished shift. The current week keeps the streak going until it ends.</p>
                </Explain>
              </h2>
              <span className="label">Best {profile.bestWeekStreak} {profile.bestWeekStreak === 1 ? "week" : "weeks"}</span>
            </div>
            <p className={styles.big}>
              {profile.weekStreak}<span> {profile.weekStreak === 1 ? "week" : "weeks"}</span>
            </p>
            <ol className={styles.weeks} aria-label="Last 12 weeks">
              {profile.weeks.map((w, i) => (
                <li key={w.start} data-on={w.worked ? "" : undefined} data-now={i === 11 ? "" : undefined}
                  aria-label={`Week of ${shortDay(w.start + "T12:00:00Z", "UTC")}: ${w.worked ? "worked" : "no shift"}`} />
              ))}
            </ol>
            {self && profile.streakAtRisk && (
              <Notice tone="warn">Work a shift before Sunday ends to keep your {profile.weekStreak}-week streak.</Notice>
            )}
          </section>

          <section className="stack gap-18" aria-labelledby="badges-title">
            <h2 id="badges-title" className="group-title">Badges</h2>
            {top.length > 0 ? (
              <div className={"card " + styles.badges}>
                {top.map((b) => (
                  <div key={b.id} className={styles.badgeCell}>
                    <BadgeMark id={b.id} level={b.level} />
                    <span className={styles.badgeName}>{b.name}</span>
                    <span className="label">{shortDay(b.earnedAt, zone)}</span>
                  </div>
                ))}
              </div>
            ) : null}
            <details className={"card " + styles.all}>
              <summary>
                <span className="strong">All achievements</span>
                <span className="label">{profile.progress.filter((p) => p.level).length} of {achievements.length} started</span>
              </summary>
              <div className="card-list">
                {[...profile.progress]
                  .sort((a, b) => Number(b.level < b.def.goals.length) - Number(a.level < a.def.goals.length) ||
                    b.value / b.def.goals[Math.min(b.level, b.def.goals.length - 1)] - a.value / a.def.goals[Math.min(a.level, a.def.goals.length - 1)])
                  .map((p) => <AchievementRow key={p.def.id} progress={p} />)}
              </div>
            </details>
          </section>

          <section className="stack gap-18" aria-labelledby="activity-title">
            <h2 id="activity-title" className="group-title">Activity</h2>
            <ol className="card card-list" role="list">
              {activity.map((item) => item.kind === "shift" ? (
                <li className="list-row" key={"s" + item.shift!.booking.id}>
                  <span className="well" aria-hidden="true"><CalendarCheck size={18} strokeWidth={1.8} /></span>
                  <span className="row-text">
                    <span className="ellipsis">{bookingTitle(item.shift!.booking)}</span>
                    <span className="label">
                      {[shortDay(item.shift!.booking.startsAt, zone), rolesText(item.shift!.roles), item.shift!.hit && "Quota hit"].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </li>
              ) : (
                <li className="list-row" key={"b" + item.badge!.id + item.badge!.level}>
                  <BadgeMark id={item.badge!.id} level={item.badge!.level} size="small" />
                  <span className="row-text">
                    <span>Earned {item.badge!.name}</span>
                    <span className="label">{shortDay(item.badge!.earnedAt, zone)}</span>
                  </span>
                </li>
              ))}
            </ol>
            {profile.activity.length > 5 && (
              <button type="button" className="btn ghost compact" onClick={() => setAllActivity((v) => !v)}>
                {allActivity ? "Show less" : `Show all ${profile.activity.length}`}
              </button>
            )}
          </section>
          {staffRow}
        </>
      )}

      {editingDetails && (
        <StaffDetailsSheet
          self={self}
          timeZone={zone}
          name={name}
          details={details}
          canChangeName={self || !(person && person.primaryOwner)}
          onClose={() => setEditingDetails(false)}
          onSave={async (input) => {
            if (self) await onAction({ action: "profile", ...input });
            else if (!(await withPin((pin) => onAction({ action: "profile", memberId, ...input, pin })))) return false;
            onSaved(self ? "Staff details saved" : `Saved ${first}’s details`);
            return true;
          }}
        />
      )}
    </SubPage>
  );
}
