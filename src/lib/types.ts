/** The id of a payment method in the shift's settings. Legacy shifts use "cash", "qr" and "card". */
export type Tender = string;
export type PaymentKind = "cash" | "wallet" | "card" | "bank" | "other";
export interface PaymentMethod {
  id: string;
  name: string;
  kind: PaymentKind;
  on: boolean;
  /** A photo of the payment, like a wallet screenshot, must be taken at checkout. */
  proof?: boolean;
  presetId?: string | null;
  icon?: string;
}
export interface Discount {
  id: string;
  name: string;
  /** percent: whole percent from 1 to 100. fixed: an amount in minor units. */
  type: "percent" | "fixed";
  value: number;
  on: boolean;
  /** A photo, like a senior or PWD ID, must be taken before the discount applies. */
  proof?: boolean;
}
export interface ChecklistItem {
  id: string;
  text: string;
  /** A photo of how it should look. */
  image?: string;
}
export type RegisterMode = "simple" | "advanced";
export type StockListField = "category" | "kind" | "supplier";

export interface Settings {
  /** Business-wide display mode. Registers without a saved mode use Advanced. */
  mode?: RegisterMode;
  receiptNote: string;
  payments: PaymentMethod[];
  discounts: Discount[];
  /** Ticked off before a shift opens. Missing on registers saved before checklists existed. */
  checklist?: ChecklistItem[];
  /** Things counted at opening and closing. */
  stockItems?: StockItem[];
  /** Reusable names, including choices that are not assigned to an item yet. */
  stockLists?: Partial<Record<StockListField, string[]>>;
  /** Menu categories kept even when they have no items. */
  menuCategories?: string[];
  pricing?: PricingRules;
  /** The business logo, an image address. */
  logo?: string;
  /** Brand color as #rrggbb. Buttons, highlights and dark cards take it. */
  brand?: string;
  /** The app's font, by id from the theme list. */
  font?: string;
  /** How round cards and buttons are. */
  radius?: "square" | "soft" | "round";
  /** Text color as #rrggbb. */
  ink?: string;
}
/** What a shift sells with. Copied when the shift opens, like its menu. */
export interface ShiftSettings extends Omit<Settings, "mode" | "menuCategories"> {
  currency: string;
}
export interface Option {
  id: string;
  name: string;
  price: number;
}
export interface OptionGroup {
  id: string;
  name: string;
  required: boolean;
  options: Option[];
}
export interface Product {
  id: string;
  name: string;
  category: string;
  price: number;
  groups: OptionGroup[];
  image?: string;
  /**
   * Older registers: the item itself is counted. Read as a stock item with the
   * item's id and name, used once per sale.
   */
  stock?: boolean;
  /** Stock items one of this uses up, like 1 pack of strawberries or 0.2 kg. */
  uses?: StockUse[];
  costing?: ProductCosting;
}
export interface ProductCosting {
  /** A costing recipe for the whole batch. The till uses Product.uses for stock deductions. */
  batch?: { servings: number; uses: StockUse[]; deductFromStock?: boolean };
  /** Minor currency units for one serving. */
  laborPerServing?: number;
  otherPerServing?: number;
  targetMargin?: number;
  sku?: string;
  notes?: string;
}
export interface PricingRules {
  targetMargin: number;
  /** Minor currency units. */
  roundingIncrement: number;
}
/** Something counted at opening and closing, like a strawberry pack or a kilo of ice. */
export interface StockItem {
  id: string;
  name: string;
  /** piece, pack, kg… */
  unit: string;
  /** Safe category label retained on till snapshots after recipe/cost details are removed. */
  group?: string;
  /** Added on the till, outside the business catalog. */
  tillOnly?: true;
  /**
   * Default starting quantity, in the item's unit, when there is no opening or closing count.
   * Shifts never change it, so booths and shifts don't overwrite each other.
   */
  onHand?: number;
  purchase?: StockPurchase;
  prep?: StockPrep;
  details?: StockItemDetails;
}
export interface StockItemDetails {
  sku?: string;
  category?: string;
  kind?: string;
  packDescription?: string;
  supplier?: string;
  costUpdatedOn?: string;
  notes?: string;
}
export interface StockPurchase {
  /** Cost of the whole pack, in minor currency units. */
  price: number;
  /** Quantity in the item's stock unit before losses. */
  quantity: number;
  /** Percentage of the pack that can be used. Defaults to 100. */
  yieldPercent?: number;
}
export interface StockPrep {
  /** Finished quantity in the stock item's unit. */
  yieldQuantity: number;
  uses: StockUse[];
  /** Optional additional cost for the entire batch in minor currency units. */
  extraBatchCost?: number;
}
export interface StockSet {
  eventId?: string;
  addition?: boolean;
  /** This event counted an existing catalog or menu item. */
  catalogItem?: true;
  stockId: string;
  /** With `addition`, what came in, or went out when negative. Otherwise the new total. */
  amount: number;
  /** ISO time it was set. */
  at: string;
  /** Who made the change. */
  by?: string;
}
/** Where an opening amount came from. */
export type StockStart = "counted" | "carried" | "saved";
export interface StockOrigin {
  items: Record<string, StockStart>;
  /** The closed shift of the same organizer and event whose closing counts were carried over. */
  from?: { id: string; number: number; bookingId?: string };
}
export interface StockUse {
  stockId: string;
  amount: number;
  notes?: string;
}
export type ExpenseDeduction = { id: string; name: string; kind: PaymentKind | "member" };

