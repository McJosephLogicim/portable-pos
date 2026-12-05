import { sourceMatches } from "./expense-source";
import { canonical } from "./offline-command";
import { checkClosingNeeds, closingNeedsForShift } from "./closing-needs";
import { reopenShift, reopenShiftProblem } from "./reopen-shift";
import { adjustTillCount, type TillCount } from "./till-counts";
import { demoMenu, demoStockItems } from "./demo-menu";
import { checkCount, type CashCount } from "./cash";
import { changeMenuItem, checkClosing, boothKey, checkOpening, lastClosedShift, mergeLeftovers, openingOrigin, openingStockModel, rentExpenseProblem, setShiftStock, shiftTotals, stockReplay, updateShiftMenu, type MenuItemChange } from "./domain";
import { batchIngredientProblem, checkPrepRecipes, duplicateSku, hasStockCostAmounts, pricingInCurrency, round, withoutMenuCosts, withoutStockCosts } from "./stock";
import { changeMenuCategories, menuCategoryNames, type MenuCategoryChange } from "./menu-categories";
import { demoPlan } from "./demo-plan";
import { applyPlan, checkOpenShiftRoster, isOnShift, linkBookingProblem, PlanError, startProblem, walkInBooking, type PlanCommand } from "./team";
import { RequestFailure } from "./client";
import { currencyDigits, defaultSettings, mergeShiftSettings } from "./settings";
import type {
  StaffDetails,
  Bootstrap,
  ClosingNeedInput,
  Expense,
  ExpenseInput,
  OpeningExpense,
  Product,
  RegisterMode,
  RegisterResponse,
  RegisterState,
  Settings,
  Shift,
  ShiftSettings,
} from "./types";

export const DEMO = "demo-register-v2";
export const PRACTICE = "practice-register-v2";
export const isPracticeKey = (key: string) => key.startsWith(PRACTICE + ":");
export const DEMO_PIN = "1234";
export function newShift(
  deviceId: string,
  businessId: string,
  number: number,
  openingCash: number,
  menu: Product[],
  settings: ShiftSettings,
): Shift {
  return {
    id: crypto.randomUUID(),
    number,
    businessId,
    deviceId,
    openedAt: new Date().toISOString(),
    closedAt: null,
    openingCash,
    menu: structuredClone(withoutMenuCosts(menu)),
    settings: structuredClone(withoutStockCosts(settings)),
  };
}
export function demoBootstrap(deviceId: string): Bootstrap {
  const currency = "PHP";
  const business = {
    id: "demo",
    name: "Sunday Supply",
    currency,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    settings: defaultSettings(currency),
  };
  business.settings.stockItems = demoStockItems;
  business.settings.checklist = [
    { id: "float", text: "Count the cash float" },
    { id: "gcash", text: "GCash QR is printed and on the counter" },
    { id: "ice", text: "Ice and milk are in the cooler" },
  ];
  const plan = demoPlan({ business });
  const today = plan.bookings.find((b) => b.id.startsWith("demo-0-"));
  const shift = {
    ...newShift(deviceId, business.id, 1, 250000, demoMenu, {
      ...business.settings,
      currency,
    }),
    stock: { croissant: 18, roll: 12, cookie: 24, milk: 6, ice: 5 },
    openingCount: { "2000": 20, "1000": 30, "500": 40, "100": 100, "5000": 10, "10000": 10 },
    openedBy: "Ana Cruz",
    bookingId: today?.id,
    checklist: business.settings.checklist.map((c) => c.text),
  };
  return {
    ...plan,
    business,
    menu: demoMenu,
    shift,
    shifts: [shift],
    sales: [],
    soldOut: [],
  };
}

/** A blank lesson starts with an unlinked till so an item can be sold before scheduling. */
export function practiceBootstrap(deviceId: string, live: RegisterState): Bootstrap {
  const { currency, timeZone, name } = live.business!;
  const settings = defaultSettings(currency);
  settings.mode = "simple";
  const business = {
    id: PRACTICE,
    name,
    currency,
    timeZone,
    settings,
  };
  const me = live.me;
  const menu = practiceMenu(live.menu);
  const shift = newShift(deviceId, business.id, 1, 0, menu, {
    ...settings,
    currency,
    payments: settings.payments.filter((method) => method.kind === "cash"),
  });
  return {
    business,
    me,
    team: [],
    organizers: [],
    bookings: live.bookings,
    menu,
    shift,
    shifts: [shift],
    sales: [],
    soldOut: [],
  };
}

