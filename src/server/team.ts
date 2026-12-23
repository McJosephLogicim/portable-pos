import { isDeepStrictEqual } from "node:util";
import { and, asc, desc, eq, getTableColumns, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { newInviteCode } from "../lib/join-link";
import { applyPlan, bookingIds, checkOpenShiftRoster, PlanError, type PlanCommand } from "../lib/team";
import type { Booking, BusinessSummary, Me, Member } from "../lib/types";
import type { Transaction } from "./db";
import { RegisterError } from "./errors";
import { bookings, businesses, members, shifts } from "./schema";

/** The signed-in person. Email is set only once Supabase has confirmed it. */
export interface Actor {
  id: string;
  email?: string | null;
  /** The business picked in the app. Without it, the person's first business. */
  businessId?: string;
}

type BusinessRow = typeof businesses.$inferSelect;
type MemberRow = typeof members.$inferSelect;

export function presentMember(row: MemberRow, primaryOwnerId: string): Member {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    roles: row.roles,
    rate: row.rate,
    owner: row.owner,
    ...(row.userId === primaryOwnerId ? { primaryOwner: true } : {}),
    joined: Boolean(row.userId),
    ...(!row.userId && row.inviteCode ? { inviteCode: row.inviteCode } : {}),
    ...(row.photo ? { photo: row.photo } : {}),
    ...(row.details ? { details: row.details } : {}),
  };
}
export function presentMe(row: MemberRow): Me {
  return { memberId: row.id, name: row.name, roles: row.roles, owner: row.owner, rate: row.rate, ...(row.photo ? { photo: row.photo } : {}), ...(row.details ? { details: row.details } : {}) };
}
export function presentBooking(row: typeof bookings.$inferSelect): Booking {
  return {
    id: row.id,
    startsAt: new Date(row.startsAt).toISOString(),
    endsAt: new Date(row.endsAt).toISOString(),
    place: row.place,
    organizer: row.organizer,
    event: row.event,
    seats: row.seats,
    staff: row.staff,
    rent: row.rent,
    quota: row.quota,
    incentive: row.incentive,
  };
}

function ownerName(actor: Actor) {
  const local = actor.email?.split("@")[0]?.replace(/[._-]+/g, " ").trim();
  return local ? local.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 80) : "Owner";
}

/** Joins any invites sent to this person's confirmed email, on every business. */
async function claimInvites(tx: Transaction, actor: Actor) {
  if (!actor.email) return;
  await tx
    .update(members)
    .set({ userId: actor.id })
    .where(
      and(
        isNull(members.userId),
        sql`${members.email} <> ''`,
        eq(sql`lower(${members.email})`, actor.email.trim().toLowerCase()),
        sql`not exists (select 1 from portable_pos.members m where m.business_id = members.business_id and m.user_id = ${actor.id})`,
      ),
    );
}

/**
 * Join the team whose invite link this person opened. The link is the secret, so any signed-in
 * account can use it. A person's own invite works once. The team's open link works for anyone
 * until an owner turns it off or replaces it, and joins them as a team member, never an owner.
 * Someone already on that team just lands in it, and a person's own invite stays unused.
 */
export async function acceptInvite(tx: Transaction, actor: Actor, code: string) {
  const [row] = await tx.select().from(members).where(eq(members.inviteCode, code)).for("update");
  if (!row) return joinByTeamLink(tx, actor, code);
  if (row.userId) throw new RegisterError(404, "This invite link was used or removed. Ask the owner for a new one.");
  const [already] = await tx
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.businessId, row.businessId), eq(members.userId, actor.id)));
  if (!already) {
    // Keep their sign-in email on the team list, unless another invite on the team already has it.
    const email = actor.email?.trim().toLowerCase();
    const [taken] =
      row.email || !email
        ? [true]
        : await tx
            .select({ id: members.id })
            .from(members)
            .where(and(eq(members.businessId, row.businessId), eq(sql`lower(${members.email})`, email)));
    await tx
      .update(members)
      .set({ userId: actor.id, inviteCode: null, ...(taken ? {} : { email }) })
      .where(eq(members.id, row.id));
  }
  actor.businessId = row.businessId;
}

async function joinByTeamLink(tx: Transaction, actor: Actor, code: string) {
  const [business] = await tx.select().from(businesses).where(eq(businesses.teamInviteCode, code)).for("update");
  if (!business) throw new RegisterError(404, "This team link was turned off or replaced. Ask the owner for the new one.");
  actor.businessId = business.id;
  const team = await tx.select().from(members).where(eq(members.businessId, business.id));
  if (team.some((m) => m.userId === actor.id)) return;
  const email = actor.email?.trim().toLowerCase() ?? "";
  // An invite waiting for this email is theirs, with the name and pay the owner set.
  const invited = email && team.find((m) => !m.userId && m.email.toLowerCase() === email);
  if (invited) {
    await tx.update(members).set({ userId: actor.id, inviteCode: null }).where(eq(members.id, invited.id));
    return;
  }
  if (team.length >= 100) throw new RegisterError(409, "This team is full. Ask the owner to make room.");
  const emailTaken = email && team.some((m) => m.email.toLowerCase() === email);
  await tx.insert(members).values({
    id: crypto.randomUUID(),
    businessId: business.id,
    userId: actor.id,
    email: emailTaken ? "" : email,
    // A starting name from their email. They put their real name in with their staff details.
    name: actor.email ? ownerName(actor) : "New teammate",
    roles: ["cashier", "server"],
    owner: false,
  });
}

