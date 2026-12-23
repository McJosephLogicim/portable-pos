import { readOfflineCommand } from "./offline-command";
import { checkClosingNeeds } from "../lib/closing-needs";
import { reopenShift, reopenShiftProblem } from "../lib/reopen-shift";
import { commandBase, commandBookingIds, digest } from "../lib/offline-command";
import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { adjustTillCount } from "../lib/till-counts";
import { checkCount } from "../lib/cash";
import { changeMenuCategories, menuCategoryNames } from "../lib/menu-categories";
import { changeMenuItem, checkClosing, boothKey, checkOpening, mergeLeftovers, openingOrigin, openingStockModel, rentExpenseProblem, setShiftStock, updateShiftMenu } from "../lib/domain";
import {
  currencyDigits,
  defaultSettings,
  legacyShiftSettings,
  mergeShiftSettings,
} from "../lib/settings";
import { batchIngredientProblem, hasStockCostAmounts, pricingInCurrency, withoutMenuCosts, withoutStockCosts } from "../lib/stock";
import { isOnShift, linkBookingProblem, normalEmail, ownerPlanActions, planActions, startProblem, walkInBooking, type PlanCommand } from "../lib/team";
import { sourceMatches } from "../lib/expense-source";
import { detailPhotos } from "../lib/staff-details";
import type { RegisterResponse, StockItem } from "../lib/types";
import { getDb, type Transaction } from "./db";
import { ensure } from "./errors";
import { parseCommand, readTill, validateMenu } from "./input";
import { sendInvitationEmail } from "./invitation-email";
import { hashPin, verifyPin } from "./pin";
import { bookings, businesses, completedOnboarding, expenses, images, members, offlineCommands, sales, shifts, syncedEvents } from "./schema";
import { activeTill, presentExpense, presentSale, presentShift, snapshot as baseSnapshot, tillBooking } from "./snapshot";
import { markOf, readKnown, viewerOf } from "./changes";
import { applyEvents, claimRegisterEvent, closingFigures } from "./sync";
import { acceptInvite, joinedMember, listBusinesses, presentBooking, presentMe, resolveAccess, runPlan, setTeamLink, type Actor } from "./team";

const ownerActions = ["menu", "saveMenuCategory", "removeMenuCategories", "removeMenuItem", "restoreMenuItem", "settings", "mode", "mergeStock", "fixExpense", "teamLink", "transferOwnership", ...ownerPlanActions];
const pinActions = ["reverse", "close", "reopen", ...ownerActions];

async function checkBoothPhotos(tx: Transaction, businessId: string, photos: string[] = []) {
  if (!photos.length) return;
  const ids = [...new Set(photos.map((url) => url.slice("/api/proofs/".length)))];
  const found = await tx.select({ id: images.id }).from(images)
    .where(and(inArray(images.id, ids), eq(images.businessId, businessId), eq(images.private, true)));
  ensure(found.length === ids.length, "A booth photo is unavailable. Add it again.", 400);
}

async function deleteBusiness(tx: Transaction, businessId: string) {
  const [open] = await tx.select({ id: shifts.id }).from(shifts)
    .where(and(eq(shifts.businessId, businessId), isNull(shifts.closedAt))).limit(1);
  ensure(!open, "Close all open tills before deleting this business.", 409);

  const shiftIds = tx.select({ id: shifts.id }).from(shifts).where(eq(shifts.businessId, businessId));
  await tx.delete(sales).where(inArray(sales.shiftId, shiftIds));
  await tx.delete(expenses).where(inArray(expenses.shiftId, shiftIds));
  await tx.delete(syncedEvents).where(inArray(syncedEvents.shiftId, shiftIds));
  await tx.delete(shifts).where(eq(shifts.businessId, businessId));
  await tx.delete(bookings).where(eq(bookings.businessId, businessId));
  // Profile photos and IDs belong to the person, who may be on other businesses.
  await tx.update(images).set({ businessId: null }).where(and(eq(images.businessId, businessId), isNotNull(images.userId)));
  await tx.delete(images).where(eq(images.businessId, businessId));
  await tx.delete(members).where(eq(members.businessId, businessId));
  await tx.delete(businesses).where(eq(businesses.id, businessId));
}

async function addWalkIn(
  tx: Transaction,
  businessId: string,
  me: ReturnType<typeof presentMe>,
  input: { place?: string; hours: number },
  at?: number,
  id?: string,
) {
  const b = walkInBooking(input, me, at);
  if (id) b.id = id;
  await tx.insert(bookings).values({
    id: b.id,
    businessId,
    startsAt: b.startsAt,
    endsAt: b.endsAt,
    place: b.place,
    organizer: null,
    event: null,
    seats: b.seats,
    staff: b.staff,
  });
  return b.id;
}