/** Let a first sale use the real catalog without consuming or depending on its stock. */
export function practiceMenu(menu: Product[]): Product[] {
  return menu.map(({ stock: _stock, uses: _uses, costing: _costing, ...item }) => item);
}
export interface Opening {
  openingCash: number;
  openingPhotos?: string[];
  openingCount?: CashCount;
  stock: Record<string, number>;
  checked: string[];
  bookingId?: string;
  /** Start a shift now when none is scheduled. */
  newShift?: WalkIn;
}
export interface WalkIn {
  place?: string;
  hours: number;
}
export interface Closing {
  action: "close";
  shiftId?: string;
  countedCash: number;
  closingCount?: CashCount;
  closingStock?: Record<string, number>;
  closingPhotos?: string[];
  closingNeeds?: ClosingNeedInput[];
  pin: string;
}
export type OwnerAction =
  | { action: "reopen"; shiftId: string; closedAt: string; pin: string }
  /** An owner corrects or removes an expense on any shift, closed ones included. No changes removes it. */
  | { action: "fixExpense"; shiftId: string; expenseId: string; changes?: ExpenseInput; pin: string }
  | { action: "adjustTill"; shiftId: string; requestId: string; change: TillCount }
  | { action: "completeOnboarding" }
  /** Turn the team's open invite link on with a new code (replacing any old one), or off. */
  | { action: "teamLink"; on: boolean; pin?: string }
  | { action: "deleteBusiness"; businessId: string; pin: string }
  /** The owner hands the business to a co-owner and stays on as a co-owner. */
  | { action: "transferOwnership"; memberId: string; pin?: string }
  | ({ action: "open"; expenses?: OpeningExpense[] } & Opening)
  | { action: "link"; newShift: WalkIn }
  | { action: "linkBooking"; shiftId: string; bookingId: string }
  | { action: "profile"; memberId?: string; name?: string; photo?: string | null; details?: StaffDetails; pin?: string }
  | { action: "menu"; menu: Product[]; pin: string; stock?: Record<string, number> }
  | ((MenuItemChange | MenuCategoryChange) & { pin: string })
  | (PlanCommand & { pin?: string })
  | { action: "reverse"; saleId: string; reason: string; pin: string }
  | { action: "mergeStock"; shiftIds: string[]; pin: string }
  | Closing
  | { action: "mode"; mode: RegisterMode; pin: string }
  | {
      action: "settings";
      name: string;
      currency: string;
      timeZone: string;
      settings: Settings;
      /** What the open shift has left now, set on purpose, by stock item id. */
      stockNow?: Record<string, number>;
      pin: string;
    }
  | {
      action: "setup";
      name: string;
      currency: string;
      timeZone: string;
      pin: string;
    };
export function demoAction(
  state: RegisterState,
  input: OwnerAction,
): RegisterResponse {
  if ("pin" in input && input.pin !== undefined && input.pin !== DEMO_PIN)
    throw new RequestFailure(403, "Wrong PIN. The demo PIN is 1234.");
  return projectAction(state, input);
}

