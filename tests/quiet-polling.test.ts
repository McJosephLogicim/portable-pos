import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { eq, sql } from "drizzle-orm";
import { makeSale } from "../src/lib/domain";
import { checkout, loadRegister, logExpense, mergeServer, queueCommand, queueReversal, saveCart } from "../src/lib/register-store";
import type { RegisterResponse, RegisterState } from "../src/lib/types";
import { getDb } from "../src/server/db";
import { saveImage } from "../src/server/images";
import { registerActions } from "../src/server/input";
import { runCommand, unchangedSince } from "../src/server/register";
import { bookings, businesses, completedOnboarding, members, sales, shifts } from "../src/server/schema";
import { historyPage } from "../src/server/snapshot";
import { readerAccess } from "../src/server/team";

const skip = !process.env.POS_TEST_DATABASE_URL && "Set POS_TEST_DATABASE_URL to a migrated local test database.";
if (!skip) process.env.DATABASE_URL = process.env.POS_TEST_DATABASE_URL;
const pin = "2718";
test.after(() => skip ? undefined : getDb().$client.end());
const used = new Set<string>();

/** Everything on the screen, without what only this phone keeps. */
function shown({ revision: _revision, nextSales: _cursor, cart: _cart, pending: _pending, deviceId: _device, syncIssues: _issues, closingShiftId: _closing, ...rest }: RegisterState & { nextSales?: string }) {
  const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
  // Compare what a phone stores, where undefined and missing are the same.
  return JSON.parse(JSON.stringify({ ...rest, sales: [...rest.sales].sort(byId), shifts: [...rest.shifts].sort(byId), expenses: [...rest.expenses ?? []].sort(byId) }));
}

/** One phone: the real saved register, talking to the real server. */
class Phone {
  key: string;
  device = randomUUID();
  pages = 0;
  constructor(readonly name: string, readonly user: { id: string; email?: string }, readonly businessId: string) {
    this.key = `${user.id}@${businessId}@${this.device}`;
  }
  get actor() { return { ...this.user, businessId: this.businessId }; }
  state() { return loadRegister(this.key); }
  async send(input: object): Promise<RegisterResponse> {
    used.add((input as { action: string }).action);
    const data: RegisterResponse & { nextSales?: string } = JSON.parse(JSON.stringify(await runCommand(this.actor, { deviceId: this.device, ...input })));
    this.pages = 0;
    for (let cursor = data.nextSales; cursor;) {
      const page = await getDb().transaction(async (tx) => {
        const reader = await readerAccess(tx, this.actor);
        return historyPage(tx, reader?.businessId, cursor, reader?.owner);
      });
      data.sales.push(...JSON.parse(JSON.stringify(page.sales)));
      cursor = page.nextSales;
      this.pages++;
    }
    return data;
  }
  /** What the app does every 30 seconds. True when the server had something newer. */
  async poll() {
    const state = await this.state();
    const body = { action: "bootstrap", deviceId: this.device, till: state.shift?.id ?? null, known: state.revision ?? null };
    if (await unchangedSince(this.actor, body)) return false;
    await mergeServer(this.key, await this.send(body));
    return true;
  }
  /** An action taken online: the reply is saved like any other. */
  async act(input: object) {
    const state = await this.state();
    const data = await this.send({ pin, till: state.shift?.id ?? null, known: state.revision ?? null, ...input });
    // The app handles these once and doesn't save them.
    const { inviteDelivery: _invite, deletedRecord: _deleted, joinedExistingTill: _joined, ...saved } = data;
    await mergeServer(this.key, saved);
    return data;
  }
  /** The complete register, as an app from before revisions still asks for it. */
  async full() {
    const state = await this.state();
    const data = await this.send({ action: "bootstrap", deviceId: this.device, till: state.shift?.id ?? null });
    assert.equal(data.revision, undefined);
    const clean = `${randomUUID()}@${this.businessId}`;
    return shown(await mergeServer(clean, data));
  }
  /** The phone may only be told "unchanged" while it shows exactly what the server would send. */
  async verify(label: string) {
    const now = await this.full();
    await this.poll();
    assert.deepEqual(shown(await this.state()), now, `${this.name} differs from the server after: ${label}`);
    // Joining a till is remembered on it, which can cost one more look.
    await this.poll();
    assert.equal(await this.poll(), false, `${this.name} never settles after: ${label}`);
    return now;
  }
}

