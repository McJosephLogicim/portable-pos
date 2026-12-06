import {
  bigint,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { isNull, sql } from "drizzle-orm";
import type {
  Expense,
  CashFloatAddition,
  ClosingNeed,
  Organizer,
  Place,
  Product,
  Role,
  StaffSlot,
  Tag,
  ReceiptLine,
  Sale,
  Settings,
  StaffDetails,
  ShiftSettings,
  Tender,
  StockOrigin,
  StockSet,
} from "../lib/types";

export const register = pgSchema("portable_pos");
const money = (name: string) => bigint(name, { mode: "number" });
const date = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "string" });

type MenuRevision = { id: string; appliedAt: string; previousMenu: Product[] };

export const completedOnboarding = register.table("completed_onboarding", {
  userId: uuid("user_id").primaryKey(),
}).enableRLS();

export const businesses = register
  .table("businesses", {
    id: uuid().primaryKey().defaultRandom(),
    // One person can own several businesses.
    ownerId: uuid("owner_id").notNull(),
    name: text().notNull(),
    currency: text().notNull(),
    timeZone: text("time_zone").notNull(),
    pinHash: text("pin_hash").notNull(),
    reversalPrivateKey: text("reversal_private_key"),
    failedPins: integer("failed_pins").default(0).notNull(),
    lastFailedAt: date("last_failed_at"),
    menu: jsonb().$type<Product[]>().default([]).notNull(),
    // Null until the owner saves settings; read as the defaults for the currency.
    settings: jsonb().$type<Settings>(),
    organizers: jsonb().$type<Organizer[]>().default([]).notNull(),
    // The team's open /i/ link: anyone who opens it and signs in joins as a team member.
    // Null while the link is off. Replacing it makes the old link stop working.
    teamInviteCode: text("team_invite_code"),
    createdAt: date("created_at").defaultNow().notNull(),
  }, (t) => [index().on(t.ownerId), uniqueIndex("businesses_team_invite_code").on(t.teamInviteCode)])
  .enableRLS();

export const shifts = register
  .table(
    "shifts",
    {
      id: uuid().primaryKey().defaultRandom(),
      businessId: uuid("business_id")
        .references(() => businesses.id)
        .notNull(),
      deviceId: text("device_id").notNull(),
      number: integer().notNull(),
      openedAt: date("opened_at").notNull(),
      closedAt: date("closed_at"),
      openingCash: money("opening_cash").notNull(),
      floatAdditions: jsonb("float_additions").$type<CashFloatAddition[]>(),
      countedCash: money("counted_cash"),
      difference: money("difference"),
      menu: jsonb().$type<Product[]>().notNull(),
      menuHistory: jsonb("menu_history").$type<MenuRevision[]>().default([]).notNull(),
      soldOut: jsonb("sold_out").$type<string[]>().default([]).notNull(),
      // Null for shifts opened before settings existed (cash, QR and card).
      settings: jsonb().$type<ShiftSettings>(),
      stock: jsonb().$type<Record<string, number>>(),
      // How each opening amount was set, and which shift's closing counts carried over.
      stockOrigin: jsonb("stock_origin").$type<StockOrigin>(),
      bookingId: uuid("booking_id"),
      checklist: jsonb().$type<string[]>(),
      closingStock: jsonb("closing_stock").$type<Record<string, number>>(),
      openedBy: text("opened_by"),
      tillDevices: jsonb("till_devices").$type<Record<string, string[]>>(),
      openingCount: jsonb("opening_count").$type<Record<string, number>>(),
      closingCount: jsonb("closing_count").$type<Record<string, number>>(),
      openingPhotos: jsonb("opening_photos").$type<string[]>(),
      closingPhotos: jsonb("closing_photos").$type<string[]>(),
      closingNeeds: jsonb("closing_needs").$type<ClosingNeed[]>(),
      usedStock: jsonb("used_stock").$type<Record<string, number>>(),
      stockSets: jsonb("stock_sets").$type<StockSet[]>(),
      // What each stock item had left at closing: counted, or worked out from the sales.
      leftStock: jsonb("left_stock").$type<Record<string, number>>(),
      // When its leftovers were added into the stock items' starting amounts.
      mergedAt: date("merged_at"),
    },
    (t) => [
      unique().on(t.businessId, t.number),
      // Booths run side by side on their own phones, one open till per scheduled shift.
      uniqueIndex("one_open_booking").on(t.businessId, t.bookingId).where(isNull(t.closedAt)),
    ],
  )
  .enableRLS();

export const sales = register
  .table(
    "sales",
    {
      id: uuid().primaryKey(),
      shiftId: uuid("shift_id")
        .references(() => shifts.id)
        .notNull(),
      sequence: integer().notNull(),
      createdAt: date("created_at").notNull(),
      lines: jsonb().$type<ReceiptLine[]>().notNull(),
      subtotal: money("subtotal"),
      // Receipts from before discounts could stack. New receipts use discounts.
      discount: jsonb().$type<NonNullable<Sale["discount"]>>(),
      discounts: jsonb().$type<NonNullable<Sale["discounts"]>>(),
      total: money("total").notNull(),
      tender: text().$type<Tender>().notNull(),
      payment: jsonb().$type<Sale["payment"]>(),
      received: money("received").notNull(),
      change: money("change").notNull(),
      // Each method's share when the sale was split. Null when one method paid it all.
      splits: jsonb().$type<NonNullable<Sale["splits"]>>(),
      reversedAt: date("reversed_at"),
      reason: text(),
      // Photos of the payment or the discount ID, stored as private images.
      proofs: jsonb().$type<string[]>(),
    },
    (t) => [unique().on(t.shiftId, t.sequence)],
  )
  .enableRLS();