/** Turn the team's open link on with a fresh code, or off. Either way the old link stops working. */
export async function setTeamLink(tx: Transaction, businessId: string, on: boolean) {
  const teamInviteCode = on ? newInviteCode() : null;
  await tx.update(businesses).set({ teamInviteCode }).where(eq(businesses.id, businessId));
  return teamInviteCode;
}

/** Owners get a team row on each business they own, so they can work shifts. */
async function ownerRows(tx: Transaction, actor: Actor) {
  const owned = await tx
    .select({ id: businesses.id })
    .from(businesses)
    .leftJoin(members, and(eq(members.businessId, businesses.id), eq(members.userId, actor.id)))
    .where(and(eq(businesses.ownerId, actor.id), isNull(members.id)));
  for (const b of owned)
    await tx.insert(members).values({
      id: crypto.randomUUID(),
      businessId: b.id,
      userId: actor.id,
      email: actor.email ?? "",
      name: ownerName(actor),
      roles: ["cashier", "server"],
      owner: true,
    });
}

/** Every business this person is on, owned ones first, oldest first. */
export async function listBusinesses(tx: Transaction, actor: Actor): Promise<BusinessSummary[]> {
  const rows = await tx
    .select({
      id: businesses.id,
      name: businesses.name,
      owner: members.owner,
      // The rest of the settings is large, and this runs for every business on every sync.
      logo: sql<string | null>`${businesses.settings}->>'logo'`,
      brand: sql<string | null>`${businesses.settings}->>'brand'`,
    })
    .from(members)
    .innerJoin(businesses, eq(businesses.id, members.businessId))
    .where(eq(members.userId, actor.id))
    .orderBy(desc(members.owner), asc(businesses.createdAt), asc(businesses.id));
  return rows.map(({ logo, brand, ...business }) => ({
    ...business,
    ...(logo ? { logo } : {}),
    ...(brand ? { brand } : {}),
  }));
}

/** This person's row on the business picked in the app, or on their first one. */
async function memberOf(tx: Transaction, actor: Actor): Promise<MemberRow | undefined> {
  const [member] = await tx
    .select(getTableColumns(members))
    .from(members)
    .innerJoin(businesses, eq(businesses.id, members.businessId))
    .where(and(eq(members.userId, actor.id), actor.businessId ? eq(members.businessId, actor.businessId) : undefined))
    .orderBy(desc(eq(businesses.ownerId, actor.id)), asc(businesses.createdAt), asc(businesses.id))
    .limit(1);
  return member;
}

/** Join waiting invites and find the person's membership, without locking or loading the business. */
export async function joinedMember(tx: Transaction, actor: Actor) {
  await claimInvites(tx, actor);
  await ownerRows(tx, actor);
  return memberOf(tx, actor);
}

/**
 * Find the business this person is working in and lock it. Owners get a team row the
 * first time. An invited person joins the first time they sign in with that email.
 * Without a business id, prefer a business they created. Access changes don't switch registers.
 */
export async function resolveAccess(
  tx: Transaction,
  actor: Actor,
): Promise<{ business: BusinessRow; member: MemberRow } | null> {
  const joined = await joinedMember(tx, actor);
  if (!joined) return null;
  const [business] = await tx.select().from(businesses).where(eq(businesses.id, joined.businessId)).for("update");
  // Access can change while this request waits for the business lock.
  const [member] = business ? await tx.select().from(members).where(eq(members.id, joined.id)) : [];
  return business && member ? { business, member } : null;
}

/** Who is reading older records. Nothing is locked, and the menu and settings stay in the database. */
export async function readerAccess(tx: Transaction, actor: Actor) {
  const member = await memberOf(tx, actor);
  if (member) return { businessId: member.businessId, owner: member.owner, till: member.owner || member.roles.includes("cashier") };
  // A read before the owner row exists still sees the owner's business.
  const [owned] = await tx
    .select({ id: businesses.id })
    .from(businesses)
    .where(and(eq(businesses.ownerId, actor.id), actor.businessId ? eq(businesses.id, actor.businessId) : undefined))
    .orderBy(asc(businesses.createdAt), asc(businesses.id))
    .limit(1);
  return owned ? { businessId: owned.id, owner: true, till: true } : null;
}