/** Run one write, then hold every phone to what the server would send it. */
function watcher(phones: Phone[]) {
  const last = new Map<Phone, object>();
  return {
    phones,
    async after<T>(label: string, write: () => Promise<T>, expect: Phone[] = []) {
      for (const phone of phones) if (!last.has(phone)) last.set(phone, await phone.verify("start"));
      const result = await write();
      for (const phone of phones) {
        const before = last.get(phone)!;
        const now = await phone.verify(label);
        if (expect.includes(phone)) assert.notDeepEqual(now, before, `${label} should show on ${phone.name}`);
        last.set(phone, now);
      }
      return result;
    },
  };
}

const item = (id: string, price = 300) => ({ id, name: "Item " + id, category: "Drinks", price, groups: [], uses: [{ stockId: "milk", amount: 1 }] });
const stockItems = [{ id: "milk", name: "Milk", unit: "liter", onHand: 20 }];
const slot = (memberId: string, name: string) => ({ memberId, name, role: "cashier" as const });
function booking(staff: ReturnType<typeof slot>[], hours = -1, id = randomUUID()) {
  return { id, startsAt: new Date(Date.now() + hours * 3600000).toISOString(), endsAt: new Date(Date.now() + (hours + 7) * 3600000).toISOString(),
    place: { name: "Legazpi Park" }, organizer: null, event: null, seats: 4, staff, rent: 0, quota: 0, incentive: 0 };
}
async function saleFor(state: RegisterState) {
  const sale = makeSale({ id: randomUUID(), shift: state.shift!, sequence: 1, cart: [{ productId: state.shift!.menu[0].id, quantity: 1, optionIds: [] }],
    soldOut: [], tender: "cash", received: state.shift!.menu[0].price, createdAt: new Date().toISOString() });
  return { type: "sale", id: sale.id, shiftId: state.shift!.id, sale };
}

async function team() {
  const owner = { id: randomUUID(), email: `owner-${randomUUID()}@example.com` }, ana = { id: randomUUID(), email: `ana-${randomUUID()}@example.com` };
  const setup = await runCommand(owner, { action: "setup", name: "Kape", currency: "PHP", timeZone: "Asia/Manila", pin });
  used.add("setup");
  const businessId = setup.business!.id;
  const boss = new Phone("the owner", owner, businessId), staff = new Phone("the cashier", ana, businessId);
  await boss.poll();
  await boss.act({ action: "invite", name: "Ana", email: "", rate: 500 });
  const code = (await boss.state()).team!.find((member) => !member.joined)!.inviteCode!;
  await staff.send({ action: "acceptInvite", code });
  await staff.poll();
  const me = { boss: (await boss.poll(), (await boss.state()).me!), staff: (await staff.state()).me! };
  return { owner, ana, businessId, boss, staff, me, settings: { ...setup.business!.settings, stockItems } };
}