export const offlineCommands = register.table("offline_commands", {
  id: uuid().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
  fingerprint: text().notNull(),
}).enableRLS();

export const syncedEvents = register
  .table(
    "synced_events",
    {
      id: uuid().primaryKey(),
      shiftId: uuid("shift_id")
        .references(() => shifts.id)
        .notNull(),
      fingerprint: text().notNull(),
      rejection: text(),
    },
    (t) => [index().on(t.shiftId)],
  )
  .enableRLS();

/** Money spent during a shift, from the till or out of someone's pocket. */
export const expenses = register
  .table(
    "expenses",
    {
      id: uuid().primaryKey(),
      shiftId: uuid("shift_id")
        .references(() => shifts.id)
        .notNull(),
      createdAt: date("created_at").notNull(),
      label: text().notNull(),
      amount: money("amount").notNull(),
      source: text().$type<"till" | "pocket" | "other">().notNull(),
      deduction: jsonb().$type<NonNullable<Expense["deduction"]>>(),
      by: text(),
      voidedAt: date("voided_at"),
    },
    (t) => [index().on(t.shiftId)],
  )
  .enableRLS();

/** People on a business's team. The owner has a row too, so they can work shifts. */
export const members = register
  .table(
    "members",
    {
      id: uuid().primaryKey(),
      businessId: uuid("business_id")
        .references(() => businesses.id)
        .notNull(),
      // Null until the invited person signs in with the invited email or opens their invite link.
      userId: uuid("user_id"),
      // Empty when the owner invited them by link only.
      email: text().notNull(),
      // The code in a pending invite's /i/ link. Cleared once someone joins with it.
      inviteCode: text("invite_code"),
      name: text().notNull(),
      roles: jsonb().$type<Role[]>().notNull(),
      rate: money("rate").default(0).notNull(),
      owner: boolean().default(false).notNull(),
      // Name, photo and details of a joined person are copies of their profile (see profiles),
      // kept the same on every business by database triggers. Saving them here updates the profile.
      // A profile photo, shown on shifts, leaderboards and shift reports.
      photo: text(),
      // Staff records the person fills in after joining. Owners and the person only.
      details: jsonb().$type<StaffDetails>(),
      createdAt: date("created_at").defaultNow().notNull(),
    },
    (t) => [
      // A person can be on several businesses, once each.
      uniqueIndex("members_business_user").on(t.businessId, t.userId),
      index("members_user_index").on(t.userId),
      uniqueIndex("members_email").on(t.businessId, sql`lower(${t.email})`).where(sql`${t.email} <> ''`),
      uniqueIndex("members_invite_code").on(t.inviteCode),
    ],
  )
  .enableRLS();

/**
 * One profile per account: name, photo and staff details, the same on every business.
 * Triggers (0024_shared_profile.sql) copy it into each members row the account has.
 */
export const profiles = register
  .table("profiles", {
    userId: uuid("user_id").primaryKey(),
    name: text().notNull(),
    photo: text(),
    details: jsonb().$type<StaffDetails>(),
    // True once the person typed their name. Until then an owner's name for their invite wins.
    named: boolean().default(false).notNull(),
    updatedAt: date("updated_at").defaultNow().notNull(),
  })
  .enableRLS();

/** Scheduled shifts: when and where people work, and what the slot costs. */
export const bookings = register
  .table(
    "bookings",
    {
      id: uuid().primaryKey(),
      businessId: uuid("business_id")
        .references(() => businesses.id)
        .notNull(),
      startsAt: date("starts_at").notNull(),
      endsAt: date("ends_at").notNull(),
      place: jsonb().$type<Place>(),
      organizer: jsonb().$type<Tag>(),
      event: jsonb().$type<Tag>(),
      seats: integer().notNull(),
      staff: jsonb().$type<StaffSlot[]>().default([]).notNull(),
      rent: money("rent").default(0).notNull(),
      quota: money("quota").default(0).notNull(),
      incentive: money("incentive").default(0).notNull(),
    },
    (t) => [index().on(t.businessId, t.startsAt)],
  )
  .enableRLS();

const bytes = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

/** Photos of menu items, checklist steps, logos and sale proofs. Served by id, which is never reused. */
export const images = register
  .table(
    "images",
    {
      id: uuid().primaryKey(),
      // Null for a profile photo or ID whose business was deleted: it belongs to the person.
      businessId: uuid("business_id").references(() => businesses.id),
      type: text().notNull(),
      data: bytes().notNull(),
      // Proof photos are only served to people on the business.
      private: boolean().default(false).notNull(),
      // ID documents: served only to this member and the business owners.
      memberId: uuid("member_id"),
      // Profile photos and ID documents belong to the account, so every business shows them.
      // ID documents are served only to this person and the owners of a business they're on.
      userId: uuid("user_id"),
      createdAt: date("created_at").notNull(),
    },
    (t) => [index().on(t.businessId), index().on(t.userId)],
  )
  .enableRLS();