export interface Expense {
  id: string;
  shiftId: string;
  createdAt: string;
  label: string;
  amount: number;
  /** Paid from a till payment method, by a teammate, or from somewhere else ("other": no source to track). */
  source: "till" | "pocket" | "other";
  /** Selected source at the time of the expense. Older rows used the cash drawer or the logger. */
  deduction?: ExpenseDeduction | null;
  /** Who logged it. */
  by?: string;
  voidedAt?: string;
}
export type ExpenseInput = Pick<Expense, "label" | "amount" | "source" | "deduction">;
export type OpeningExpense = ExpenseInput & Pick<Expense, "id" | "createdAt">;

export type CashFloatSource = { source: Expense["source"]; deduction: ExpenseDeduction };
export interface CashFloatAddition extends CashFloatSource {
  id: string;
  amount: number;
  createdAt: string;
  by?: string;
}

export interface Business {
  id: string;
  name: string;
  currency: string;
  timeZone: string;
  settings: Settings;
}
export interface ClosingNeedInput {
  stockId: string;
  /** Accepted for quantities saved by earlier app versions. New selections only need an id. */
  amount?: number;
  /** Equipment typed in at closing that isn't on the stock list yet. */
  name?: string;
  unit?: string;
}
/** Item details captured at closing so the list survives catalog edits. */
export interface ClosingNeed extends ClosingNeedInput {
  /** Legacy reader compatibility; current automatic lists show status and remaining stock. */
  amount: number;
  name: string;
  unit: string;
  group: string;
  source?: "automatic" | "manual";
  status?: "out" | "low" | "needed";
  remaining?: number;
}
export interface Shift {
  soldOut?: string[];
  id: string;
  number: number;
  businessId: string;
  deviceId: string;
  openedAt: string;
  closedAt: string | null;
  openingCash: number;
  /** Cash added during the shift, already included in openingCash. */
  floatAdditions?: CashFloatAddition[];
  menu: Product[];
  /** Absent on shifts and device snapshots from before the first menu edit. */
  menuVersion?: string;
  /** Original ingredient rules for sales made before receipts carried a stock snapshot. */
  legacyStockUses?: Record<string, ReceiptStockUse[]>;
  settings: ShiftSettings;
  countedCash?: number;
  difference?: number;
  /** Opening count of each stock item, by stock item id. */
  stock?: Record<string, number>;
  /** How each opening amount was set: counted, carried over, or the saved starting amount. */
  stockOrigin?: StockOrigin;
  /** What was counted at closing, by stock item id. */
  closingStock?: Record<string, number>;
  /** Amounts on hand set during the shift, in the order they were set. Sales after each one take from it. */
  stockSets?: StockSet[];
  /** Coins and bills in the float, by denomination in minor units, like { "500": 15 }. */
  openingCount?: Record<string, number>;
  /** Coins and bills counted at closing, the same way. */
  closingCount?: Record<string, number>;
  /** Private photos of the booth when the till opened and closed. */
  openingPhotos?: string[];
  closingPhotos?: string[];
  closingNeeds?: ClosingNeed[];
  /** How much of each stock item the shift's sales used, saved at closing. */
  usedStock?: Record<string, number>;
  /** What each stock item had left when the shift closed: the count, or what the sales left. */
  leftStock?: Record<string, number>;
  /** When this shift's leftovers were merged into the stock items' starting amounts. */
  mergedAt?: string;
  /** Who opened the till. */
  openedBy?: string;
  /** The scheduled shift this till ran for. */
  bookingId?: string;
  /** Checklist lines ticked when the shift opened. */
  checklist?: string[];
}
export interface CartLine {
  productId: string;
  optionIds: string[];
  quantity: number;
}
export interface ReceiptStockUse {
  stockId: string;
  amount: number;
  counted?: true;
}
export interface ReceiptLine extends CartLine {
  name: string;
  options: string[];
  unitPrice: number;
  /** Ingredient quantities per unit at the time of this sale. */
  stockUses?: ReceiptStockUse[];
}
export interface Sale {
  id: string;
  shiftId: string;
  sequence: number;
  createdAt: string;
  lines: ReceiptLine[];
  subtotal: number;
  /** Every discount taken off, in the shift's discount order. Read with saleDiscounts(). */
  discounts?: SaleDiscount[];
  /** Receipts saved before a sale could take more than one discount. */
  discount?: SaleDiscount;
  total: number;
  tender: Tender;
  payment: Pick<PaymentMethod, "id" | "name" | "kind" | "icon" | "presetId">;
  /** Cash handed over for the last part. Above the total only when change was given. */
  received: number;
  change: number;
  /**
   * Set when the sale was paid with more than one method, in the order they were taken.
   * Amounts add up to the total. The last part is `payment`, and `received`/`change` belong to it.
   */
  splits?: SalePart[];
  reversedAt?: string;
  reason?: string;
  /** Photos of the payment or discount ID. Data URLs until they sync. */
  proofs?: string[];
}
export interface SaleDiscount {
  id: string;
  name: string;
  amount: number;
}
/** One method's share of a split sale. */
export type SalePart = Sale["payment"] & { amount: number };
export interface StockCountEvent {
  type: "stockCount";
  id: string;
  shiftId: string;
  at: string;
  item: Pick<StockItem, "id" | "name" | "unit">;
  /** With `addition`, what came in, or went out when negative. Otherwise the new total. */
  amount: number;
  addition: boolean;
  previous: number | null;
  by?: string;
}
export interface ReversalEvent {
  type: "reversal";
  id: string;
  shiftId: string;
  targetId: string;
  at: string;
  reason: string;
  approval: string;
}
export type SyncIssue = { id: string; message: string };
export type RegisterEvent =
  | StockCountEvent
  | ReversalEvent
  | { id: string; shiftId: string; type: "sale"; sale: Sale; menuVersion?: string }
  | { id: string; shiftId: string; type: "expense"; expense: Expense }
  | { id: string; shiftId: string; type: "editExpense"; targetId: string; changes: ExpenseInput }
  | { id: string; shiftId: string; type: "unexpense"; targetId: string }
  | {
      id: string;
      shiftId: string;
      type: "availability";
      targetId: string;
      soldOut: boolean;
    };