test("a phone is told nothing changed only while that is true, whatever was written", { skip }, async (t: TestContext) => {
  const { owner, ana, businessId, boss, staff, me, settings } = await team();
  const second = new Phone("the owner's second phone", owner, businessId);
  const { after } = watcher([boss, staff, second]);
  const everyone = [boss, staff, second], owners = [boss, second];

  await t.test("menu and settings", async () => {
    await after("settings", () => boss.act({ action: "settings", name: "Kape Cart", currency: "PHP", timeZone: "Asia/Manila", settings }), everyone);
    await after("menu", () => boss.act({ action: "menu", menu: [item("tea"), item("latte", 500)] }), everyone);
    await after("saveMenuCategory", () => boss.act({ action: "saveMenuCategory", name: "Hot drinks", itemIds: ["tea"] }), everyone);
    await after("removeMenuCategories", () => boss.act({ action: "removeMenuCategories", names: ["Hot drinks"] }), everyone);
    const removed = await after("removeMenuItem", () => boss.act({ action: "removeMenuItem", productId: "latte" }), everyone);
    assert.equal(removed.deletedRecord?.kind, "menuItem");
    await after("restoreMenuItem", () => boss.act({ action: "restoreMenuItem", item: item("latte", 500), index: 1 }), everyone);
    await after("mode", () => boss.act({ action: "mode", mode: "simple" }), everyone);
    await after("a menu photo", async () => {
      const image = await saveImage(boss.actor, "image/png", Buffer.from("tea"));
      await boss.act({ action: "menu", menu: [{ ...item("tea"), image }, item("latte", 500)] });
    }, everyone);
  });

  await t.test("schedule", async () => {
    const one = booking([]), two = booking([], 30), three = booking([], 60);
    await after("booking", () => boss.act({ action: "booking", booking: one }), everyone);
    await after("bulkBookings", () => boss.act({ action: "bulkBookings", bookings: [two, three] }), everyone);
    await after("editBookings", () => boss.act({ action: "editBookings", bookings: [{ ...two, seats: 3 }] }), everyone);
    await after("assign", () => boss.act({ action: "assign", bookingId: two.id, memberId: me.staff.memberId, role: "cashier" }), everyone);
    await after("role", () => staff.act({ action: "role", bookingId: two.id, memberId: me.staff.memberId, role: "server" }), everyone);
    await after("leave", () => staff.act({ action: "leave", bookingId: two.id, memberId: me.staff.memberId }), everyone);
    await after("join", () => staff.act({ action: "join", bookingId: two.id, role: "cashier" }), everyone);
    await after("deleteBooking", () => boss.act({ action: "deleteBooking", bookingId: three.id }), everyone);
    await after("restoreBooking", () => boss.act({ action: "restoreBooking", booking: three }), everyone);
    await after("deleteBookings", () => boss.act({ action: "deleteBookings", bookingIds: [one.id, three.id] }), everyone);
    await after("organizers", () => boss.act({ action: "organizers", organizers: [{ id: "o", name: "Weekend market", events: [] }] }), owners);
  });

  await t.test("till", async () => {
    const open = booking([slot(me.boss.memberId, "Boss"), slot(me.staff.memberId, "Ana")]);
    await after("the shift for a till", () => boss.act({ action: "booking", booking: open }), everyone);
    await after("open", () => boss.act({ action: "open", bookingId: open.id, openingCash: 1000, stock: { milk: 20 } }), everyone);
    await after("joining the till", () => staff.act({ action: "bootstrap", till: open.id }), [staff]);
    const shiftId = open.id;
    const sold = await after("sync a sale", async () => {
      const event = await saleFor(await staff.state());
      await staff.act({ action: "sync", events: [event] });
      return event;
    }, everyone);
    await after("another sale", async () => staff.act({ action: "sync", events: [await saleFor(await staff.state())] }), everyone);
    await after("sold out", () => staff.act({ action: "sync", events: [{ type: "availability", id: randomUUID(), shiftId, targetId: "latte", soldOut: true }] }), everyone);
    const expense = { id: randomUUID(), shiftId, createdAt: new Date().toISOString(), label: "Ice", amount: 100, source: "till" };
    await after("an expense", () => staff.act({ action: "sync", events: [{ type: "expense", id: expense.id, shiftId, expense }] }), everyone);
    await after("an edited expense", () => staff.act({ action: "sync", events: [{ type: "editExpense", id: randomUUID(), shiftId, targetId: expense.id,
      changes: { label: "Ice bags", amount: 150, source: "till" } }] }), everyone);
    await after("reverse", () => boss.act({ action: "reverse", saleId: sold.id, reason: "Wrong order" }), everyone);
    await after("adjustTill", () => boss.act({ action: "adjustTill", shiftId, requestId: randomUUID(), change: { kind: "stock", stockId: "milk", previous: 19, amount: 12 } }), everyone);
    await after("a stock count from a phone", () => staff.act({ action: "sync", events: [{ type: "stockCount", id: randomUUID(), shiftId, at: new Date().toISOString(),
      item: { id: "milk", name: "Milk", unit: "liter" }, amount: 10, previous: 12, addition: false }] }), everyone);
    await after("a menu change while selling", () => boss.act({ action: "menu", menu: [item("tea", 350), item("latte", 500)] }), everyone);
    await after("a receipt written straight to the database", () => getDb().update(sales).set({ reason: "Fixed by support" }).where(eq(sales.id, sold.id)), everyone);
    const late = await saleFor(await staff.state());
    const closed = await after("close", () => boss.act({ action: "close", shiftId, countedCash: 1200, closingStock: { milk: 9 } }), everyone);
    await after("a sale arriving after the close", () => staff.act({ action: "sync", events: [late] }), everyone);
    await after("fixExpense on a closed till", () => boss.act({ action: "fixExpense", shiftId, expenseId: expense.id,
      changes: { label: "Ice bags", amount: 250, source: "till" } }), everyone);
    await after("reopen", () => boss.act({ action: "reopen", shiftId, closedAt: closed.shifts.find((s) => s.id === shiftId)!.closedAt }), everyone);
    await after("closing again", () => boss.act({ action: "close", shiftId, countedCash: 1200, closingStock: { milk: 9 } }), everyone);
    await after("mergeStock", () => boss.act({ action: "mergeStock", shiftIds: [shiftId] }), everyone);
  });

  await t.test("tills without their shift", async () => {
    for (const action of ["link", "linkBooking"]) {
      const lost = booking([slot(me.boss.memberId, "Boss")]), next = booking([slot(me.boss.memberId, "Boss")]);
      await after("another shift", () => boss.act({ action: "bulkBookings", bookings: [lost, next] }), everyone);
      await after("another till", () => boss.act({ action: "open", bookingId: lost.id, openingCash: 0, stock: { milk: 5 } }), everyone);
      await after("its shift disappearing", () => getDb().delete(bookings).where(eq(bookings.id, lost.id)), everyone);
      await after(action, () => boss.act(action === "link" ? { action, newShift: { hours: 4 } } : { action, shiftId: lost.id, bookingId: next.id }), everyone);
      await after("rent on it", () => boss.act({ action: "close", shiftId: lost.id, countedCash: 0, closingStock: { milk: 5 } }), everyone);
    }
  });

  await t.test("account and team", async () => {
    await after("completeOnboarding on another phone", () => second.act({ action: "completeOnboarding" }), owners);
    const face = await saveImage(staff.actor, "image/png", Buffer.from("face"), false, true);
    await after("profile", () => staff.act({ action: "profile", name: "Ana Cruz", photo: face }), everyone);
    await after("member", () => boss.act({ action: "member", memberId: me.staff.memberId, rate: 750 }), everyone);
    await after("teamLink", () => boss.act({ action: "teamLink", on: true }), owners);
    await after("joining by the team link", async () => {
      const ben = new Phone("Ben", { id: randomUUID() }, businessId);
      await ben.send({ action: "acceptInvite", code: (await boss.state()).teamLink! });
    }, everyone);

    // Another business this person is on changes their name, and the list of businesses they can open.
    const side = await after("another business", () => runCommand(ana, { action: "setup", id: randomUUID(), name: "Ana's Bakes", currency: "PHP", timeZone: "UTC", pin }), [staff]);
    const elsewhere = { ...ana, businessId: side.business!.id };
    await after("a name changed on another business", () => runCommand(elsewhere, { action: "profile", name: "Ana C." }), everyone);
    await after("another business renamed", () => getDb().update(businesses).set({ name: "Bakes" }).where(eq(businesses.id, elsewhere.businessId)), [staff]);
    await after("deleteBusiness elsewhere", () => new Phone("Ana elsewhere", ana, elsewhere.businessId).send({ action: "deleteBusiness", businessId: elsewhere.businessId, pin }), [staff]);
    await after("an email invite from another business", async () => {
      const other = await runCommand({ id: randomUUID() }, { action: "setup", name: "Other team", currency: "PHP", timeZone: "UTC", pin });
      await getDb().insert(members).values({ id: randomUUID(), businessId: other.business!.id, email: ana.email, name: "Ana", roles: ["cashier"] });
    }, [staff]);

    await after("made a co-owner", () => boss.act({ action: "member", memberId: me.staff.memberId, rate: 750, owner: true }), everyone);
    await after("transferOwnership", () => boss.act({ action: "transferOwnership", memberId: me.staff.memberId }), everyone);
    await after("ownership back", () => staff.act({ action: "transferOwnership", memberId: me.boss.memberId }), everyone);
    await after("no longer a co-owner", () => boss.act({ action: "member", memberId: me.staff.memberId, rate: 750, owner: false }), everyone);
    assert.deepEqual((await staff.state()).team, []);
  });

  await t.test("time passing", async () => {
    const old = booking([slot(me.boss.memberId, "Boss")]);
    // It leaves the two-month window a moment from now, with nothing written.
    const endsAt = new Date(Date.now() - 62 * 86400000 + 1500).toISOString();
    await after("an old shift", () => getDb().insert(bookings).values({ ...old, businessId, startsAt: new Date(Date.parse(endsAt) - 3600000).toISOString(), endsAt, staff: [] }));
    assert.ok((await boss.state()).bookings!.some((entry) => entry.id === old.id));
    await after("it getting too old", () => new Promise((done) => setTimeout(done, 1600)), everyone);

    assert.equal(await boss.poll(), false);
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 7 * 86400000 });
    assert.equal(await boss.poll(), true, "a new week reloads the register once");
    assert.equal(await boss.poll(), false);
    t.mock.timers.reset();
  });

  await t.test("losing access", async () => {
    await boss.act({ action: "removeMember", memberId: me.staff.memberId });
    assert.equal(await staff.poll(), true);
    assert.equal((await staff.state()).business, null);
    assert.equal((await staff.state()).sales.length, 0);

    const leaver = new Phone("a leaver", { id: randomUUID() }, businessId);
    await leaver.send({ action: "acceptInvite", code: (await boss.state()).teamLink! });
    await leaver.poll();
    assert.equal((await leaver.state()).business?.id, businessId);
    await leaver.act({ action: "leaveTeam", businessId, memberId: (await leaver.state()).me!.memberId });
    assert.equal((await leaver.state()).business, null);

    await second.act({ action: "deleteBusiness", businessId });
    assert.equal(await boss.poll(), true);
    assert.equal((await boss.state()).business, null);
  });

  assert.deepEqual(registerActions.filter((action) => !used.has(action)), [], "every action needs a case above");
});

