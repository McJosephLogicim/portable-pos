"use client";

import { useMemo, useState } from "react";
import { CalendarCheck, Check, IdCard } from "lucide-react";
import { achievements, profileOf, type Badge, type Progress } from "@/lib/achievements";
import { BadgeButton, BadgeMark } from "./badge";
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

function monthYear(at: string, timeZone: string) {
  return new Intl.DateTimeFormat("en", { timeZone, month: "short", year: "numeric" }).format(new Date(at));
}
function shortDay(at: string, timeZone: string) {
  return new Intl.DateTimeFormat("en", { timeZone, weekday: "short", month: "short", day: "numeric" }).format(new Date(at));
}

/** One line of the achievements to-do list: the badge, what it takes, and a tick once it's earned. */
function TodoRow({ progress, index, earnedAt, zone }: { progress: Progress; index: number; earnedAt?: string; zone: string }) {
  const { def, value } = progress;
  const goal = def.goals[index];
  const earned = index < progress.level;
  const next = index === progress.level;
  return (
    <li className={"list-row " + styles.todo} data-earned={earned ? "" : undefined}>
      <BadgeMark id={def.id} level={index + 1} size="small" locked={!earned} />
      <span className="row-text">
        <span className={styles.todoName}>{def.names[index]}</span>
        <span className="label">{earned && earnedAt ? `Earned ${shortDay(earnedAt, zone)}` : def.todo(goal)}</span>
        {next && (
          <span className={styles.meter} role="meter" aria-valuemin={0} aria-valuemax={goal} aria-valuenow={Math.min(value, goal)}
            aria-label={`${Math.min(value, goal)} of ${goal}`}>
            <span style={{ width: `${Math.min(100, (value / goal) * 100)}%` }} />
          </span>
        )}
      </span>
      {earned ? (
        <span className={styles.check} aria-label="Earned"><Check size={14} strokeWidth={2.4} /></span>
      ) : next ? (
        <span className={"record-end " + styles.count}>{Math.min(value, goal)}/{goal}</span>
      ) : null}
    </li>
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
  const [allAchievements, setAllAchievements] = useState(false);
  const total = achievements.reduce((n, a) => n + a.goals.length, 0);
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
      {staffRow}
      <section className={"card " + styles.hero} aria-label={name}>
        <div className={styles.portrait}><Avatar id={memberId} name={name} large /></div>
        <h2 className={styles.name}>{name}{self && <span className="label"> · you</span>}</h2>
        <p className="label">
          {[access, profile.firstShift && "First shift " + monthYear(profile.firstShift, zone)].filter(Boolean).join(" · ")}
        </p>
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
        </>
      ) : (
        <>
          <section className="stack gap-18" aria-labelledby="stats-title">
            <h2 id="stats-title" className="group-title field-head">
              Performance
              <Explain title="Performance">
                <p>Worked out from finished shifts. The week streak counts weeks in a row with at least one shift; the current week keeps it alive until it ends.</p>
              </Explain>
            </h2>
            <dl className={"card " + styles.stats}>
              {[
                ["Shifts", String(profile.shifts.length)],
                ["Hours worked", String(Math.round(profile.hours))],
                ["Quotas hit", String(profile.hits)],
                ["Quota hit rate", profile.hitRate === null ? "–" : Math.round(profile.hitRate * 100) + "%"],
                ["Week streak", String(profile.weekStreak)],
                ["Best streak", String(profile.bestWeekStreak)],
              ].map(([label, value]) => (
                <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
              ))}
            </dl>
            {self && profile.streakAtRisk && (
              <Notice tone="warn">Work a shift before Sunday ends to keep your {profile.weekStreak}-week streak.</Notice>
            )}
          </section>

          <section className="stack gap-18" aria-labelledby="badges-title">
            <h2 id="badges-title" className="group-title">Badges</h2>
            {top.length > 0 ? (
              <div className={"card " + styles.badges} role="list" aria-label="Earned badges">
                {top.map((b) => (
                  <span key={b.id} role="listitem">
                    <BadgeButton id={b.id} level={b.level} detail={shortDay(b.earnedAt, zone)} />
                  </span>
                ))}
              </div>
            ) : null}
          </section>

          <section className="stack gap-18" aria-labelledby="todo-title">
            <h2 id="todo-title" className="group-title">
              Achievements <span className={styles.tally}>{profile.badges.length} of {total}</span>
            </h2>
            <ol className="card card-list" role="list">
              {profile.progress.flatMap((p) =>
                p.def.goals.flatMap((_, i) => (allAchievements || i <= p.level)
                  ? [<TodoRow key={p.def.id + i} progress={p} index={i} earnedAt={p.earnedAt[i]} zone={zone} />]
                  : []))}
            </ol>
            <button type="button" className="btn ghost compact" onClick={() => setAllAchievements((v) => !v)}>
              {allAchievements ? "Show fewer" : `Show all ${total}`}
            </button>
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