export type Role = "cashier" | "server";
/** What someone does on one shift. One person can run the till and serve. */
export type ShiftRole = Role | "both";
export interface Member {
  id: string;
  name: string;
  email: string;
  roles: Role[];
  /** Default pay for one shift, in minor units. */
  rate: number;
  owner: boolean;
  /** The account that created the business. */
  primaryOwner?: boolean;
  /** True once they signed in with the invited email or opened their invite link. */
  joined: boolean;
  /** Pending invites only, for the owner: the code in their /i/ link. */
  inviteCode?: string;
  photo?: string;
  /** Staff records. Only the person and the business owners see them. */
  details?: StaffDetails;
}
/** What the team fills in for staff records, event coordination and emergencies. */
export interface StaffDetails {
  /** YYYY-MM-DD. */
  birthday?: string;
  email?: string;
  phone?: string;
  /** Picked on the map, the same way a shift's location is. */
  address?: Place;
  emergencyName?: string;
  emergencyRelationship?: string;
  emergencyPhone?: string;
  /** A private photo of any government-issued ID. */
  validId?: string;
  /** A private photo of a health ID or certificate. Optional. */
  healthId?: string;
}
/** The joined teammates visible to everyone in the business. */
export type TeamRosterMember = Pick<Member, "id" | "name" | "owner" | "primaryOwner">;
/** Who is using this register. */
export interface Me {
  rate?: number;
  memberId: string;
  name: string;
  roles: Role[];
  owner: boolean;
  photo?: string;
  details?: StaffDetails;
}
export interface Place {
  name: string;
  address?: string;
  lat?: number;
  lon?: number;
}
export interface Tag {
  id: string;
  name: string;
}
export interface Organizer extends Tag {
  events: Tag[];
}
export interface StaffSlot {
  memberId: string;
  name: string;
  role: ShiftRole;
  /** Hidden from teammates other than the owner. */
  salary?: number;
}
/** A scheduled shift: a pop-up slot that people work and that should pay for itself. */
export interface Booking {
  id: string;
  startsAt: string;
  endsAt: string;
  place: Place | null;
  organizer: Tag | null;
  event: Tag | null;
  /** Display order among shifts for the same event on this business day. */
  shiftOfDay?: number;
  /** People needed. */
  seats: number;
  staff: StaffSlot[];
  /** Rent or booth fee, owner only. When set, the till must log Rent before closing. Profit uses logged expenses instead. */
  rent?: number;
  /** Shared with the team in place of the amount: rent is set, so the till must log Rent before closing. */
  rentDue?: boolean;
  /** Sales that earn the incentive. 0 means no quota. */
  quota: number;
  /** Paid to each person on the shift when sales reach the quota. */
  incentive: number;
  /** Owner only: net sales rung up on tills opened for this shift. */
  sales?: number;
  /** Owner only: expenses logged on tills opened for this shift. */
  expenses?: number;
  /** Whether sales reached the quota. Shared with the team, unlike the sales figure. */
  hit?: boolean;
  /** A till for this booking was closed, even if it has aged out of till history. */
  tillClosed?: boolean;
}
export type BookingRecordKind = "sales" | "expenses";
export type BookingRecords = {
  sales: Sale[];
  expenses: Expense[];
  paymentSettings?: Pick<ShiftSettings, "currency" | "payments">;
};