test("a changed poll carries only what the phone is missing", { skip }, async () => {
  const { businessId, boss, staff, me, settings } = await team();
  await boss.act({ action: "settings", name: "Kape", currency: "PHP", timeZone: "Asia/Manila", settings });
  await boss.act({ action: "menu", menu: [item("tea"), { ...item("counted"), uses: undefined, stock: true }] });
  const crew = [slot(me.boss.memberId, "Boss"), slot(me.staff.memberId, "Ana")];
  // Three closed tills with 60 receipts each: more than one page.
  for (let n = 0; n < 4; n++) {
    const shift = booking(crew);
    await boss.act({ action: "booking", booking: shift });
    await boss.act({ action: "open", bookingId: shift.id, openingCash: 0, stock: { milk: 500, counted: 500 } });
    if (n === 3) break;
    const state = await boss.state();
    await boss.act({ action: "sync", events: await Promise.all(Array.from({ length: 60 }, () => saleFor(state))) });
    await boss.act({ action: "close", shiftId: shift.id, countedCash: 0, closingStock: { milk: 440, counted: 500 } });
  }
  await staff.act({ action: "bootstrap", till: (await boss.state()).shift!.id });
  await staff.verify("start");

  const pull = async (phone: Phone) => {
    const state = await phone.state();
    const data = await phone.send({ action: "bootstrap", till: state.shift?.id ?? null, known: state.revision });
    await mergeServer(phone.key, data);
    return { data, pages: phone.pages };
  };
  const old = await staff.send({ action: "bootstrap", till: null });
  assert.equal(old.sales.length, 180);
  assert.equal(old.shifts.length, 4);
  assert.ok(staff.pages > 0);
  // A counted menu item is still named on a closed till's report.
  assert.ok(old.shifts.filter((s) => s.closedAt).every((s) => s.settings.stockItems!.some((i) => i.id === "counted") && !s.menu.length));

  await boss.act({ action: "sync", events: [await saleFor(await boss.state())] });
  const one = await pull(staff);
  assert.equal(one.data.sales.length, 1);
  assert.equal(one.pages, 0);
  assert.deepEqual(one.data.shifts.map((s) => s.closedAt), [null]);
  await staff.verify("one sale");

  // A till with a corrected receipt is read again whole. The others stay put.
  const closed = old.shifts.find((s) => s.closedAt)!;
  await getDb().update(sales).set({ reason: "Checked" }).where(sql`${sales.id} = (select id from ${sales} where shift_id = ${closed.id} order by sequence limit 1)`);
  assert.equal((await pull(staff)).data.sales.length, 60);
  await staff.verify("a corrected receipt");

  // More than a page of missing receipts still arrives, and only those tills'.
  await getDb().update(sales).set({ reason: "Checked again" }).where(sql`${sales.shiftId} in (select id from ${shifts} where business_id = ${businessId} and number <= 2)`);
  const many = await pull(staff);
  assert.equal(many.data.sales.length, 120);
  assert.equal(many.pages, 1);
  await staff.verify("two corrected tills");

  // Reopening an old till stretches the receipts range over closed tills past the last 30.
  await getDb().insert(shifts).values(Array.from({ length: 32 }, (_, n) => ({ businessId, deviceId: "old", number: n + 5, openingCash: 0, menu: [],
    openedAt: new Date().toISOString(), closedAt: new Date().toISOString() })));
  await staff.poll();
  await getDb().update(shifts).set({ closedAt: null }).where(sql`business_id = ${businessId} and number = 1`);
  await staff.poll();
  await getDb().update(sales).set({ reason: "Past the last 30" }).where(sql`${sales.shiftId} = (select id from ${shifts} where business_id = ${businessId} and number = 2)`);
  assert.equal((await pull(staff)).data.sales.length, 60);
  assert.deepEqual(shown(await staff.state()).sales, (await staff.full()).sales);
  assert.equal(await staff.poll(), false);

  // Nonsense, another role's and last week's revisions all mean a full reload.
  for (const known of [null, "x", { id: "a" }, { ...(await staff.state()).revision, scope: (await boss.state()).revision!.scope }]) {
    const data = await staff.send({ action: "bootstrap", till: null, known });
    assert.equal(data.sales.length, 181);
    assert.equal(data.revision!.base, undefined);
  }
});