/**
 * True when a phone checking in already holds everything it would be sent. Phones ask every 30
 * seconds, so this reads one short mark and leaves the register itself alone.
 */
export async function unchangedSince(actor: Actor, input: unknown): Promise<boolean> {
  const known = readKnown(input);
  if (!known || known.stale || (input as { action?: unknown }).action !== "bootstrap") return false;
  return getDb().transaction(async (tx) => {
    const member = await joinedMember(tx, actor);
    return Boolean(member && known.id === await markOf(tx, viewerOf(member), readTill(input)));
  });
}

export async function runCommand(
  who: string | Actor,
  input: unknown,
): Promise<RegisterResponse & { nextSales?: string }> {
  const actor: Actor = typeof who === "string" ? { id: who } : { ...who };
  const known = readKnown(input);
  const offline = await readOfflineCommand(actor, input);
  if (offline) input = offline.input;
  const occurredAt = new Date(Math.min(Date.now(), offline ? Date.parse(offline.request.at) : Date.now())).toISOString();
  let replay = false;
  const cmd = parseCommand(input);
  const view = readTill(input);
  if (cmd.action === "deleteBusiness" && !offline) {
    await verifyPin(cmd.businessId, cmd.pin, {
      userId: actor.id,
      run: (tx) => deleteBusiness(tx, cmd.businessId),
    });
  }
  const selfAction = cmd.action === "leave" || cmd.action === "role" || cmd.action === "profile";
  if (pinActions.includes(cmd.action) || selfAction || (offline && cmd.action === "deleteBusiness")) {
    // Joining by invite happens here too, so the PIN is checked against the right business.
    const access = await getDb().transaction((tx) => resolveAccess(tx, actor));
    ensure(access, "Create your business first.", 404);
    actor.businessId = access.business.id;
    // Taking yourself off a shift needs no PIN. Taking someone else off does.
    // Your own profile needs no PIN, and nobody else's can be changed at all (checked below).
    if (!selfAction || (cmd.action !== "profile" && cmd.memberId !== access.member.id)) {
      const pin = "pin" in cmd ? cmd.pin : undefined;
      ensure(pin, "Enter the owner PIN.", 403);
      await verifyPin(access.business.id, pin);
    }
  }

  const data = await getDb().transaction(async (tx) => {
    let joinedExistingTill = false;
    const snapshot = async (access: Parameters<typeof baseSnapshot>[1]) => {
      // First, because it marks what the phone will hold before reading any of it.
      const register = await baseSnapshot(tx, access, view, {
        known,
        // These leave the business row as it was just read.
        asRead: cmd.action === "bootstrap" || cmd.action === "sync",
      });
      const [completion] = await tx.select({ userId: completedOnboarding.userId })
        .from(completedOnboarding).where(eq(completedOnboarding.userId, actor.id));
      return {
        ...register,
        businesses: await listBusinesses(tx, actor),
        onboardingComplete: Boolean(completion),
        ...(joinedExistingTill ? { joinedExistingTill } : {}),
      };
    };
    if (offline?.finishedExit || (cmd.action === "deleteBusiness" && !offline)) return snapshot(null);
    if (cmd.action === "setup" && !offline) {
      if (cmd.id) {
        // Another business: the new one is what the app works in from now on.
        await tx
          .insert(businesses)
          .values({
            id: cmd.id,
            ownerId: actor.id,
            name: cmd.name,
            currency: cmd.currency,
            timeZone: cmd.timeZone,
            pinHash: await hashPin(cmd.pin),
          })
          .onConflictDoNothing({ target: businesses.id });
        actor.businessId = cmd.id;
      } else {
        const [onTeam] = await tx.select().from(members).where(eq(members.userId, actor.id)).limit(1);
        const [owns] = await tx.select({ id: businesses.id }).from(businesses).where(eq(businesses.ownerId, actor.id)).limit(1);
        if (!onTeam && !owns)
          await tx.insert(businesses).values({
            ownerId: actor.id,
            name: cmd.name,
            currency: cmd.currency,
            timeZone: cmd.timeZone,
            pinHash: await hashPin(cmd.pin),
          });
        else ensure(owns, "This account is already on a team. Add your own business from Settings.", 409);
      }
    }
    if (cmd.action === "acceptInvite") await acceptInvite(tx, actor, cmd.code);
    if (cmd.action === "leaveTeam") actor.businessId = cmd.businessId;
    // The business is the write lock for its register. Independent sellers never
    // block each other. Snapshots are taken while the same lock is still held.
    const access = await resolveAccess(tx, actor);
    if (offline) {
      const { request, fingerprint } = offline;
      ensure(access && access.business.id === request.businessId && access.member.id === request.memberId, "This membership has changed.", 403);
      const inserted = await tx.insert(offlineCommands).values({ id: request.id, businessId: request.businessId, fingerprint })
        .onConflictDoNothing().returning({ id: offlineCommands.id });
      if (!inserted.length) {
        const [prior] = await tx.select().from(offlineCommands).where(eq(offlineCommands.id, request.id));
        ensure(prior?.fingerprint === fingerprint, "This saved change has a different identity.", 409);
        replay = true;
        if (cmd.action === "open") view.till = cmd.bookingId;
        return snapshot(access);
      }
      if (cmd.action === "deleteBusiness") {
        ensure(access.business.ownerId === actor.id && cmd.businessId === access.business.id, "Only the primary owner can delete this business.", 403);
        await deleteBusiness(tx, cmd.businessId);
        return snapshot(null);
      }
      if (cmd.action === "setup") {
        await tx.insert(businesses).values({ id: request.id, ownerId: actor.id, name: cmd.name, currency: cmd.currency,
          timeZone: cmd.timeZone, pinHash: await hashPin(cmd.pin) });
        await resolveAccess(tx, { ...actor, businessId: request.id });
        return snapshot(access);
      }
      if (offline.join) {
        const result = await snapshot(access);
        ensure(result.shift && result.shift.id === view.till, "This till closed or your assignment changed.", 409);
        return result;
      }
      const business = access.business;
      const bookingIds = commandBookingIds(cmd);
      const rows = bookingIds.length ? await tx.select().from(bookings)
        .where(and(eq(bookings.businessId, business.id), inArray(bookings.id, bookingIds))) : [];
      const found = new Map(rows.map((row) => [row.id, presentBooking(row)]));
      const base = commandBase(cmd.action, { ...business, settings: business.settings ?? defaultSettings(business.currency) },
        business.menu, business.organizers, bookingIds.map((id) => found.get(id)));
      if (base !== undefined) ensure(request.before === await digest(base),
        "Someone edited this business while you were offline. Review the latest version and reapply your change.", 409);
    }
    if (cmd.action === "bootstrap" || cmd.action === "setup" || cmd.action === "acceptInvite")
      return snapshot(access);
    if (cmd.action === "leaveTeam") {
      if (access) await runPlan(tx, access.business, presentMe(access.member), cmd);
      return snapshot(null);
    }
    ensure(access, "Create your business first.", 404);
    const { business, member } = access;
    const me = presentMe(member);
    const primaryOwner = member.userId === business.ownerId;
    if (cmd.action === "completeOnboarding") {
      ensure(me.owner, "Only a business owner can finish this setup.", 403);
      await tx.insert(completedOnboarding).values({ userId: actor.id }).onConflictDoNothing();
      return snapshot(access);
    }
    ensure(!ownerActions.includes(cmd.action) || me.owner, "Only the owner can change this.", 400);
    if (cmd.action === "teamLink") {
      const teamInviteCode = await setTeamLink(tx, business.id, cmd.on);
      return snapshot({ ...access, business: { ...business, teamInviteCode } });
    }
    if (cmd.action === "transferOwnership") {
      // One write under the business lock: the owner changes hands and both keep owner access,
      // so the team always has exactly one owner.
      ensure(primaryOwner, "Only the owner can transfer ownership.", 403);
      const [target] = await tx.select().from(members)
        .where(and(eq(members.id, cmd.memberId), eq(members.businessId, business.id)));
      ensure(target?.userId, "That person isn't on this team.", 404);
      ensure(target.id !== member.id, "You already own this business.", 409);
      ensure(target.owner, "Make them a co-owner first.", 409);
      await tx.update(businesses).set({ ownerId: target.userId }).where(eq(businesses.id, business.id));
      await tx.update(members).set({ owner: true }).where(inArray(members.id, [member.id, target.id]));
      return snapshot({ business: { ...business, ownerId: target.userId }, member: { ...member, owner: true } });
    }
    /** Every booth's open shift. */
    const openShifts = () =>
      tx.select().from(shifts).where(and(eq(shifts.businessId, business.id), isNull(shifts.closedAt)));
    /** The open shift this phone is running, if any. */
    const tillShift = async (running?: Awaited<ReturnType<typeof openShifts>>) =>
      activeTill(tx, running ?? await openShifts(), view, { id: me.memberId, primaryOwner });

    if ((planActions as readonly string[]).includes(cmd.action)) {
      const deleted = await runPlan(tx, business, me, cmd as PlanCommand, offline?.request.id);
      if (deleted) return { ...(await snapshot(access)), deletedRecord: { kind: "booking" as const, booking: deleted } };
      return snapshot(access);
    }

    if (cmd.action === "menu" || cmd.action === "removeMenuItem" || cmd.action === "restoreMenuItem" ||
      cmd.action === "saveMenuCategory" || cmd.action === "removeMenuCategories") {
      const settings = business.settings ?? defaultSettings(business.currency);
      let menu, deletedRecord, menuCategories;
      if (cmd.action === "menu") {
        menu = cmd.menu;
      } else if (cmd.action === "saveMenuCategory" || cmd.action === "removeMenuCategories") {
        try {
          ({ menu, menuCategories } = changeMenuCategories(business.menu, settings.menuCategories, cmd));
        } catch (error) {
          ensure(false, (error as Error).message, 409);
        }
      } else {
        if (cmd.action === "restoreMenuItem" &&
          isDeepStrictEqual(business.menu.find((item) => item.id === cmd.item.id), cmd.item))
          return snapshot(access);
        try {
          ({ menu, deletedRecord } = changeMenuItem(business.menu, cmd));
        } catch (error) {
          ensure(false, (error as Error).message, 409);
        }
        if (cmd.action === "restoreMenuItem") validateMenu(menu);
      }
      const problem = batchIngredientProblem(menu, business.settings?.stockItems);
      if (problem) ensure(false, problem);
      menuCategories ??= menuCategoryNames(menu, menuCategoryNames(business.menu, settings.menuCategories));
      await tx
        .update(businesses)
        .set({ menu, settings: { ...settings, menuCategories } })
        .where(eq(businesses.id, business.id));
      if (menu === business.menu) return snapshot(access);
      // Every booth running now gets the change. Counts asked for on this phone go to its own shift;
      // the others start new stock items from their saved amount.
      const till = await tillShift();
      for (const open of await openShifts()) {
        const appliedAt = occurredAt;
        const next = updateShiftMenu(
          presentShift(open, business.currency),
          menu,
          cmd.action === "menu" && open.id === till?.id ? cmd.stock : undefined,
          business.settings?.stockItems,
          appliedAt,
        );
        const menuChanged = !isDeepStrictEqual(next.menu, open.menu);
        if (menuChanged || !isDeepStrictEqual(next.stockSets ?? null, open.stockSets)) {
          await tx
            .update(shifts)
            .set({
              menu: next.menu,
              stockSets: next.stockSets ?? null,
              settings: next.settings,
              ...(menuChanged ? { menuHistory: [...open.menuHistory, {
                id: offline?.request.id ?? crypto.randomUUID(),
                appliedAt,
                previousMenu: open.menu,
              }] } : {}),
            })
            .where(eq(shifts.id, open.id));
        }
      }
      return { ...(await snapshot(access)), deletedRecord };
    } else if (cmd.action === "mode") {
      await tx
        .update(businesses)
        .set({ settings: { ...(business.settings ?? defaultSettings(business.currency)), mode: cmd.mode } })
        .where(eq(businesses.id, business.id));
    } else if (cmd.action === "settings") {
      const problem = batchIngredientProblem(business.menu, cmd.settings.stockItems);
      if (problem) ensure(false, problem);
      const running = await openShifts();
      const till = await tillShift();
      if (cmd.currency !== business.currency) {
        ensure(!running.length, running.length > 1 ? "Close every open shift before changing currency." : "Close the shift before changing currency.", 409);
        ensure(
          !business.menu.length ||
            currencyDigits(cmd.currency) === currencyDigits(business.currency),
          `${cmd.currency} uses different decimals. Clear the menu first or keep ${business.currency}.`,
          409,
        );
        ensure(
          !hasStockCostAmounts(cmd.settings) ||
            currencyDigits(cmd.currency) === currencyDigits(business.currency),
          `${cmd.currency} uses different decimals. Clear the stock and batch costs first or keep ${business.currency}.`,
          409,
        );
      }
      await tx
        .update(businesses)
        .set({
          name: cmd.name,
          currency: cmd.currency,
          timeZone: cmd.timeZone,
          settings: {
            ...pricingInCurrency(cmd.settings, business.currency, cmd.currency),
            stockLists: cmd.settings.stockLists ?? business.settings?.stockLists,
            menuCategories: business.settings?.menuCategories,
            mode: business.settings?.mode,
          },
        })
        .where(eq(businesses.id, business.id));
      // The till applies new checkout settings right away. The client syncs every pending
      // receipt before this command, and anything removed stays in the snapshot switched
      // off, so receipts already priced on another path still validate.
      for (const open of running) {
        const settings = mergeShiftSettings(
          open.settings ?? legacyShiftSettings(business.currency),
          cmd.settings,
        );
        // "Left this shift" is what this phone's booth has. Other booths keep theirs.
        const next = cmd.stockNow && open.id === till?.id
          ? setShiftStock({ ...presentShift(open, business.currency), settings }, cmd.settings.stockItems, cmd.stockNow, occurredAt)
          : undefined;
        await tx
          .update(shifts)
          .set({
            settings: next?.settings ?? settings,
            ...(next?.stockSets ? { stockSets: next.stockSets } : {}),
          })
          .where(eq(shifts.id, open.id));
      }
    } else if (cmd.action === "sync") {
      const syncIssues = await applyEvents(tx, business.id, business.currency, cmd.events, { memberId: member.id, deviceId: cmd.deviceId, primaryOwner });
      return { ...(await snapshot(access)), ...(syncIssues.length ? { syncIssues } : {}) };
    } else if (cmd.action === "open") {
      const { bookingId } = cmd;
      // Booths run side by side, each on its own phone. A shift already open on another
      // phone is joined, not opened twice.
      const running = await openShifts();
      const joined = bookingId && running.find((s) => s.bookingId === bookingId);
      const mine = await tillShift(running);
      ensure(!mine || (joined && mine.id === joined.id), "Close the current shift on this phone before starting another.", 409);
      const settings = business.settings ?? defaultSettings(business.currency);
      const checklist = settings.checklist ?? [];
      let extraStockItems: StockItem[] = [];
      let stock, openingCount, stockOrigin;
      if (!joined || offline) {
        ensure(
          business.menu.length,
          "Add a menu item before opening the till.",
        );
        const handoffShiftId = offline?.request.handoffShiftId;
        // Stock only carries over between shifts of the same organizer and event.
        const [booth] = bookingId ? await tx.select({ organizer: bookings.organizer, event: bookings.event }).from(bookings)
          .where(and(eq(bookings.id, bookingId), eq(bookings.businessId, business.id))) : [];
        // Replaying sales needs the handoff the phone used when it opened the till.
        const [found] = (offline || !booth) && !handoffShiftId ? [] : await tx.select({ shift: shifts }).from(shifts)
          .leftJoin(bookings, eq(bookings.id, shifts.bookingId))
          .where(and(eq(shifts.businessId, business.id), isNotNull(shifts.closedAt),
            handoffShiftId ? eq(shifts.id, handoffShiftId) : and(
              isNotNull(bookings.id), ne(shifts.bookingId, bookingId!),
              sql`${bookings.organizer}->>'id' is not distinct from ${booth.organizer?.id ?? null}`,
              sql`${bookings.event}->>'id' is not distinct from ${booth.event?.id ?? null}`,
            )))
          .orderBy(desc(shifts.number)).limit(1);
        const previous = found?.shift;
        ensure(!handoffShiftId || previous, "The closing counts used to open this till are unavailable.", 409);
        const model = openingStockModel(business.menu, settings.stockItems, previous && presentShift(previous, business.currency));
        extraStockItems = model.extra;
        try {
          stock = checkOpening(business.menu, settings.stockItems, checklist, cmd.stock, cmd.checked, model);
          stockOrigin = openingOrigin(model, cmd.stock, stock, previous && presentShift(previous, business.currency));
          openingCount = checkCount(cmd.openingCount, cmd.openingCash);
        } catch (error) {
          ensure(false, (error as Error).message);
        }
      }
      ensure(bookingId, "Pick a scheduled shift to start. Add one on Shifts first.");
      const [booking] = await tx
        .select({ startsAt: bookings.startsAt, staff: bookings.staff })
        .from(bookings)
        .where(and(eq(bookings.id, bookingId), eq(bookings.businessId, business.id)));
      ensure(booking, "That scheduled shift was removed.", 404);
      ensure(isOnShift(booking, me.memberId), "You need to be on this shift to use its till.", 403);
      if (joined) {
        ensure(!offline || joined.id === bookingId, "This shift already has a different till. Your local records are still saved.", 409);
        if (offline) {
          ensure(isDeepStrictEqual(joined.menuHistory[0]?.previousMenu ?? joined.menu, withoutMenuCosts(business.menu)),
            "Another phone opened this till with a different menu. Review its register before syncing sales.", 409);
          ensure(joined.openingCash === cmd.openingCash && isDeepStrictEqual(joined.stock ?? {}, stock),
            "Another phone opened this till with different counts. Review the opening float and stock.", 409);
        }
        view.till = joined.id;
        joinedExistingTill = true;
      } else {
        const [closed] = await tx
          .select({ id: shifts.id })
          .from(shifts)
          .where(and(
            eq(shifts.businessId, business.id),
            eq(shifts.bookingId, bookingId),
            isNotNull(shifts.closedAt),
          ))
          .limit(1);
        ensure(!closed, "This shift already closed. Open its details on Shifts.", 409);
        const problem = startProblem(booking, business.timeZone);
        ensure(!problem, problem ?? "", 409);
        const [last] = await tx
          .select({ number: shifts.number })
          .from(shifts)
          .where(eq(shifts.businessId, business.id))
          .orderBy(desc(shifts.number))
          .limit(1);
        const { mode: _mode, menuCategories: _categories, ...checkoutSettings } = withoutStockCosts(settings);
        // A relinked legacy till can already own the preferred id for this booking.
        await checkBoothPhotos(tx, business.id, cmd.openingPhotos);
        const [used] = await tx.select({ id: shifts.id }).from(shifts).where(eq(shifts.id, bookingId));
        ensure(!offline || !used, "This shift was relinked. Open its current till before syncing new records.", 409);
        const [opened] = await tx.insert(shifts).values({
          id: used ? undefined : bookingId,
          stock: stock && Object.keys(stock).length ? stock : null,
          stockOrigin: stockOrigin ?? null,
          openingCount: openingCount ?? null,
          openingPhotos: cmd.openingPhotos ?? null,
          openedBy: me.name || null,
          tillDevices: { [member.id]: [cmd.deviceId] },
          bookingId,
          checklist: checklist.map((c) => c.text),
          businessId: business.id,
          deviceId: cmd.deviceId,
          openingCash: cmd.openingCash,
          number: (last?.number ?? 0) + 1,
          openedAt: occurredAt,
          menu: withoutMenuCosts(business.menu),
          settings: {
            ...checkoutSettings,
            ...(extraStockItems.length ? { stockItems: [...(checkoutSettings.stockItems ?? []), ...extraStockItems] } : {}),
            currency: business.currency,
          },
        }).returning({ id: shifts.id });
        view.till = opened.id;
      }
      if ((!joined || offline) && cmd.expenses?.length) {
        const shiftId = view.till;
        const by = me.name.slice(0, 80) || undefined;
        await applyEvents(tx, business.id, business.currency, cmd.expenses.map((expense) => ({
          type: "expense",
          id: expense.id,
          shiftId,
          expense: { ...expense, shiftId, by },
        })), { memberId: member.id, deviceId: cmd.deviceId, primaryOwner });
      }
    } else if (cmd.action === "adjustTill") {
      const open = await tillShift();
      ensure(open && open.id === cmd.shiftId, "Reopen the active till to change its counts.", 409);
      if (!await claimRegisterEvent(tx, open.id, cmd.requestId, { action: cmd.action, change: cmd.change })) return snapshot(access);
      const sold = cmd.change.kind === "stock" ? (await tx.select().from(sales).where(eq(sales.shiftId, open.id))).map(presentSale) : [];
      const teammates = cmd.change.kind === "float" && cmd.change.addition?.source === "pocket"
        ? await tx.select({ id: members.id, name: members.name }).from(members)
          .where(and(eq(members.businessId, business.id), isNotNull(members.userId))) : [];
      let next;
      try {
        next = adjustTillCount(presentShift(open, business.currency), sold, business.settings?.stockItems, cmd.change, {
          id: cmd.requestId, at: occurredAt, by: member.name,
          payments: (business.settings ?? defaultSettings(business.currency)).payments, teammates,
        });
      } catch (error) {
        ensure(false, (error as Error).message, 409);
      }
      await tx.update(shifts).set(cmd.change.kind === "float"
        ? { openingCash: next.openingCash, openingCount: next.openingCount ?? null, floatAdditions: next.floatAdditions ?? null }
        : { stockSets: next.stockSets, settings: next.settings }).where(eq(shifts.id, open.id));
    } else if (cmd.action === "mergeStock") {
      const rows = await tx
        .select()
        .from(shifts)
        .where(and(eq(shifts.businessId, business.id), inArray(shifts.id, cmd.shiftIds)));
      ensure(rows.length === new Set(cmd.shiftIds).size, "A shift you picked isn't on this account anymore.", 404);
      ensure(rows.every((r) => r.closedAt), "Close every shift you picked before merging what's left.", 409);
      ensure(rows.every((r) => !r.mergedAt), "Some of these leftovers were already merged. Open the list again.", 409);
      const boothIds = [...new Set(rows.flatMap((r) => r.bookingId ? [r.bookingId] : []))];
      const booths = boothIds.length ? await tx.select({ id: bookings.id, organizer: bookings.organizer, event: bookings.event })
        .from(bookings).where(and(eq(bookings.businessId, business.id), inArray(bookings.id, boothIds))) : [];
      const boothOf = new Map(booths.map((b) => [b.id, boothKey(b)]));
      ensure(new Set(rows.map((r) => (r.bookingId && boothOf.get(r.bookingId)) ?? boothKey(null))).size <= 1,
        "Merge shifts from one organizer and event at a time.", 409);
      const settings = business.settings ?? defaultSettings(business.currency);
      const total = mergeLeftovers(rows.map((r) => presentShift(r, business.currency)), settings.stockItems);
      ensure(Object.keys(total).length, "These shifts didn't track any stock or prep items.", 409);
      await tx
        .update(businesses)
        .set({
          settings: {
            ...settings,
            stockItems: settings.stockItems?.map((item) => (item.id in total ? { ...item, onHand: total[item.id] } : item)),
          },
        })
        .where(eq(businesses.id, business.id));
      await tx
        .update(shifts)
        .set({ mergedAt: new Date().toISOString() })
        .where(inArray(shifts.id, rows.map((r) => r.id)));
    } else if (cmd.action === "profile") {
      const target = cmd.memberId ?? member.id;
      // Name, photo and staff details belong to the person: nobody else edits them, owners included.
      // They're one profile for the account: saving here updates every business it's on (0024 triggers).
      ensure(target === member.id, "Only you can change your own profile.", 403);
      ensure(cmd.photo !== undefined || cmd.name || cmd.details, "Nothing to change.");
      await tx
        .update(members)
        .set({
          ...(cmd.photo !== undefined ? { photo: cmd.photo } : {}),
          ...(cmd.name ? { name: cmd.name } : {}),
          ...(cmd.details ? { details: cmd.details } : {}),
        })
        .where(and(eq(members.id, target), eq(members.businessId, business.id)));
      // ID photos open only for the person they belong to and the owners.
      const ids = detailPhotos(cmd.details).map((url) => url.slice("/api/proofs/".length));
      if (ids.length)
        await tx.update(images).set({ memberId: target, userId: member.userId })
          .where(and(inArray(images.id, ids), eq(images.private, true),
            or(eq(images.businessId, business.id), eq(images.userId, member.userId!))));
    } else if (cmd.action === "link") {
      const open = await tillShift();
      ensure(open, "Open the till first.", 409);
      if (!await tillBooking(tx, open)) {
        const bookingId = await addWalkIn(tx, business.id, me, cmd.newShift, Date.parse(open.openedAt), offline?.request.id);
        await tx.update(shifts).set({ bookingId }).where(eq(shifts.id, open.id));
      }
    } else if (cmd.action === "linkBooking") {
      const running = await openShifts();
      const open = running.find((till) => till.id === cmd.shiftId);
      ensure(open, "The till changed. Open Shifts again to choose a shift.", 409);
      const mine = await tillShift(running);
      const currentBooking = await tillBooking(tx, open);
      const canRecover = me.owner && (!currentBooking ||
        (currentBooking.id === cmd.bookingId && isOnShift(currentBooking, me.memberId)));
      ensure(mine?.id === open.id || canRecover, "The till changed. Open Shifts again to choose a shift.", 409);
      if (!mine) view.till = open.id;
      if (currentBooking?.id === cmd.bookingId) return snapshot(access);
      ensure(!currentBooking, "This till is already on another shift.", 409);
      const [booking] = await tx
        .select()
        .from(bookings)
        .where(and(eq(bookings.businessId, business.id), eq(bookings.id, cmd.bookingId)));
      ensure(booking, "That scheduled shift was removed.", 404);
      ensure(isOnShift(booking, me.memberId), "You need to be on this shift to use its till.", 403);
      const [existing] = await tx
        .select({ closedAt: shifts.closedAt })
        .from(shifts)
        .where(and(eq(shifts.businessId, business.id), eq(shifts.bookingId, booking.id)))
        .limit(1);
      ensure(!existing, existing?.closedAt
        ? "This shift already closed. Choose another shift."
        : "This shift already has a till. Choose another shift.", 409);
      const problem = linkBookingProblem(booking, business.timeZone);
      ensure(!problem, problem ?? "", 409);
      await tx.update(shifts).set({ bookingId: booking.id }).where(eq(shifts.id, open.id));
    } else if (cmd.action === "reverse") {
      const [found] = await tx
        .select({ sale: sales, shift: shifts })
        .from(sales)
        .innerJoin(shifts, eq(sales.shiftId, shifts.id))
        .where(and(eq(sales.id, cmd.saleId), eq(shifts.businessId, business.id)));
      ensure(found, "That receipt isn't on this account anymore.", 404);
      ensure(!found.shift.closedAt, "Only sales on an open shift can be reversed.", 409);
      ensure(me.owner || await activeTill(tx, [found.shift], { till: found.shift.id, deviceId: cmd.deviceId }, { id: member.id, primaryOwner }),
        "Only the shift’s staff or a business owner can reverse a sale on its till.", 403);
      const { sale } = found;
      if (!sale.reversedAt) {
        await tx
          .update(sales)
          .set({ reason: cmd.reason, reversedAt: new Date().toISOString() })
          .where(eq(sales.id, sale.id));
      }
    } else if (cmd.action === "fixExpense") {
      const [found] = await tx.select({ expense: expenses, shift: shifts }).from(expenses)
        .innerJoin(shifts, eq(expenses.shiftId, shifts.id))
        .where(and(eq(expenses.id, cmd.expenseId), eq(shifts.id, cmd.shiftId), eq(shifts.businessId, business.id)));
      ensure(found, "That expense isn't on this account anymore.", 404);
      ensure(!found.expense.voidedAt, "This expense was already removed.", 409);
      const changes = cmd.changes;
      ensure(!changes || sourceMatches(changes.source, changes.deduction), "Choose where the expense was paid from.");
      await tx.update(expenses).set(changes ? {
        ...changes,
        deduction: changes.deduction === undefined
          ? (changes.source === found.expense.source ? found.expense.deduction : null)
          : changes.deduction,
      } : { voidedAt: new Date().toISOString() }).where(eq(expenses.id, found.expense.id));
      // A closed till's drawer difference follows its expenses.
      if (found.shift.closedAt && found.shift.countedCash !== null)
        await tx.update(shifts).set({
          difference: (await closingFigures(tx, presentShift(found.shift, business.currency), found.shift.countedCash)).difference,
        }).where(eq(shifts.id, found.shift.id));
    } else if (cmd.action === "reopen") {
      const [shift] = await tx.select().from(shifts)
        .where(and(eq(shifts.id, cmd.shiftId), eq(shifts.businessId, business.id)));
      ensure(shift, "That shift isn't on this account anymore.", 404);
      const [booking] = shift.bookingId ? await tx.select().from(bookings)
        .where(and(eq(bookings.id, shift.bookingId), eq(bookings.businessId, business.id))) : [];
      ensure(booking, "Restore this shift's schedule before reopening its till.", 409);
      ensure(me.owner || isOnShift(booking, member.id), "Only the shift's staff or a business owner can reopen its till.", 403);
      const mine = await tillShift();
      ensure(!mine || mine.id === shift.id, "Close the current shift on this phone before reopening another.", 409);
      if (shift.closedAt) {
        ensure(new Date(shift.closedAt).toISOString() === cmd.closedAt,
          "This shift was closed again. Open its latest details before reopening.", 409);
        const present = presentShift(shift, business.currency);
        const problem = reopenShiftProblem(present, business, booking);
        ensure(!problem, problem ?? "", 409);
        const reopened = reopenShift(present);
        await tx.update(shifts).set({
          closedAt: null, countedCash: null, difference: null, closingCount: null, closingPhotos: null, closingNeeds: null,
          closingStock: null, usedStock: null, leftStock: null, stockSets: reopened.stockSets ?? null,
        }).where(eq(shifts.id, shift.id));
      }
      view.till = shift.id;
    } else if (cmd.action === "close") {
      const [shift] = await tx
        .select()
        .from(shifts)
        .where(
          and(eq(shifts.id, cmd.shiftId), eq(shifts.businessId, business.id)),
        );
      ensure(shift, "That shift isn't on this account anymore.", 404);
      if (!shift.closedAt) {
        ensure(me.owner || await activeTill(tx, [shift], { till: shift.id, deviceId: cmd.deviceId }, { id: member.id, primaryOwner }),
          "Only the shift’s staff or a business owner can close its till.", 403);
        const booking = await tillBooking(tx, shift);
        ensure(booking, "Link this till to a shift before closing.", 409);
        const spent = await tx.select().from(expenses).where(eq(expenses.shiftId, shift.id));
        const rentProblem = rentExpenseProblem(shift.id, spent.map(presentExpense), booking);
        ensure(!rentProblem, rentProblem || "", 409);
        // Sales still on other authorized phones are added when they sync.
        const present = presentShift(shift, business.currency);
        let closingStock, closingCount, closingNeeds;
        try {
          closingStock = checkClosing(present, cmd.closingStock);
          closingCount = checkCount(cmd.closingCount, cmd.countedCash);
          closingNeeds = checkClosingNeeds(present, business.settings?.stockItems, cmd.closingNeeds, business.menu);
        } catch (error) {
          ensure(false, (error as Error).message);
        }
        await checkBoothPhotos(tx, business.id, cmd.closingPhotos);
        await tx
          .update(shifts)
          .set({
            closedAt: new Date(Math.max(Date.parse(shift.openedAt), Date.parse(occurredAt))).toISOString(),
            countedCash: cmd.countedCash,
            closingStock: closingStock ?? null,
            closingCount: closingCount ?? null,
            closingPhotos: cmd.closingPhotos ?? null,
            ...(await closingFigures(tx, { ...present, closingStock, closingNeeds }, cmd.countedCash, business.settings?.stockItems, business.menu)),
          })
          .where(eq(shifts.id, shift.id));
      }
    }
    return snapshot(access);
  });
  if (!replay && cmd.action === "invite" && data.business && cmd.email.trim()) {
    const email = normalEmail(cmd.email);
    const code = data.team?.find((m) => normalEmail(m.email) === email)?.inviteCode;
    return { ...data, inviteDelivery: await sendInvitationEmail(data.business, email, code) };
  }
  return data;
}