/** A business this person can switch to. */
export interface BusinessSummary {
  id: string;
  name: string;
  owner: boolean;
  logo?: string;
  brand?: string;
}
export interface Bootstrap {
  offlineReversalKey?: string;
  /** Scoped to the signed-in account, across its businesses and devices. */
  onboardingComplete?: boolean;
  businesses?: BusinessSummary[];
  business: Business | null;
  me?: Me | null;
  team?: Member[];
  /** Owners only: the code in the team's open /i/ link, while it is on. */
  teamLink?: string;
  teamRoster?: TeamRosterMember[];
  organizers?: Organizer[];
  bookings?: Booking[];
  menu: Product[];
  shift: Shift | null;
  /** Open tills without an accessible roster, for owner-assisted relinking or closing. */
  recoveryTillIds?: string[];
  soldOut: string[];
  sales: Sale[];
  shifts: Shift[];
  /** Expenses logged on the shifts above. */
  expenses?: Expense[];
  /** Profile photos of everyone on the team, by member id. */
  faces?: Record<string, string>;
}
export type DeletedRecord =
  | { kind: "menuItem"; item: Product; index: number }
  | { kind: "booking"; booking: Booking };

/** What a phone holds, so the server can send only what changed since. */
export interface Revision {
  id: string;
  /** The account, role, week and app version it was read for. */
  scope: string;
  /** Set on a reply that left out records already held in this earlier revision. */
  base?: string;
  /** Each recent till: its number, the state of its record, its last receipt number and the state of its receipts. */
  tills: [number: number, record: string, last: number, receipts: string][];
  /** This phone changed its own copy since, so it needs the server's version back. */
  stale?: boolean;
}

export type RegisterResponse = Bootstrap & {
  revision?: Revision;
  syncIssues?: SyncIssue[];
  joinedExistingTill?: boolean;
  inviteDelivery?: "sent" | "failed" | "unavailable";
  deletedRecord?: DeletedRecord;
};

export interface RegisterState extends Bootstrap {
  revision?: Revision;
  syncIssues?: SyncIssue[];
  closingShiftId?: string;
  cart: CartLine[];
  pending: (RegisterEvent | import("./offline-command").CommandEvent)[];
  deviceId: string;
}

/** What an /i/ or /j/ link shows before sign-in. */
export interface LinkPreview {
  business: { name: string; logo?: string; brand?: string };
  /** No name on the team's open link: whoever opens it joins as themselves. */
  invite?: { name?: string; owner: boolean; invitedBy?: string };
  shift?: {
    startsAt: string;
    endsAt: string;
    timeZone: string;
    place?: string;
    event?: string;
    seats: number;
    taken: number;
  };
}