test("work saved offline survives light polling, and refused changes come back out", { skip }, async () => {
  const { boss, staff, me, settings } = await team();
  await boss.act({ action: "settings", name: "Kape", currency: "PHP", timeZone: "Asia/Manila", settings });
  await boss.act({ action: "menu", menu: [item("tea")] });
  const shift = booking([slot(me.boss.memberId, "Boss"), slot(me.staff.memberId, "Ana")]);
  await boss.act({ action: "booking", booking: shift });
  await boss.act({ action: "open", bookingId: shift.id, openingCash: 0, stock: { milk: 50 } });
  await staff.act({ action: "bootstrap", till: shift.id });
  await staff.verify("start");

  const sell = async (phone: Phone) => {
    await saveCart(phone.key, [{ productId: "tea", quantity: 1, optionIds: [] }]);
    return (await checkout(phone.key, "cash", 300)).sale;
  };
  const flush = async (phone: Phone, lose = false) => {
    const state = await phone.state();
    const events = state.pending;
    const data = await phone.send({ action: "sync", till: state.shift!.id, known: state.revision ?? null, events });
    if (!lose) await mergeServer(phone.key, data, events.map((event) => event.id));
  };

  // The reply to a sale is lost while another phone sells. The retry brings back the saved receipt number.
  const first = await sell(staff);
  assert.equal((await staff.state()).revision!.stale, true);
  await boss.act({ action: "sync", events: [await saleFor(await boss.state())] });
  await flush(staff, true);
  await flush(staff);
  assert.equal((await staff.state()).pending.length, 0);
  assert.equal((await staff.state()).sales.find((sale) => sale.id === first.id)!.sequence, 2);
  await staff.verify("a lost reply");

  // A sale rung up while an older reply is on its way stays queued, and its till is read again.
  const state = await staff.state();
  await boss.act({ action: "sync", events: [await saleFor(await boss.state())] });
  const reply = await staff.send({ action: "bootstrap", till: shift.id, known: state.revision });
  const queued = await sell(staff);
  await mergeServer(staff.key, reply);
  assert.deepEqual((await staff.state()).pending.map((event) => event.id), [queued.id]);
  assert.deepEqual((await staff.state()).revision!.tills, []);
  await flush(staff);
  await staff.verify("a sale during a poll");

  // A partial reply that no longer matches this phone is never trusted as complete.
  const before = await staff.state();
  await boss.act({ action: "sync", events: [await saleFor(await boss.state())] });
  const partial = await staff.send({ action: "bootstrap", till: shift.id, known: before.revision });
  await staff.poll();
  await boss.act({ action: "sync", events: [await saleFor(await boss.state())] });
  await staff.poll();
  await mergeServer(staff.key, partial);
  assert.equal((await staff.state()).revision, undefined);
  await staff.verify("replies out of order");

  // A reversal with the wrong PIN is undone on the phone.
  await queueReversal(staff.key, first.id, "Wrong order", "9999");
  assert.ok((await staff.state()).sales.find((sale) => sale.id === first.id)!.reversedAt);
  await flush(staff);
  assert.equal((await staff.state()).sales.find((sale) => sale.id === first.id)!.reversedAt, undefined);
  await staff.verify("a declined reversal");

  await logExpense(staff.key, { label: "Ice", amount: 100, source: "till" });
  await flush(staff);
  await staff.verify("an expense");

  // A saved command shows right away and is dropped if refused, so nothing of it may be kept.
  const { state: guessed } = await queueCommand(boss.key, { action: "menu", menu: [item("tea", 999)], pin });
  assert.equal(guessed.menu[0].price, 999);
  assert.equal(guessed.revision, undefined);
  const discarded = await boss.send({ action: "bootstrap", till: shift.id });
  await mergeServer(boss.key, discarded, [guessed.pending[0].id]);
  assert.equal((await boss.state()).menu[0].price, 300);
  await boss.verify("a discarded change");
});
