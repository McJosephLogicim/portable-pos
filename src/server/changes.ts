import { createHash } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Revision } from "../lib/types";
import type { Transaction } from "./db";
import { bookings, businesses, completedOnboarding, expenses, members, sales, shifts } from "./schema";

/** How far back the snapshot shows scheduled shifts, and how many closed tills it carries. */
const windowDays = 62;
export const closedTills = 30;

export type Viewer = { userId: string; businessId: string; memberId: string; owner: boolean };
/** Whoever is signed in always has a row with their account on it. */
export function viewerOf(member: typeof members.$inferSelect): Viewer {
  return { userId: member.userId!, businessId: member.businessId, memberId: member.id, owner: member.owner };
}
export type View = { till?: string | null; deviceId?: string };

const revision = z.object({
  id: z.string().max(64),
  scope: z.string().max(64),
  tills: z.array(z.tuple([z.number().int(), z.string().max(40), z.number().int(), z.string().max(40)])).max(200),
  stale: z.boolean().optional(),
});

/**
 * What a phone says it already holds. Undefined: an app from before this existed, which gets every
 * record. Null: a phone that understands revisions but holds nothing it can trust.
 */
export function readKnown(input: unknown): Revision | null | undefined {
  if (typeof input !== "object" || !input || !("known" in input)) return;
  const parsed = revision.safeParse(input.known);
  return parsed.success ? parsed.data : null;
}

/** Scheduled shifts that ended before this are left out of the snapshot. */
export const windowStart = () => new Date(Date.now() - windowDays * 86400000).toISOString();

/** Tills whose receipts the snapshot carries: from the oldest running or recently closed one up. */
const tillsInRange = (businessId: string, columns: SQL) => sql`
  select ${columns} from ${shifts} where business_id = ${businessId} and number >= least(
    (select min(number) from ${shifts} where business_id = ${businessId} and closed_at is null),
    (select min(number) from (select number from ${shifts} where business_id = ${businessId} and closed_at is not null
      order by number desc limit ${closedTills}) latest))`;

const md5 = (parts: unknown[]) => createHash("md5").update(JSON.stringify(parts)).digest("hex");

/** Who is looking, and the app version and week. Each new week and deployment reloads everything once. */
function scopeOf(viewer: Viewer) {
  return md5([process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA, Math.floor(Date.now() / (7 * 86400000)),
    viewer.userId, viewer.businessId, viewer.memberId, viewer.owner]);
}

/**
 * A short mark that differs whenever this viewer's snapshot could. Postgres stamps every row it
 * inserts or updates with a new xmin, whoever writes it, so no write path has to remember to
 * report a change. Read it before the snapshot's own rows: a write landing between the two then
 * costs one extra reload instead of being missed.
 */
export async function markOf(tx: Transaction, viewer: Viewer, view: View) {
  const { businessId, userId } = viewer;
  const since = windowStart();
  const [row] = await tx.execute<{ mark: string }>(sql`
    with visible as (
      ${tillsInRange(businessId, sql`id`)}
      union select s.id from ${shifts} s join ${bookings} b on b.id = s.booking_id
        where s.business_id = ${businessId} and b.business_id = ${businessId} and b.ends_at >= ${since}
    )
    select md5(concat_ws('|',
      (select string_agg(concat_ws(',', m.id, m.xmin, b.xmin), ';' order by m.id)
        from ${members} m join ${businesses} b on b.id = m.business_id where m.user_id = ${userId}),
      (select count(*) from ${completedOnboarding} where user_id = ${userId}),
      (select concat_ws(',', count(*), sum(hashtextextended(concat(id, xmin), 0))) from ${members} where business_id = ${businessId}),
      (select concat_ws(',', count(*), count(*) filter (where ends_at >= ${since}),
        sum(hashtextextended(concat(id, xmin), 0))) from ${bookings} where business_id = ${businessId}),
      (select concat_ws(',', count(*), sum(hashtextextended(concat(id, xmin), 0))) from ${shifts} where business_id = ${businessId}),
      -- One index lookup per till, so other businesses' receipts are never read.
      (select concat_ws(',', sum(receipts.n), sum(receipts.hash), sum(spent.n), sum(spent.hash)) from visible
        cross join lateral (select count(*) n, sum(hashtextextended(concat(id, xmin), 0)) hash from ${sales} where shift_id = visible.id) receipts
        cross join lateral (select count(*) n, sum(hashtextextended(concat(id, xmin), 0)) hash from ${expenses} where shift_id = visible.id) spent)
    )) as mark`);
  return md5([scopeOf(viewer), view.till, view.deviceId, row.mark]);
}

/** The tills in a snapshot, and which of their records this phone already holds. */
export async function changesSince(tx: Transaction, viewer: Viewer, view: View, currency: string, known: Revision | null) {
  const id = await markOf(tx, viewer, view);
  const scope = scopeOf(viewer);
  // Someone else's records, another role's or an older app's are no base to build on.
  const base = known?.scope === scope ? known : null;
  const before = new Map(base?.tills.map((till) => [till[0], till]));
  const rows = await tx.execute<{ number: number; open: boolean; state: string; last: number; receipts: string; held: string }>(sql`
    with recent as (
      ${tillsInRange(viewer.businessId, sql`id, number, closed_at, xmin::text as state`)}
    ), held as (
      select (value->>0)::int as number, (value->>2)::int as last from jsonb_array_elements(${JSON.stringify(base?.tills ?? [])}::jsonb)
    )
    select recent.number, recent.closed_at is null as open, recent.state, receipts.* from recent
      left join held on held.number = recent.number
      cross join lateral (
        select coalesce(max(sequence), 0) as last,
          coalesce(sum(hashtextextended(concat(id, xmin), 0)), 0)::text as receipts,
          coalesce(sum(hashtextextended(concat(id, xmin), 0)) filter (where sequence <= held.last), 0)::text as held
        from ${sales} where shift_id = recent.id
      ) receipts`);
  const revision: Revision = {
    id, scope,
    ...(base ? { base: base.id } : {}),
    tills: rows.map((till): Revision["tills"][number] => [till.number, till.state + currency, till.last, till.receipts]),
  };
  return {
    revision,
    /** Closed tills the phone holds exactly as they are now. */
    heldTills: rows.filter((till) => !till.open && before.get(till.number)?.[1] === till.state + currency).map((till) => till.number),
    /** Where to start reading each till's receipts. A till with nothing new is left out. */
    receipts: base ? rows.flatMap((till): [number, number][] => {
      const held = before.get(till.number);
      const after = held && held[3] === till.held ? held[2] : 0;
      return till.last > after ? [[till.number, after]] : [];
    }) : undefined,
  };
}