/** Project an authorized screen's local edit. The server independently authorizes replay. */
export function projectAction(state: RegisterState, input: OwnerAction, operation?: { id: string; at: string }): RegisterResponse {
  switch (input.action) {
    case "deleteBusiness":
      throw Error("Sign in to delete a business.");
    case "open": {
      if (state.shift) throw Error("A shift is already open.");
      const business = state.business!;
      if (!state.menu.length) throw Error("Add a menu item before opening the till.");
      const checklist = business.settings.checklist ?? [];
      const catalog = business.settings.stockItems;
      const previous = lastClosedShift(state.shifts, state.bookings, state.bookings?.find((b) => b.id === input.bookingId));
      const model = openingStockModel(state.menu, catalog, previous);
      const stock = checkOpening(state.menu, catalog, checklist, input.stock, input.checked, model);
      const stockOrigin = openingOrigin(model, input.stock, stock, previous);
      const openingCount = checkCount(input.openingCount, input.openingCash);
      if (!input.bookingId) throw Error("Pick a scheduled shift to start. Add one on Shifts first.");
      const booking = state.bookings?.find((b) => b.id === input.bookingId);
      if (!booking) throw Error("That scheduled shift was removed.");
      if (!isOnShift(booking, state.me?.memberId)) throw new RequestFailure(403, "You need to be on this shift to use its till.");
      const existing = state.shifts.find((s) => s.bookingId === booking.id);
      if (booking.tillClosed || existing?.closedAt)
        throw Error("This shift already closed. Open its details on Shifts.");
      if (existing) throw new RequestFailure(409, "This shift already has a till.");
      const problem = startProblem(booking, business.timeZone);
      if (problem) throw Error(problem);
      const { mode: _mode, menuCategories: _categories, ...checkoutSettings } = business.settings;
      const shift: Shift = {
        ...newShift(
          state.deviceId,
          business.id,
          Math.max(0, ...state.shifts.map((s) => s.number)) + 1,
          input.openingCash,
          state.menu,
          {
            ...checkoutSettings,
            ...(model.extra.length ? { stockItems: [...(catalog ?? []), ...model.extra] } : {}),
            currency: business.currency,
          },
        ),
        ...(operation ? { id: booking.id, openedAt: operation.at } : {}),
        ...(Object.keys(stock).length ? { stock } : {}),
        ...(stockOrigin ? { stockOrigin } : {}),
        ...(openingCount ? { openingCount } : {}),
        openedBy: state.me?.name,
        bookingId: booking.id,
        checklist: checklist.map((c) => c.text),
        ...(input.openingPhotos?.length ? { openingPhotos: input.openingPhotos } : {}),
      };
      const expenses = input.expenses?.map((expense) => ({
        ...expense,
        shiftId: shift.id,
        by: state.me?.name?.slice(0, 80) || undefined,
      })) ?? [];
      return { ...state, shift, shifts: [shift, ...state.shifts], soldOut: [], expenses: [...expenses, ...(state.expenses ?? [])] };
    }
    case "adjustTill": {
      if (!state.shift || state.shift.id !== input.shiftId || state.closingShiftId) throw Error("Reopen the active till to change its counts.");
      const shift = adjustTillCount(state.shift, state.sales, state.business?.settings.stockItems, input.change, {
        id: input.requestId, at: operation?.at ?? new Date().toISOString(), by: state.me?.name,
        payments: state.business?.settings.payments ?? state.shift.settings.payments,
        teammates: state.teamRoster ?? (state.team ?? []).filter((person) => person.joined),
      });
      return { ...state, shift, shifts: state.shifts.map((s) => s.id === shift.id ? shift : s) };
    }
    case "profile": {
      const me = state.me!;
      const id = input.memberId ?? me.memberId;
      if (id !== me.memberId) throw Error("Only you can change your own profile.");
      const faces = { ...(state.faces ?? {}) };
      const change: { photo?: string; name?: string; details?: StaffDetails } = {};
      if (input.details) change.details = input.details;
      if (input.photo !== undefined) {
        if (input.photo) faces[id] = input.photo;
        else delete faces[id];
        change.photo = input.photo ?? undefined;
      }
      if (input.name) change.name = input.name;
      return {
        ...state,
        faces,
        me: id === me.memberId ? { ...me, ...change } : me,
        team: state.team?.map((m) => (m.id === id ? { ...m, ...change } : m)),
      };
    }
    case "link": {
      const open = state.shift;
      if (!open) throw Error("Open the till first.");
      if (state.bookings?.some((booking) => booking.id === open.bookingId)) return state;
      const b = walkInBooking(input.newShift, state.me!, Date.parse(open.openedAt));
      if (operation) b.id = operation.id;
      const shift = { ...open, bookingId: b.id };
      return {
        ...state,
        bookings: [...(state.bookings ?? []), b],
        shift,
        shifts: state.shifts.map((s) => (s.id === shift.id ? shift : s)),
      };
    }
    case "linkBooking": {
      const open = state.shift;
      if (!open || open.closedAt || open.id !== input.shiftId)
        throw new RequestFailure(409, "The till changed. Open Shifts again to choose a shift.");
      const currentBooking = state.bookings?.find((b) => b.id === open.bookingId);
      if (currentBooking?.id === input.bookingId) return state;
      if (currentBooking) throw new RequestFailure(409, "This till is already on another shift.");
      const booking = state.bookings?.find((b) => b.id === input.bookingId);
      if (!booking) throw new RequestFailure(404, "That scheduled shift was removed.");
      if (state.business?.id !== PRACTICE && !isOnShift(booking, state.me?.memberId))
        throw new RequestFailure(403, "You need to be on this shift to use its till.");
      const existing = state.shifts.find((s) => s.bookingId === booking.id);
      if (booking.tillClosed || existing?.closedAt)
        throw new RequestFailure(409, "This shift already closed. Choose another shift.");
      if (existing) throw new RequestFailure(409, "This shift already has a till. Choose another shift.");
      // Practice can link the shift immediately, including one scheduled for another day.
      const problem = state.business?.id === PRACTICE ? null : linkBookingProblem(booking, state.business!.timeZone);
      if (problem) throw new RequestFailure(409, problem);
      const shift = { ...open, bookingId: booking.id };
      return { ...state, shift, shifts: state.shifts.map((s) => s.id === shift.id ? shift : s) };
    }
    case "removeMenuItem":
    case "restoreMenuItem":
    case "menu":
    case "saveMenuCategory":
    case "removeMenuCategories": {
      const { business } = state;
      const saved = business?.settings.menuCategories;
      let menu, deletedRecord, menuCategories;
      if (input.action === "menu") menu = input.menu;
      else if (input.action === "saveMenuCategory" || input.action === "removeMenuCategories") {
        ({ menu, menuCategories } = changeMenuCategories(state.menu, saved, input));
      } else {
        ({ menu, deletedRecord } = changeMenuItem(state.menu, input));
      }
      menuCategories ??= menuCategoryNames(menu, menuCategoryNames(state.menu, saved));
      const duplicate = duplicateSku(menu.map((item) => item.costing?.sku));
      if (duplicate) throw Error(`Menu SKU ${duplicate} is already in use.`);
      const problem = batchIngredientProblem(menu, state.business?.settings.stockItems);
      if (problem) throw Error(problem);
      const shifts = state.shifts.map((record) => {
        if (record.closedAt || menu === state.menu) return record;
        const counts = input.action === "menu" && record.id === state.shift?.id ? input.stock : undefined;
        const updated = updateShiftMenu(record, menu, counts, business?.settings.stockItems, operation?.at);
        return canonical(updated.menu) === canonical(record.menu) ? updated : { ...updated, menuVersion: operation?.id ?? crypto.randomUUID() };
      });
      const shift = shifts.find((s) => s.id === state.shift?.id) ?? state.shift;
      return {
        ...state,
        business: business && { ...business, settings: { ...business.settings, menuCategories } },
        menu,
        deletedRecord,
        shift,
        shifts,
      };
    }
    case "mode": {
      const business = state.business!;
      return { ...state, business: { ...business, settings: { ...business.settings, mode: input.mode } } };
    }
    case "settings": {
      const business = state.business!;
      const duplicate = duplicateSku(input.settings.stockItems?.map((item) => item.details?.sku) ?? []);
      if (duplicate) throw Error(`Stock SKU ${duplicate} is already in use.`);
      if (input.currency !== business.currency && state.shifts.some((shift) => !shift.closedAt))
        throw Error("Close the shift before changing currency.");
      if (hasStockCostAmounts(input.settings) && currencyDigits(input.currency) !== currencyDigits(business.currency))
        throw Error(`${input.currency} uses different decimals. Clear the stock and batch costs first or keep ${business.currency}.`);
      checkPrepRecipes(input.settings.stockItems);
      const problem = batchIngredientProblem(state.menu, input.settings.stockItems);
      if (problem) throw Error(problem);
      const shifts = state.shifts.map((record) => {
        if (record.closedAt) return record;
        const merged = { ...record, settings: mergeShiftSettings(record.settings, input.settings) };
        return input.stockNow && record.id === state.shift?.id
          ? setShiftStock(merged, input.settings.stockItems, input.stockNow, operation?.at) : merged;
      });
      const shift = shifts.find((s) => s.id === state.shift?.id) ?? state.shift;
      return {
        ...state,
        business: {
          ...business,
          name: input.name,
          currency: input.currency,
          timeZone: input.timeZone,
          settings: {
            ...pricingInCurrency(input.settings, business.currency, input.currency),
            stockLists: input.settings.stockLists ?? business.settings.stockLists,
            menuCategories: business.settings.menuCategories,
            mode: business.settings.mode,
          },
        },
        shift,
        shifts,
      };
    }
    case "reverse": {
      const sale = state.sales.find((s) => s.id === input.saleId);
      if (
        !state.shift ||
        sale?.shiftId !== state.shift.id ||
        sale.reversedAt ||
        !input.reason.trim()
      )
        throw Error("Choose an active shift sale and enter a reason.");
      return {
        ...state,
        sales: state.sales.map((s) =>
          s.id === input.saleId
            ? {
                ...s,
                reason: input.reason,
                reversedAt: new Date().toISOString(),
              }
            : s,
        ),
      };
    }
    case "reopen": {
      const shift = state.shifts.find((record) => record.id === input.shiftId);
      if (!shift) throw new RequestFailure(404, "That shift isn't on this account anymore.");
      const booking = state.bookings?.find((entry) => entry.id === shift.bookingId);
      if (!booking) throw Error("Restore this shift's schedule before reopening its till.");
      if (!state.me?.owner && !isOnShift(booking, state.me?.memberId))
        throw new RequestFailure(403, "Only the shift's staff or a business owner can reopen its till.");
      if (state.shift && !state.shift.closedAt && state.shift.id !== shift.id)
        throw Error("Close the current shift on this phone before reopening another.");
      if (shift.closedAt && shift.closedAt !== input.closedAt)
        throw new RequestFailure(409, "This shift was closed again. Open its latest details before reopening.");
      const problem = shift.closedAt && reopenShiftProblem(shift, state.business!, booking);
      if (problem) throw new RequestFailure(409, problem);
      const reopened = shift.closedAt ? reopenShift(shift) : shift;
      const mine = isOnShift(booking, state.me?.memberId);
      return {
        ...state,
        shift: mine ? reopened : null,
        shifts: state.shifts.map((record) => record.id === reopened.id ? reopened : record),
        bookings: state.bookings?.map((entry) => entry.id === booking.id ? { ...entry, tillClosed: false } : entry),
        soldOut: mine ? reopened.soldOut ?? [] : [],
      };
    }
    case "close": {
      if (!state.shift || state.shift.closedAt || (input.shiftId && state.shift.id !== input.shiftId))
        throw Error("This shift has already closed.");
      const shift = state.shift;
      const booking = state.bookings?.find((entry) => entry.id === shift.bookingId);
      if (!booking) throw new RequestFailure(409, "Link this till to a shift before closing.");
      const rentProblem = rentExpenseProblem(shift.id, state.expenses ?? [], booking);
      if (rentProblem) throw Error(rentProblem);
      const closingStock = checkClosing(shift, input.closingStock);
      const closingCount = checkCount(input.closingCount, input.countedCash);
      const manualNeeds = checkClosingNeeds(shift, state.business?.settings.stockItems, input.closingNeeds, state.menu);
      const closingNeeds = closingNeedsForShift({ ...shift, closingStock, closingNeeds: manualNeeds }, state.sales, state.business?.settings.stockItems, state.menu);
      const { used, left } = stockReplay(shift, state.sales);
      const leftStock = Object.fromEntries(
        Object.entries({ ...left, ...closingStock }).map(([id, n]) => [id, Math.max(0, round(n))]),
      );
      const closed: Shift = {
        ...shift,
        countedCash: input.countedCash,
        difference:
          input.countedCash -
          shiftTotals(shift, state.sales, state.expenses).expectedCash,
        closedAt: operation?.at ?? new Date().toISOString(),
        closingPhotos: input.closingPhotos ?? [],
        closingNeeds,
        ...(closingStock ? { closingStock } : {}),
        ...(closingCount ? { closingCount } : {}),
        ...(Object.keys(leftStock).length ? { leftStock } : {}),
        ...(Object.keys(used).length
          ? { usedStock: Object.fromEntries(Object.entries(used).map(([id, n]) => [id, round(n)])) }
          : {}),
      };
      return {
        ...state,
        shift: null,
        shifts: state.shifts.map((s) => (s.id === closed.id ? closed : s)),
        bookings: state.bookings?.map((booking) => booking.id === closed.bookingId ? { ...booking, tillClosed: true } : booking),
        soldOut: [],
      };
    }
    case "fixExpense": {
      if (!state.me?.owner) throw new RequestFailure(403, "Only the owner can change this.");
      const found = state.expenses?.find((e) => e.id === input.expenseId && e.shiftId === input.shiftId);
      if (!found) throw new RequestFailure(404, "That expense isn't on this account anymore.");
      if (found.voidedAt) throw new RequestFailure(409, "This expense was already removed.");
      const changes = input.changes;
      if (changes && !sourceMatches(changes.source, changes.deduction))
        throw Error("Choose where the expense was paid from.");
      const fixed: Expense = changes ? { ...found, ...changes } : { ...found, voidedAt: operation?.at ?? new Date().toISOString() };
      if (changes && changes.deduction === undefined && changes.source !== found.source) delete fixed.deduction;
      const expenses = (state.expenses ?? []).map((e) => e.id === fixed.id ? fixed : e);
      // A closed till's drawer difference follows its expenses.
      const recount = (shift: Shift) => shift.id !== input.shiftId || !shift.closedAt || shift.countedCash == null ? shift
        : { ...shift, difference: shift.countedCash - shiftTotals(shift, state.sales, expenses).expectedCash };
      return {
        ...state,
        expenses,
        shift: state.shift && recount(state.shift),
        shifts: state.shifts.map(recount),
      };
    }
    case "mergeStock": {
      const business = state.business!;
      const picked = state.shifts.filter((s) => input.shiftIds.includes(s.id));
      if (picked.some((s) => !s.closedAt)) throw Error("Close every shift you picked before merging what's left.");
      if (picked.some((s) => s.mergedAt)) throw Error("Some of these leftovers were already merged. Open the list again.");
      const byId = new Map((state.bookings ?? []).map((b) => [b.id, b]));
      if (new Set(picked.map((s) => boothKey(s.bookingId ? byId.get(s.bookingId) : null))).size > 1)
        throw Error("Merge shifts from one organizer and event at a time.");
      const total = mergeLeftovers(picked, business.settings.stockItems);
      const mergedAt = new Date().toISOString();
      return {
        ...state,
        business: {
          ...business,
          settings: {
            ...business.settings,
            stockItems: business.settings.stockItems?.map((item) => (item.id in total ? { ...item, onHand: total[item.id] } : item)),
          },
        },
        shifts: state.shifts.map((s) => (input.shiftIds.includes(s.id) ? { ...s, mergedAt } : s)),
      };
    }
    case "leaveTeam":
      throw Error("Sign in to leave a team.");
    case "teamLink":
      throw Error("Sign in to share a team link.");
    case "transferOwnership":
      throw Error("Sign in to transfer ownership.");
    case "completeOnboarding":
      if (operation && state.me?.owner) return { ...state, onboardingComplete: true };
      // Demo accounts have no onboarding record.
    case "setup":
      throw Error("Create a live account to set up a business.");
    default: {
      const me = state.me!;
      try {
        const closedBookings = new Set(state.shifts.filter((shift) => shift.closedAt).map((shift) => shift.bookingId));
        const before = {
          members: me.owner ? state.team ?? [] : (state.teamRoster ?? [{ id: me.memberId, name: me.name, owner: false }])
            .map((m) => ({ ...m, roles: me.roles, rate: m.id === me.memberId ? me.rate ?? 0 : 0, email: "", joined: true })),
          organizers: state.organizers ?? [],
          bookings: (state.bookings ?? []).map((booking) => closedBookings.has(booking.id) ? { ...booking, tillClosed: true } : booking),
        };
        const plan = applyPlan(before, me, input, Date.now(), operation?.id);
        if (operation && input.action === "invite") {
          const invite = plan.members.find((m) => m.id === operation.id);
          if (invite) delete invite.inviteCode;
        }
        checkOpenShiftRoster(before, plan, before.bookings.filter((booking) =>
          state.shifts.some((shift) => !shift.closedAt && shift.bookingId === booking.id)));
        return {
          ...state,
          deletedRecord: input.action === "deleteBooking"
            ? { kind: "booking", booking: state.bookings!.find((b) => b.id === input.bookingId)! }
            : undefined,
          team: me.owner ? plan.members : state.team,
          organizers: plan.organizers,
          bookings: plan.bookings.sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
        };
      } catch (error) {
        if (error instanceof PlanError) throw new RequestFailure(error.status, error.message);
        throw error;
      }
    }
  }
}