/** Run a team or schedule command against the locked business. */
export async function runPlan(
  tx: Transaction,
  business: BusinessRow,
  me: Me,
  cmd: PlanCommand,
  inviteId?: string,
) {
  const memberRows = await tx.select().from(members).where(eq(members.businessId, business.id));
  const ids = bookingIds(cmd);
  const loaded = new Map<string, Booking>();
  const rows = [
    ...(ids.length
      ? await tx
          .select()
          .from(bookings)
          .where(and(eq(bookings.businessId, business.id), inArray(bookings.id, ids)))
      : []),
    ...(cmd.action === "removeMember" || cmd.action === "leaveTeam"
      ? await tx
          .select()
          .from(bookings)
          .where(and(eq(bookings.businessId, business.id), gt(bookings.startsAt, new Date().toISOString())))
      : []),
  ];
  for (const row of rows) loaded.set(row.id, presentBooking(row));
  if (cmd.action === "join") {
    const booking = loaded.get(cmd.bookingId);
    const [closed] = await tx.select({ id: shifts.id }).from(shifts).where(and(
      eq(shifts.businessId, business.id), eq(shifts.bookingId, cmd.bookingId), isNotNull(shifts.closedAt),
    )).limit(1);
    if (booking && closed) booking.tillClosed = true;
  }
  if (me.owner && cmd.action === "restoreBooking" &&
    isDeepStrictEqual(loaded.get(cmd.booking.id), { ...cmd.booking, rent: cmd.booking.rent ?? 0 }))
    return;
  const before = {
    members: memberRows.map((member) => presentMember(member, business.ownerId)),
    organizers: business.organizers,
    bookings: [...loaded.values()],
  };
  let after;
  try {
    after = applyPlan(before, me, cmd, Date.now(), inviteId);
    if (["booking", "deleteBooking", "editBookings", "deleteBookings", "assign", "leave", "leaveTeam", "removeMember"].includes(cmd.action)) {
      const openBookings = await tx.select({ id: bookings.id, staff: bookings.staff }).from(shifts)
        .innerJoin(bookings, and(eq(bookings.id, shifts.bookingId), eq(bookings.businessId, shifts.businessId)))
        .where(and(eq(shifts.businessId, business.id), isNull(shifts.closedAt), ids.length ? inArray(bookings.id, ids) : undefined));
      checkOpenShiftRoster(before, after, openBookings);
    }
  } catch (error) {
    if (error instanceof PlanError) throw new RegisterError(error.status, error.message);
    throw error;
  }
  // A booking id that belongs to another business must never be overwritten.
  if ((cmd.action === "booking" || cmd.action === "restoreBooking") && !loaded.has(cmd.booking.id)) {
    const [taken] = await tx.select({ id: bookings.id }).from(bookings).where(eq(bookings.id, cmd.booking.id));
    if (taken) throw new RegisterError(409, "That shift was already added.");
  }

  for (const m of before.members)
    if (!after.members.some((x) => x.id === m.id))
      await tx.delete(members).where(and(eq(members.id, m.id), eq(members.businessId, business.id)));
  for (const m of after.members) {
    const old = before.members.find((x) => x.id === m.id);
    if (!old)
      await tx.insert(members).values({
        id: m.id,
        businessId: business.id,
        email: m.email,
        name: m.name,
        roles: ["cashier", "server"],
        rate: m.rate,
        inviteCode: m.inviteCode ?? null,
      });
    else if (JSON.stringify(old) !== JSON.stringify(m))
      await tx
        .update(members)
        .set({ name: m.name, roles: ["cashier", "server"], rate: m.rate, owner: m.owner })
        .where(eq(members.id, m.id));
  }
  if (JSON.stringify(after.organizers) !== JSON.stringify(before.organizers))
    await tx.update(businesses).set({ organizers: after.organizers }).where(eq(businesses.id, business.id));
  for (const b of before.bookings)
    if (!after.bookings.some((x) => x.id === b.id))
      await tx.delete(bookings).where(and(eq(bookings.id, b.id), eq(bookings.businessId, business.id)));
  for (const b of after.bookings) {
    const old = before.bookings.find((x) => x.id === b.id);
    if (old && JSON.stringify(old) === JSON.stringify(b)) continue;
    const values = {
      startsAt: b.startsAt,
      endsAt: b.endsAt,
      place: b.place,
      organizer: b.organizer,
      event: b.event,
      seats: b.seats,
      staff: b.staff,
      rent: b.rent ?? 0,
      quota: b.quota,
      incentive: b.incentive,
    };
    if (old)
      await tx
        .update(bookings)
        .set(values)
        .where(and(eq(bookings.id, b.id), eq(bookings.businessId, business.id)));
    else await tx.insert(bookings).values({ id: b.id, businessId: business.id, ...values });
  }
  return cmd.action === "deleteBooking" ? loaded.get(cmd.bookingId) : undefined;
}
