"use client";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { Activity, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { BookOpen, CalendarDays, ChevronDown, ReceiptText, ShoppingBag, UserRound, Wallet, X } from "lucide-react";
import { ClosedSellScreen, SellScreen } from "./sell";
import { SalesScreen, type SalesFocus } from "./sales";
import { ShiftScreen } from "./shift";
import { SettingsScreen, type SettingsPage, type EditorProps } from "./settings";
import { RecipesScreen, type RecipesPage } from "./recipes";
import { ScheduleScreen } from "./schedule";
import { LeaderboardPage } from "./leaderboard";
import { ProfilePage } from "./profile";
import { captureScreen, HistoryScreen, restoreScreen, useScreenHistory } from "./screen-history";
import { Account, AccountLinkError, AccountSwitcher, Setup, type AccountEntry } from "./account";
import { BusinessMark, BusinessSwitcher, initialsOf } from "./businesses";
import { LoadingScreen } from "./loading-screen";
import { Onboarding } from "./onboarding";
import { OfflineBanner, SyncBanner, ReviewCommand } from "./register-banners";
import { buzz, CelebrateProvider, ConfirmSheet, FacesProvider, facesOf, Notice, PhotoProvider, PinProvider, ProfileLinkProvider, ProofProvider, Toast } from "./ui";
import { installRejects, onReject } from "@/lib/reject";
import { blobToDataUrl, compressPhoto, dataUrlToBlob } from "@/lib/photo";
import { accountSession, accountsEnabled, api, authClient, authForUser, checkRegister, checkSavedLogin, forgetAccount, loadBookingRecords, parseKey, proofBlob, registerKey, rememberAccount, RequestFailure, savedAccounts, uploadImage, type SavedAccount } from "@/lib/client";
import {
  beginClose,
  cacheBusinessRegister,
  cancelClose,
  checkout,
  clearRegister,
  editExpense,
  dismissSyncIssue,
  queueReversal, queueCommand, pauseCommand, retryCommand,
  saveStockCount,
  loadRegister, readDownload, saveDownload,
  logExpense,
  mergeServer,
  removeExpense,
  saveCart,
  setAvailability,
  subscribeRegister,
  uploadProofs,
} from "@/lib/register-store";
import { applyTheme } from "@/lib/theme";
import { matchCode, readInviteCode, readJoinCode, SHIFT_CODE, TEAM_CODE } from "@/lib/join-link";
import { friendlyError } from "@/lib/errors";
import { demoAction, demoBootstrap, DEMO, type Opening, type OwnerAction } from "@/lib/demo";
import type { SplitInput } from "@/lib/domain";
import { offlineProblem, prepareOffline } from "@/lib/service-worker";
import { LoginExpired, loginDeadline } from "@/lib/login-session";
import { commandBase, commandBookingIds, digest, exitsRegister } from "@/lib/offline-command";
import { documentCommandPhotos, privateCommandPhotos } from "@/lib/booth-photos";
import { isOnShift } from "@/lib/team";
import { staffDetailsDone } from "@/lib/staff-details";
import { StaffDetailsPrompt } from "./staff-details";
import type { MenuCategoryChange } from "@/lib/menu-categories";
import type { BookingRecordKind, BookingRecords, CartLine, ExpenseInput, RegisterResponse, RegisterState, Tender } from "@/lib/types";

const tabs = [
  { id: "sell", name: "Sell", icon: ShoppingBag },
  { id: "sales", name: "Sales", icon: ReceiptText },
  { id: "shift", name: "Till", icon: Wallet },
  { id: "schedule", name: "Shifts", icon: CalendarDays },
  { id: "recipes", name: "Recipes", icon: BookOpen },
] as const;
type Tab = (typeof tabs)[number]["id"] | "settings";
type Screen =
  | { tab: "sell" | "add-business" }
  | { tab: "shift"; openingId?: string }
  | { tab: "sales"; focus?: SalesFocus }
  | { tab: "schedule"; leaderboard?: boolean; shared?: { bookingId: string | null } }
  | { tab: "settings"; page?: SettingsPage }
  | { tab: "recipes"; page?: RecipesPage }
  | { tab: "profile"; memberId: string };

const SELL: Screen = { tab: "sell" };

function isTabHome(screen: Screen) {
  switch (screen.tab) {
    case "recipes":
    case "settings":
      return !screen.page;
    case "shift":
      return !screen.openingId;
    case "schedule":
      return !screen.leaderboard && !screen.shared;
    case "sales":
      return !screen.focus;
    case "sell":
      return true;
    case "add-business":
    case "profile":
      return false;
  }
}

function screenName(screen?: Screen) {
  if (!screen) return undefined;
  if (screen.tab === "settings" || screen.tab === "recipes") {
    const titles = {
      business: "business settings", checklist: "opening checklist", currency: "currency and time",
      discounts: "discounts", organizers: "organizers", payments: "payment methods", team: "team",
      menu: "menu items", categories: "categories", choices: "choices", stock: "stock items",
      prep: "prep", "stock-lists": "stock lists", costing: "menu costing", pricing: "pricing rules",
      preview: "menu preview",
    } as const;
    return screen.page ? titles[screen.page] : screen.tab;
  }
  if (screen.tab === "schedule") return screen.leaderboard ? "leaderboard" : "shifts";
  if (screen.tab === "shift") return screen.openingId ? "open till" : "till";
  if (screen.tab === "add-business") return "add a business";
  if (screen.tab === "profile") return "profile";
  return screen.tab === "sell" ? "selling" : "sales";
}
type UndoNotice = {
  id: string;
  text: string;
  restoredText: string;
  restore: (pin: string) => Promise<void>;
};
type JoinTarget =
  | { businessId: string; bookingId: string | null }
  | { code: NonNullable<ReturnType<typeof readJoinCode>> };
const ACTIVE = "portable-pos-account";
const DEMO_SESSION = "portable-pos-demo";
const LEGACY_INVITE = "portable-pos-invite";
const REGISTER_ENTRY: AccountEntry = { kind: "register" };

function clearLinkParams(...params: string[]) {
  const url = new URL(location.href);
  for (const param of params) url.searchParams.delete(param);
  history.replaceState(history.state, "", url);
}

/** Keep the account's usual cache key when a link opens its primary business. */
async function keyForBusiness(userId: string, businessId: string) {
  const first = await loadRegister(userId);
  return first.business?.id === businessId ? userId : registerKey(userId, businessId);
}

async function prepareBusiness(userId: string, businessId: string, isCurrent: () => boolean) {
  const id = await keyForBusiness(userId, businessId);
  const saved = await loadRegister(id);
  if (saved.business?.id === businessId && (saved.offlineReversalKey || !navigator.onLine)) return { id, downloaded: false };
  if (!navigator.onLine) throw Error("Connect once to download this business to this device.");
  return locked("sync-" + id, async () => {
    if (!isCurrent()) return;
    const current = await loadRegister(id);
    if (current.business?.id === businessId && (current.offlineReversalKey || current.pending.length)) return { id, downloaded: false };
    const data = await api(id, { action: "bootstrap", deviceId: current.deviceId, till: current.shift?.id ?? null });
    if (!isCurrent()) return;
    if (data.business?.id !== businessId) throw Error("This business is no longer available to your account.");
    if (current.business?.id === businessId) await mergeServer(id, data);
    else await cacheBusinessRegister(id, data);
    return { id, downloaded: true };
  });
}
async function locked<T>(name: string, action: () => Promise<T>): Promise<T> {
  if (navigator.locks)
    return navigator.locks.request("portable-pos:" + name, action);
  throw Error(
    "Use a current browser with register locking support to operate this till.",
  );
}
function message(e: unknown) {
  return friendlyError(e, "The register couldn't finish that. Try again.");
}
function syncFailure(error: unknown) {
  return { text: message(error), unreachable: error instanceof Error && Boolean(error.cause) && !(error instanceof RequestFailure), needsSignIn: error instanceof RequestFailure && error.status === 401 };
}
async function syncRegister(
  key: string,
  force = false,
  reload = false,
): Promise<RegisterState> {
  return locked("sync-" + key, async () => {
    let current = await loadRegister(key);
    if (!navigator.onLine) return current;
    if (key === DEMO) {
      if (current.pending.length)
        return mergeServer(
          key,
          current,
          current.pending.map((p) => p.id),
        );
      return current;
    }
    if (!current.pending.length && force) {
      const data = await checkRegister(key, {
        deviceId: current.deviceId, till: current.shift?.id ?? null, known: reload ? null : current.revision ?? null,
      });
      return data ? mergeServer(key, data) : current;
    }
    const accountBusiness = current.business ? registerKey(parseKey(key).userId, current.business.id) : key;
    while (current.pending.length) {
      const first = current.pending[0];
      if (first.type === "command") {
        if (first.failure) throw Error(first.failure);
        let data: RegisterResponse;
        try {
          for (const [id, photo] of Object.entries(first.photos ?? {})) {
            const command = first.request.command;
            const proof = privateCommandPhotos(command.action, command);
            const blob = dataUrlToBlob(photo);
            const address = await uploadImage(accountBusiness, blob, proof, command.action === "profile", id, documentCommandPhotos(command.action, command));
            if (proof) await saveDownload(key, current.business!.id, address, blob);
          }
          data = await api(accountBusiness, { action: "offlineCommand", request: first.request, approval: first.approval, known: current.revision ?? null });
        } catch (error) {
          if (error instanceof RequestFailure && [400, 403, 404, 409, 413, 415, 422].includes(error.status))
            await pauseCommand(key, first.id, message(error));
          throw error;
        }
        if (data.inviteDelivery && data.inviteDelivery !== "sent")
          data.syncIssues = [{ id: first.id, message: "Invitation saved. Open the pending invitation to resend its email or copy the link." }];
        current = await mergeServer(key, data, [first.id]);
        continue;
      }
      const events = [];
      let bytes = 0;
      // The server takes one shift per batch. Work for a shift another phone closed goes first.
      const shiftId = current.pending[0].shiftId;
      for (const event of current.pending.slice(0, 25)) {
        if (event.type === "command" || event.shiftId !== shiftId) break;
        const size = new TextEncoder().encode(JSON.stringify(event)).length;
        if (events.length && bytes + size > 1_500_000) break;
        events.push(event);
        bytes += size;
      }
      const withPhotos = events.filter((e) => e.type === "sale" && e.sale.proofs?.some((url) => url.startsWith("data:")));
      if (withPhotos.length) {
        const businessId = current.business!.id;
        await uploadProofs(key, async (url) => {
          const photo = dataUrlToBlob(url);
          const address = await uploadImage(accountBusiness, photo, true);
          await saveDownload(key, businessId, address, photo);
          return address;
        }, new Set(withPhotos.map((e) => e.id)));
        current = await loadRegister(key);
        continue;
      }
      const data = await api(accountBusiness, {
        action: "sync",
        deviceId: current.deviceId,
        till: current.shift?.id ?? null,
        known: reload ? null : current.revision ?? null,
        events,
      });
      current = await mergeServer(
        key,
        data,
        events.map((p) => p.id),
      );
    }
    return current;
  });
}
export function Workspace() {
  const [key, setKey] = useState<string | null>(null),
    [state, setState] = useState<RegisterState | null>(null);
  const businessId = state?.business?.id;
  const historyRequests = useRef(new Map<string, Promise<BookingRecords>>());
  const bookingRecords = useCallback(async (bookingId: string, kind: BookingRecordKind, amount: number, cached = false) => {
    if (!key || !businessId) throw Error("Register unavailable.");
    const resource = "booking:" + bookingId + ":" + kind;
    const saved = await readDownload<{ amount: number; records: BookingRecords }>(key, businessId, resource);
    if (saved && (!navigator.onLine || (cached && saved.amount === amount))) return saved.records;
    if (!navigator.onLine) throw Error("This shift history has not downloaded yet.");
    const id = JSON.stringify([key, businessId, resource, amount]);
    let loading = historyRequests.current.get(id);
    if (!loading) {
      loading = loadBookingRecords(registerKey(parseKey(key).userId, businessId), bookingId, kind).then(async (records) => {
        await saveDownload(key, businessId, resource, { amount, records });
        return records;
      }).finally(() => historyRequests.current.delete(id));
      historyRequests.current.set(id, loading);
    }
    return loading;
  }, [key, businessId]);

  const downloadProof = useCallback(async (url: string) => {
    if (!key || !businessId) throw Error("Register unavailable.");
    const saved = await readDownload<Blob>(key, businessId, url);
    if (saved) return saved;
    if (!navigator.onLine) throw Error("This receipt photo has not downloaded yet.");
    const blob = await proofBlob(registerKey(parseKey(key).userId, businessId), url);
    await saveDownload(key, businessId, url, blob);
    return blob;
  }, [key, businessId]);
  const navigation = useScreenHistory<Screen>(SELL);
  const resetNavigation = navigation.reset;
  const [online, setOnline] = useState(true),
    [checkedConnection, setCheckedConnection] = useState(false),
    [notice, setNotice] = useState(""),
    [syncError, setSyncError] = useState<ReturnType<typeof syncFailure> | null>(null),
    [syncAttempts, setSyncAttempts] = useState<{ key: string }[]>([]),
    [ready, setReady] = useState(false);
  const [account, setAccount] = useState(false),
    [pending, setPending] = useState(false),
    [bootError, setBootError] = useState(""),
    [toast, setToast] = useState(""),
    [toastStamp, setToastStamp] = useState(0),
    [undoNotices, setUndoNotices] = useState<UndoNotice[]>([]),
    [confirmSignOut, setConfirmSignOut] = useState(false),
    [switching, setSwitching] = useState<string | null>(null);
  const [pickingAccount, setPickingAccount] = useState(false);
  const [deferredOnboarding, setDeferredOnboarding] = useState<string | null>(null);
  const [signingInto, setSigningInto] = useState<SavedAccount | "new" | null>(null);
  const [entry, setEntry] = useState<AccountEntry | null>(null);
  const [resolvingLink, setResolvingLink] = useState(false);
  const [linkProblem, setLinkProblem] = useState<{ title: string; detail: string; switchAccount?: boolean } | null>(null);
  const active = useRef<string | null>(null),
    syncBusy = useRef(false),
    joinTarget = useRef<JoinTarget | null>(null),
    inviteTarget = useRef<string | null>(null);
  const demoEntry = useRef<ReturnType<typeof captureScreen>>(undefined);
  useLayoutEffect(() => {
    if (key || !entry || !demoEntry.current) return;
    restoreScreen(demoEntry.current);
    demoEntry.current = undefined;
  }, [key, entry]);
  // Toasts sit in the top layer, above any open sheet, so a refused tap inside a sheet still
  // shows its reason. Re-raised on each new toast, in case a sheet opened since the last one.
  const toastLayer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = toastLayer.current;
    if (!node || typeof node.showPopover !== "function") return;
    node.popover = "manual";
    if (node.matches(":popover-open")) node.hidePopover();
    node.showPopover();
  }, [toast, toastStamp, undoNotices.length]);
  // A tap on something blocked (a future shift, a sold-out item) says why in the toast.
  useEffect(() => {
    const uninstall = installRejects();
    const unlisten = onReject((reason) => {
      setToast(reason);
      setToastStamp((n) => n + 1);
    });
    return () => {
      uninstall();
      unlisten();
    };
  }, []);
  const show = useCallback((id: string, s: RegisterState) => {
    if (active.current === id) setState(s);
  }, []);
  const openLogin = useCallback(() => {
    sessionStorage.removeItem(DEMO_SESSION);
    active.current = null;
    setKey(null);
    setState(null);
    setAccount(false);
    setPickingAccount(false);
    setSigningInto(null);
    setBootError("");
    setNotice("");
    setSyncError(null);
    setLinkProblem(null);
    resetNavigation(SELL);
    window.scrollTo(0, 0);
  }, [resetNavigation]);
  const sync = useCallback(async (id: string, force = false, reload = false) => {
    const attempt = { key: id };
    setSyncAttempts((attempts) => [...attempts, attempt]);
    try {
      return await syncRegister(id, force, reload);
    } finally {
      setSyncAttempts((attempts) => attempts.filter((current) => current !== attempt));
    }
  }, []);
  const connect = useCallback(
    async (id: string, refresh = true) => {
      active.current = id;
      setKey(id);
      setState(null);
      setSyncError(null);
      setBootError("");
      setUndoNotices([]);
      resetNavigation(SELL);
      setSwitching(null);
      const { userId } = parseKey(id);
      const invite = id !== DEMO ? inviteTarget.current : null;
      const linked = id !== DEMO && (invite || joinTarget.current);
      setLinkProblem(null);
      setResolvingLink(Boolean(linked));
      try {
        if (invite && !navigator.onLine)
          throw Error("Reconnect to accept this team invitation.");
        if (invite) {
          let data: RegisterResponse | undefined;
          try {
            data = await api(userId, { action: "acceptInvite", code: invite });
          } catch (e) {
            if (!(e instanceof RequestFailure) || e.status !== 404) throw e;
            setLinkProblem({ title: "Invitation unavailable", detail: message(e) });
          }
          if (data?.business) {
            const joined = data.business;
            const next = await keyForBusiness(userId, joined.id);
            await locked("write-" + next, () => mergeServer(next, data));
            id = next;
            joinTarget.current ??= { businessId: joined.id, bookingId: null };
            setToast("You joined " + joined.name);
            active.current = id;
            setKey(id);
          }
          inviteTarget.current = null;
          localStorage.removeItem(LEGACY_INVITE);
          clearLinkParams("invite");
        }
        if (id !== DEMO) localStorage.setItem(ACTIVE, id);
        let local = await loadRegister(id, { opening: true });
        if (id === DEMO && !local.business)
          local = await locked("write-" + id, async () => {
            const current = await loadRegister(id);
            return current.business
              ? current
              : mergeServer(id, demoBootstrap(current.deviceId));
          });
        // Wait for current membership before opening a shared destination.
        if (local.business && !linked) show(id, local);
        if (id !== DEMO && navigator.onLine && refresh) {
          try {
            local = await sync(id, true);
          } catch (e) {
            if (!local.business || linked) throw e;
            if (active.current === id) setSyncError(syncFailure(e));
          }
        } else if (id !== DEMO && !local.business)
          throw Error(
            "Connect to the internet to open this account for the first time.",
          );
        const target = id !== DEMO ? joinTarget.current : null;
        if (target) {
          const businessId = "code" in target
            ? (matchCode(local.business ? [local.business] : [], target.code.team, TEAM_CODE) ??
                matchCode(local.businesses, target.code.team, TEAM_CODE))?.id
            : target.businessId;
          const asked = "code" in target ? target.code.shift : target.bookingId;
          if (businessId && local.business?.id !== businessId && local.businesses?.some((b) => b.id === businessId)) {
            const next = await keyForBusiness(userId, businessId);
            local = await syncRegister(next, true);
            id = next;
            active.current = id;
            setKey(id);
            localStorage.setItem(ACTIVE, id);
          }
          if (!businessId || local.business?.id !== businessId) {
            setLinkProblem({
              title: asked ? "You can’t open this shift" : "You can’t open this schedule",
              detail: "Sign in with an account on this team, or ask the business owner for an invitation.",
              switchAccount: true,
            });
          } else {
            const booking = "code" in target
              ? target.code.shift ? matchCode(local.bookings, target.code.shift, SHIFT_CODE) : undefined
              : local.bookings?.find((b) => b.id === target.bookingId);
            if (asked && !booking) {
              setLinkProblem({ title: "Shift unavailable", detail: "Ask your team for a current shift link." });
            } else {
              joinTarget.current = null;
              clearLinkParams("shifts", "shift", "j");
              setEntry(REGISTER_ENTRY);
              setLinkProblem(null);
              resetNavigation({ tab: "schedule", shared: { bookingId: booking?.id ?? null } });
            }
          }
        }
        show(id, local);
      } catch (e) {
        if (active.current === id) setBootError(message(e));
      } finally {
        if (active.current === id) setResolvingLink(false);
      }
    },
    [show, resetNavigation, sync],
  );
  useEffect(() => {
    let alive = true;
    async function start() {
      const params = new URLSearchParams(location.search);
      const authParams = new URLSearchParams(location.hash.slice(1));
      const confirmation = authParams.has("access_token") || params.has("code");
      const invite = readInviteCode(params.get("invite")) ??
        (confirmation ? readInviteCode(localStorage.getItem(LEGACY_INVITE)) : null);
      const shortLink = params.get("j") ?? "";
      const code = readJoinCode(shortLink);
      const businessId = params.get("shifts");
      const bookingId = params.get("shift");
      inviteTarget.current = invite;
      joinTarget.current = code
        ? { code }
        : businessId
          ? { businessId, bookingId }
          : null;
      const kind = code?.shift || (businessId && bookingId) ? "shift"
        : invite ? "invite" : code || businessId ? "business" : "register";
      const returnTo = new URL("/", location.origin);
      if (invite) returnTo.searchParams.set("invite", invite);
      if (code) returnTo.searchParams.set("j", shortLink);
      else if (businessId) {
        returnTo.searchParams.set("shifts", businessId);
        if (bookingId) returnTo.searchParams.set("shift", bookingId);
      }
      const loginEntry: AccountEntry = kind === "register" ? REGISTER_ENTRY : { kind, returnTo: returnTo.href, code: invite ?? (code ? shortLink : undefined) };
      let id: string | null = null;
      if (accountsEnabled) {
        const previous = localStorage.getItem(ACTIVE);
        const previousUser = previous && previous !== DEMO ? parseKey(previous).userId : undefined;
        // Supabase finishes a confirmation URL before returning the session.
        try {
          const { data: { session }, error } = confirmation
            ? await authClient().auth.getSession()
            : await accountSession(previousUser);
          if (!alive) return;
          if (session && !session.user.is_anonymous) {
            const userId = session.user.id;
            if (confirmation) rememberAccount({
              id: userId, email: session.user.email, slot: undefined, loginExpiresAt: loginDeadline(session.access_token),
            });
            id = previous && parseKey(previous).userId === userId ? previous : userId;
          } else if (previousUser && isAuthRetryableFetchError(error))
            id = previous; // Keep the cached register available during a temporary Auth outage.
          else if (authParams.has("error_code") || params.has("error_code"))
            setNotice("This confirmation link is no longer valid. Try signing in or creating an account again.");
          else if (error) {
            setNotice(message(error));
          }
        } catch (error) {
          if (!(error instanceof LoginExpired)) throw error;
          if (alive) setNotice(error.message);
        }
      }
      if (!alive) return;
      if (!id && kind === "register" && sessionStorage.getItem(DEMO_SESSION)) id = DEMO;
      if (id) void connect(id);
      setEntry(loginEntry);
    }
    void start().catch((e) => {
      if (alive) {
        setNotice(message(e));
        setEntry(REGISTER_ENTRY);
      }
    });
    return () => {
      alive = false;
    };
  }, [connect]);
  useEffect(() => {
    if (!key) return;
    const refresh = () => {
      void loadRegister(key)
        .then((s) => show(key, s))
        .catch((e) => setNotice(message(e)));
    };
    return subscribeRegister(key, refresh);
  }, [key, show]);
  const accountName = state?.me?.name;
  const accountBusiness = state?.business?.name;
  useEffect(() => {
    if (key && key !== DEMO && accountBusiness) {
      rememberAccount({ id: parseKey(key).userId, register: key, name: accountName, business: accountBusiness });
    }
  }, [key, accountName, accountBusiness]);
  const tillOpen = useRef(false);
  tillOpen.current = Boolean(state?.shifts.some((shift) => !shift.closedAt));
  const flush = useCallback(
    async (force = false, reload = false) => {
      const id = active.current;
      if (!id || syncBusy.current) return;
      syncBusy.current = true;
      try {
        if (id !== DEMO) checkSavedLogin(parseKey(id).userId);
        if (!navigator.onLine) return;
        const before = await loadRegister(id);
        const result = await sync(id, force, reload);
        if (active.current === id && !result.business && before.pending.some((e) => e.type === "command" && exitsRegister(e.request.command.action))) {
          const user = parseKey(id).userId;
          const next = result.businesses?.[0];
          await connect(next ? await keyForBusiness(user, next.id) : user, false);
          return;
        }
        show(id, await loadRegister(id));
        if (active.current === id) setSyncError(null);
      } catch (e) {
        if (active.current === id) {
          if (e instanceof LoginExpired) {
            openLogin();
            setNotice(e.message);
          } else {
            setSyncError(syncFailure(e));
          }
        }
      } finally {
        syncBusy.current = false;
      }
    },
    [openLogin, show, sync, connect],
  );
  useEffect(() => {
    let lastTouch = Date.now();
    const network = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) setCheckedConnection(false);
      void flush(true);
    };
    const visible = () => {
      if (document.visibilityState !== "visible") return;
      lastTouch = Date.now();
      network();
    };
    setOnline(navigator.onLine);
    window.addEventListener("online", network);
    window.addEventListener("offline", network);
    document.addEventListener("visibilitychange", visible);
    // Every 15 seconds send what this phone did. Every 30, also pull in what the other
    // phones on the shift did, so sales, expenses and a close show up everywhere.
    // A phone left open with no till running asks every 2 minutes, and right away when touched.
    let tick = 0;
    const resting = () => !tillOpen.current && Date.now() - lastTouch > 120000;
    const touched = () => {
      const woke = resting();
      lastTouch = Date.now();
      if (woke) void flush(true);
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void flush(++tick % (resting() ? 8 : 2) === 0);
    }, 15000);
    window.addEventListener("pointerdown", touched, true);
    window.addEventListener("keydown", touched, true);
    return () => {
      window.removeEventListener("online", network);
      window.removeEventListener("offline", network);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("pointerdown", touched, true);
      window.removeEventListener("keydown", touched, true);
      clearInterval(timer);
    };
  }, [flush]);
  const publicPhotoPaths = [...new Set(JSON.stringify([state?.menu, state?.business?.settings, state?.faces])
    .match(/\/api\/images\/[0-9a-f-]{36}/g) ?? [])].sort().join(",");
  useEffect(() => {
    if (!state?.business) return;
    let alive = true;
    void prepareOffline(publicPhotoPaths).then((value) => {
      if (alive) setReady(value === "ready");
    });
    return () => {
      alive = false;
    };
  }, [state?.business?.id, state?.shift?.id, online, publicPhotoPaths]);

  // Warm older shift reports and private receipt photos while the business is available.
  const recentBookings = new Set(state?.shifts.filter((t) => !t.closedAt).concat(
    state.shifts.filter((t) => t.closedAt).sort((a, b) => b.number - a.number).slice(0, 30)).map((t) => t.bookingId));
  const downloads = JSON.stringify({
    history: state?.me?.owner ? state.bookings?.filter((b) => !recentBookings.has(b.id) && (b.sales || b.expenses))
      .map((b) => ({ id: b.id, sales: b.sales, expenses: b.expenses })) : [],
    photos: [...new Set(state?.sales.flatMap((sale) => sale.proofs?.filter((p) => p.startsWith("/api/proofs/")) ?? []))],
  });
  useEffect(() => {
    if (!online || !key || key === DEMO) return;
    let cancelled = false;
    async function warm() {
      const work = JSON.parse(downloads) as { history?: { id: string; sales?: number; expenses?: number }[]; photos: string[] };
      for (const booking of work.history ?? []) {
        for (const kind of ["sales", "expenses"] as const) {
          if (cancelled || !navigator.onLine) return;
          if (booking[kind]) await bookingRecords(booking.id, kind, booking[kind], true).catch(() => {});
        }
      }
      for (const url of work.photos) {
        if (cancelled || !navigator.onLine) return;
        await downloadProof(url).catch(() => {});
      }
    }
    void warm();
    return () => { cancelled = true; };
  }, [key, online, downloads, bookingRecords, downloadProof]);

  const otherBusinessIds = state?.businesses?.filter((b) => b.id !== state.business?.id).map((b) => b.id).join(",") ?? "";
  useEffect(() => {
    if (!key || key === DEMO || !online || !otherBusinessIds) return;
    let cancelled = false;
    const isCurrent = () => !cancelled && active.current === key && navigator.onLine;
    const { userId } = parseKey(key);
    async function downloadMissing() {
      for (const businessId of otherBusinessIds.split(",")) {
        if (!isCurrent()) return;
        // One unavailable business mustn't prevent the others from being ready offline.
        try {
          const destination = await prepareBusiness(userId, businessId, isCurrent);
          if (destination && isCurrent() && (await loadRegister(destination.id)).pending.length)
            await syncRegister(destination.id);
        } catch {
          // Other businesses still download if one is unavailable.
        }
      }
    }
    void downloadMissing();
    return () => { cancelled = true; };
  }, [key, online, otherBusinessIds]);

  // Another phone can close the shift this one is selling on. Say so instead of
  // silently swapping the till for the opening screen.
  const openShift = useRef<{ id: string; business?: string } | null>(null),
    closingHere = useRef(false);
  const live = state?.shift && !state.shift.closedAt ? state.shift : null;
  useEffect(() => {
    const before = openShift.current;
    if (!state) return;
    openShift.current = live ? { id: live.id, business: state.business?.id } : null;
    if (before && before.business === state.business?.id && before.id !== live?.id && !closingHere.current) {
      const stillOpen = state.shifts.some((shift) => shift.id === before.id && !shift.closedAt);
      setNotice(stillOpen
        ? "You're no longer assigned to this shift. Anything sold here still counts toward it."
        : "This shift was closed on another phone. Anything sold here still counts toward it.");
    }
    closingHere.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live?.id, state?.business?.id]);

  // The business's branding themes the whole app: buttons, text, font and corners.
  const brandSettings = state?.business?.settings;
  const theme = JSON.stringify([brandSettings?.brand, brandSettings?.font, brandSettings?.radius, brandSettings?.ink]);
  useEffect(() => {
    applyTheme(brandSettings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme]);

  function offerUndo(key: string, deletedRecord: NonNullable<RegisterResponse["deletedRecord"]>) {
    if (active.current !== key) return;
    const item = deletedRecord.kind === "menuItem";
    const undoNotice: UndoNotice = {
      id: crypto.randomUUID(),
      text: item ? "Removed " + deletedRecord.item.name : "Shift deleted",
      restoredText: item ? "Item restored" : "Shift restored",
      restore: async (pin) => {
        if (active.current !== key) throw Error("This business is no longer open.");
        await owner(deletedRecord.kind === "menuItem"
          ? { action: "restoreMenuItem", item: deletedRecord.item, index: deletedRecord.index, pin }
          : { action: "restoreBooking", booking: deletedRecord.booking, pin });
      },
    };
    setUndoNotices((current) => [...current, undoNotice]);
  }

  async function owner(input: OwnerAction) {
    if (!key) throw Error("Register unavailable.");
    if (input.action === "reopen" && key !== DEMO && (!navigator.onLine || syncError?.unreachable))
      throw Error("Connect and sync this register before reopening a shift.");
    if (input.action === "adjustTill" && input.change.kind === "stock") {
      const change = input.change;
      await locked("write-" + key, async () => show(key, await saveStockCount(key, input.shiftId, input.requestId, change)));
      void flush();
      return;
    }
    if (input.action !== "reopen" && (!navigator.onLine || syncError?.unreachable || JSON.stringify(input).includes('"data:image/') || (state?.pending.some((e) => e.type === "command") && input.action !== "reverse"))) {
      await locked("write-" + key, () => locked("sync-" + key, async () => {
        const { state: next, deletedRecord } = await queueCommand(key, input);
        if (input.action === "close") closingHere.current = true;
        show(key, next);
        if (deletedRecord) offerUndo(key, deletedRecord);
      }));
      if (exitsRegister(input.action)) setNotice(input.action === "deleteBusiness"
        ? "Deletion is saved. This business will be deleted when this phone reconnects."
        : "Your request to leave is saved. It will finish when this phone reconnects.");
      if (input.action === "invite" && key !== DEMO) setNotice("Invitation saved on this phone. It will be available after sync.");
      void flush();
      return;
    }
    if (input.action === "open" || input.action === "reopen") {
      const offline = await prepareOffline();
      if (offline !== "ready") throw Error(offlineProblem(offline));
    }
    const exitsBusiness = input.action === "leaveTeam" || input.action === "deleteBusiness";
    const remainingBusinesses = await locked("write-" + key, async () => {
      await syncRegister(key);
      return locked("sync-" + key, async () => {
        const s = await loadRegister(key);
        if (input.action === "reopen" && s.pending.length)
          throw Error("Sync the saved changes on this phone before reopening a shift.");
        if (exitsBusiness) {
          if (s.business?.id !== input.businessId) throw Error("This business is no longer open.");
          if (s.cart.length)
            throw Error("Finish or clear the current order before continuing.");
        }
        const closingId = input.action === "close" && (!input.shiftId || input.shiftId === s.shift?.id) ? s.shift?.id : undefined;
        if (closingId) closingHere.current = true;
        if (closingId) show(key, await beginClose(key, closingId));
        try {
          const data: RegisterResponse =
            key === DEMO
              ? demoAction(s, input)
              : await api(key, {
                  ...input,
                  deviceId: s.deviceId,
                  till: s.shift?.id ?? null,
                  known: s.revision ?? null,
                  ...(closingId ? { shiftId: closingId } : {}),
                });
          const { inviteDelivery, deletedRecord, joinedExistingTill, ...snapshot } = data;
          show(key, await mergeServer(key, snapshot));
          setSyncError(null);
          if (joinedExistingTill) setNotice("This shift was already open. You joined its till using the saved opening counts.");
          if (deletedRecord) offerUndo(key, deletedRecord);
          if (input.action === "invite") {
            if (key === DEMO) setToast("Invitation saved in demo");
            else if (!input.email.trim()) setToast("Invite link ready");
            else if (inviteDelivery === "sent") {
              setNotice("");
              setToast("Invitation email sent");
            }
            else setNotice(
              inviteDelivery === "unavailable"
                ? "Invitation saved. Email sending is unavailable. Open the pending invite to share its link."
                : "Invitation saved. Email delivery could not be confirmed. Open the pending invite to retry or share its link.",
            );
          }
          if (exitsBusiness) return snapshot.businesses;
        } catch (error) {
          closingHere.current = false;
          // A timeout can follow a successful commit. Keep the till locked until a retry confirms the close.
          if (
            closingId &&
            !s.closingShiftId &&
            (key === DEMO ||
              (error instanceof RequestFailure &&
                error.status >= 400 &&
                error.status < 500))
          ) {
            show(key, await cancelClose(key, closingId));
          }
          throw error;
        }
      });
    });
    if (exitsBusiness && active.current === key) {
      const { userId } = parseKey(key);
      const nextBusiness = remainingBusinesses?.[0];
      const next = nextBusiness ? await keyForBusiness(userId, nextBusiness.id) : userId;
      if (active.current !== key) return;
      rememberAccount({ id: userId, register: next, business: nextBusiness?.name });
      await connect(next);
      setToast(input.action === "leaveTeam" ? "You left the team" : "Business deleted");
    }
    if (input.action === "setup" && active.current === key) {
      resetNavigation({ tab: "recipes" });
      navigation.open({ tab: "recipes", page: "menu" });
    }
  }
  async function cart(next: CartLine[]) {
    if (!state || !key) throw Error("Register unavailable.");
    await locked("write-" + key, async () =>
      show(key, await saveCart(key, next, state.cart)),
    );
  }
  async function sell(tender: Tender, received: number, discountIds?: string[], proofs?: string[], parts?: SplitInput[]) {
    if (!state || !key) throw Error("Register unavailable.");
    setPending(true);
    try {
      const result = await locked("write-" + key, () =>
        checkout(key, tender, received, state.cart, discountIds, proofs, state.shift?.menuVersion ?? "opening", parts),
      );
      show(key, result.state);
      void flush();
      return result.sale;
    } finally {
      setPending(false);
    }
  }
  async function expense(input: ExpenseInput) {
    if (!key) throw Error("Register unavailable.");
    const by = state?.me?.name || undefined;
    await locked("write-" + key, async () =>
      show(key, await logExpense(key, { ...input, by })),
    );
    void flush();
  }
  /** Sell on a booth another phone already opened. Each phone runs one shift at a time. */
  async function join(shiftId: string) {
    if (!key) throw Error("Register unavailable.");
    if (!navigator.onLine || syncError?.unreachable || state?.pending.some((e) => e.type === "command")) {
      await locked("write-" + key, () => locked("sync-" + key, async () =>
        show(key, (await queueCommand(key, { action: "joinTill", shiftId })).state)));
      void flush();
      return;
    }
    const offline = await prepareOffline();
    if (offline !== "ready") throw Error(offlineProblem(offline));
    await locked("write-" + key, async () => {
      await syncRegister(key);
      await locked("sync-" + key, async () => {
        const s = await loadRegister(key);
        if (s.shift && !s.shift.closedAt) throw Error("Close the current shift on this phone first.");
        const data = await api(key, { action: "bootstrap", deviceId: s.deviceId, till: shiftId,
          // Always answer with the till, even if nothing else changed.
          known: s.revision ? { ...s.revision, stale: true } : null });
        show(key, await mergeServer(key, data));
        if (data.shift?.id !== shiftId) {
          const stillOpen = data.shifts.some((shift) => shift.id === shiftId && !shift.closedAt);
          throw Error(stillOpen ? "You need to be on this shift to use its till." : "That shift just closed.");
        }
      });
    });
  }
  async function updateExpense(id: string, input: ExpenseInput) {
    if (!key) throw Error("Register unavailable.");
    await locked("write-" + key, async () => show(key, await editExpense(key, id, input)));
    void flush();
  }
  async function unexpense(id: string) {
    if (!key) throw Error("Register unavailable.");
    await locked("write-" + key, async () => show(key, await removeExpense(key, id)));
    void flush();
  }
  async function available(id: string, out: boolean) {
    if (!key) throw Error("Register unavailable.");
    await locked("write-" + key, async () =>
      show(key, await setAvailability(key, id, out)),
    );
    void flush();
  }
  async function signOut() {
    if (!key || key === DEMO) return;
    await locked("write-" + key, async () => {
      await syncRegister(key);
      const s = await loadRegister(key);
      if (s.pending.length)
        throw Error("Sync this device before signing out.");
      const userId = parseKey(key).userId;
      const { error } = await authForUser(userId).auth.signOut({ scope: "local" });
      if (error && !(isAuthRetryableFetchError(error) && !(await authForUser(userId).auth.getSession()).data.session)) throw error;
      await clearRegister(key);
      forgetAccount(userId);
    });
    localStorage.removeItem(ACTIVE);
    setDeferredOnboarding(null);
    openLogin();
  }
  const demo = key === DEMO;
  const userId = key && !demo ? parseKey(key).userId : null;
  const current = navigation.current.screen;
  const showOnboarding = Boolean(userId && state?.business && state.me?.owner && state.onboardingComplete === false &&
    deferredOnboarding !== userId && !(current.tab === "schedule" && current.shared) &&
    !bootError && current.tab !== "add-business");
  const myPlace = state?.me && [...(state.team ?? []), ...(state.teamRoster ?? [])].find((m) => m.id === state.me!.memberId);
  // Someone who joined a team fills in their staff details. The business's creator doesn't need to.
  const askStaffDetails = Boolean(userId && state?.business && myPlace && !myPlace.primaryOwner &&
    !staffDetailsDone(state.me!.details) && !showOnboarding && !bootError && !(current.tab === "schedule" && current.shared));
  const faces = state ? facesOf(state) : { byId: {}, byName: {} };
  const business = state?.business;
  const queued = state?.pending ?? [];
  const review = queued[0]?.type === "command" && queued[0].failure ? queued[0] : null;
  const syncing = online && syncAttempts.some((attempt) => attempt.key === key);
  const visibleSyncError = online && !syncing && !bootError ? syncError : null;
  const connection = !online ? { text: "Offline", dot: "warn" }
    : visibleSyncError ? { text: "Sync paused", dot: "danger" }
    : !queued.length ? { text: "Online", dot: "success" }
    : syncing ? { text: "Syncing changes", dot: "syncing" }
    : { text: `${queued.length} waiting to sync`, dot: "" };
  const canManageRecipes = !state?.me || state.me.owner;
  const view = current.tab === "recipes" && !canManageRecipes ? "sell" : current.tab;
  const navTabs = canManageRecipes ? tabs : tabs.filter((item) => item.id !== "recipes");
  const activeTabIndex = navTabs.findIndex((item) => item.id === view);
  const go = (tab: Tab) => {
    if (current.tab === tab && isTabHome(current)) return;
    if (view !== tab) buzz.tap();
    const previous = navigation.entries[navigation.index - 1]?.screen;
    if (previous?.tab === tab && isTabHome(previous)) {
      navigation.back(navigation.current.id);
    } else {
      navigation.open({ tab });
    }
  };
  async function upload(file: File, face = false, icon = false) {
    const photo = icon ? await compressPhoto(file, 256, 0.85, "image/webp") : await compressPhoto(file);
    if (!key || key === DEMO || !navigator.onLine || syncError?.unreachable || state?.pending.some((e) => e.type === "command")) return blobToDataUrl(photo);
    return uploadImage(registerKey(parseKey(key).userId, businessId), photo, false, face);
  }
  /** Open another business on this phone. Each keeps its own till and sync queue. */
  async function switchBusiness(businessId: string) {
    if (!key || key === DEMO || state?.business?.id === businessId) return;
    const { userId } = parseKey(key);
    try {
      checkSavedLogin(userId);
    } catch (error) {
      if (error instanceof LoginExpired) openLogin();
      throw error;
    }
    if (navigator.onLine) await flush();
    const isCurrent = () => active.current === key;
    if (!isCurrent()) return;
    const source = await loadRegister(key);
    if (!source.businesses?.some((business) => business.id === businessId))
      throw Error("This business is no longer available to your account.");
    const destination = await prepareBusiness(userId, businessId, isCurrent);
    if (!destination || !isCurrent()) return;
    buzz.tick();
    await connect(destination.id, !destination.downloaded);
  }
  async function addBusiness(input: OwnerAction) {
    if (!key || key === DEMO) throw Error("Sign in to add a business.");
    if (input.action !== "setup") return;
    if (!navigator.onLine) {
      await locked("write-" + key, () => locked("sync-" + key, async () =>
        show(key, (await queueCommand(key, { ...input, action: "createBusiness" })).state)));
      resetNavigation({ tab: "settings" });
      setNotice("Business setup saved. It will appear in Businesses after sync.");
      return;
    }
    const id = crypto.randomUUID();
    const next = registerKey(parseKey(key).userId, id);
    await locked("write-" + next, async () => {
      const data = await api(next, { ...input, id });
      await mergeServer(next, data);
    });
    await connect(next);
    resetNavigation({ tab: "recipes" });
    navigation.open({ tab: "recipes", page: "menu" });
    setToast("Added " + input.name);
  }
  async function useSavedAccount(entry: SavedAccount) {
    try {
      const { data: { session }, error } = await accountSession(entry.id);
      if (session?.user.id === entry.id || isAuthRetryableFetchError(error)) {
        await openAccount(entry.id);
        return;
      }
    } catch (error) {
      if (!(error instanceof LoginExpired)) throw error;
    }
    if (!navigator.onLine) throw Error("Connect to sign in to this account again.");
    setSigningInto(entry);
  }

  async function openAccount(id: string) {
    if (navigator.onLine) await flush();
    const destination = savedAccounts().find((entry) => entry.id === id)?.register;
    setPickingAccount(false);
    setSigningInto(null);
    setNotice("");
    sessionStorage.removeItem(DEMO_SESSION);
    await connect(destination && parseKey(destination).userId === id ? destination : id);
  }

  const accountSheets = (
    <>
      {pickingAccount && (
        <AccountSwitcher
          accounts={savedAccounts()}
          current={key ? parseKey(key).userId : undefined}
          online={online}
          onSelect={useSavedAccount}
          onAdd={() => setSigningInto("new")}
          onClose={() => setPickingAccount(false)}
        />
      )}
      {signingInto && (
        <Account
          signInOnly={signingInto !== "new"}
          initialEmail={signingInto === "new" ? undefined : signingInto.email}
          onDismiss={() => setSigningInto(null)}
          onSignedIn={openAccount}
        />
      )}
    </>
  );
  const loadProof = useCallback(
    async (url: string) => !key || key === DEMO || url.startsWith("data:") ? url : URL.createObjectURL(await downloadProof(url)),
    [key, downloadProof],
  );
  async function reverse(saleId: string, reason: string, pin: string) {
    if (!key) throw Error("Register unavailable.");
    if (navigator.onLine && !state?.pending.length) {
      try {
        return await owner({ action: "reverse", saleId, reason, pin });
      } catch (error) {
        // Wi-Fi can remain connected after internet access drops. Keep this approval on the till.
        if (!state?.offlineReversalKey || !(error instanceof Error) || !error.cause || error instanceof RequestFailure) throw error;
      }
    }
    await locked("write-" + key, async () => show(key, await queueReversal(key, saleId, reason, pin)));
    void flush();
  }

  async function refreshSales() {
    // A background sync may already be running; wait for it, then pull everything in fresh.
    while (syncBusy.current) await new Promise((done) => setTimeout(done, 150));
    await flush(true, true);
  }

  function refreshConnection() {
    const connected = navigator.onLine;
    setOnline(connected);
    setCheckedConnection(!connected);
    if (!connected) return;
    if (!key) window.location.reload();
    else if (bootError) void connect(key);
    else void flush(true);
  }

  const offlineBanner = !online && <OfflineBanner checked={checkedConnection} onRefresh={refreshConnection} />;

  if (!entry || resolvingLink)
    return (
      <>
        {offlineBanner && <div className="page-notices">{offlineBanner}</div>}
        <main>
          <LoadingScreen message={resolvingLink ? "Opening your link…" : "Getting things ready…"} />
        </main>
      </>
    );
  if (!key)
    return (
      <>
        {offlineBanner && <div className="page-notices">{offlineBanner}</div>}
        <Account
          entry={entry}
          notice={notice}
          onChooseAccount={entry.kind === "register" && savedAccounts().length ? () => setPickingAccount(true) : undefined}
          onSignedIn={openAccount}
          onDemo={() => {
            demoEntry.current = captureScreen();
            sessionStorage.setItem(DEMO_SESSION, "1");
            setNotice("");
            void connect(DEMO);
          }}
        />
        {accountSheets}
      </>
    );
  if (linkProblem && !bootError)
    return (
      <AccountLinkError
        title={linkProblem.title}
        detail={linkProblem.detail}
        onSwitch={linkProblem.switchAccount ? signOut : undefined}
        onContinue={() => {
          joinTarget.current = null;
          clearLinkParams("shifts", "shift", "j");
          setEntry(REGISTER_ENTRY);
          setLinkProblem(null);
        }}
      />
    );

  let content: React.ReactNode;
  if (bootError)
    content = (
      <main>
        <div className="page">
          <h1 className="headline" style={{ paddingTop: 24 }}>
            Can't open the register. <span className="g">{bootError}</span>
          </h1>
          <button className="btn" onClick={() => key && void connect(key)}>
            Retry
          </button>
          <button className="link" onClick={demo ? openLogin : () => setAccount(true)}>
            {demo ? "Back to sign in" : "Sign in"}
          </button>
        </div>
      </main>
    );
  else if (!state) content = <main><LoadingScreen message="Getting your register ready…" /></main>;
  else if (!business)
    content = <main><Setup onboarding={state.onboardingComplete === false} onSave={owner} onSignOut={() => setConfirmSignOut(true)} /></main>;
  else {
    const otherTillOpen = state.bookings?.some((booking) => isOnShift(booking, state.me?.memberId) &&
      state.shifts.some((shift) => shift.bookingId === booking.id && !shift.closedAt)) ?? false;
    const onMenu: EditorProps["onMenu"] = (menu, pin, stock) => owner({ action: "menu", menu, pin, stock });
    const onMenuCategory = (change: MenuCategoryChange, pin: string) => owner({ ...change, pin });
    const editor: EditorProps = {
      state, online, onSaved: setToast, onMenu,
      onSave: (input, pin) => owner({ action: "settings", ...input, pin }),
    };
    content = navigation.entries.map((entry, index) => {
      const screen = entry.screen.tab === "recipes" && !canManageRecipes ? SELL : entry.screen;
      const previous = navigation.entries[index - 1]?.screen;
      const backLabel = "Back to " + (screenName(previous) ?? "register");
      const back = () => navigation.back(entry.id);
      const open = (next: Screen) => navigation.open(next, { from: entry.id });
      const onSales = (focus: SalesFocus) => open({ tab: "sales", focus });
      let page: React.ReactNode;
      switch (screen.tab) {
        case "add-business":
          page = <Setup adding onSave={addBusiness} onSignOut={back} />;
          break;
        case "schedule":
          page = screen.leaderboard ? (
            <LeaderboardPage
              state={state} demo={demo} onBack={back} onProfile={(memberId) => open({ tab: "profile", memberId })}
              onSales={onSales} onLoadBookingRecords={demo ? undefined : bookingRecords}
            />
          ) : (
            <ScheduleScreen
              state={state} online={online} demo={demo} sharedSchedule={screen.shared ?? null}
              onAction={owner} onSaved={setToast} onSales={onSales}
              onLoadBookingRecords={demo ? undefined : bookingRecords}
              onEditExpense={updateExpense}
              onUnexpense={unexpense}
              onStart={(openingId) => open({ tab: "shift", openingId })}
              onJoin={demo ? undefined : async (shiftId) => {
                await join(shiftId);
                open(SELL);
              }}
              onLeaderboard={() => open({ tab: "schedule", leaderboard: true })}
              editor={canManageRecipes ? editor : undefined}
            />
          );
          break;
        case "settings":
          page = (
            <SettingsScreen
              {...editor}
              demo={demo}
              connection={connection} offlineReady={ready} page={screen.page ?? null}
              onPage={(page) => open({ tab: "settings", page })}
              onBack={back} backLabel={backLabel}
              onAction={owner} onSignIn={openLogin} onSignOut={() => setConfirmSignOut(true)}
              onBusinesses={() => setSwitching(entry.id)}
              onAccounts={!demo && accountsEnabled ? () => setPickingAccount(true) : undefined}
              onProfile={(memberId) => open({ tab: "profile", memberId })}
            />
          );
          break;
        case "profile":
          page = (
            <ProfilePage
              state={state} demo={demo} memberId={screen.memberId}
              onBack={back} backLabel={backLabel}
              onAction={owner} onSaved={setToast}
              onShifts={() => go("schedule")}
            />
          );
          break;
        case "recipes":
          page = (
            <RecipesScreen
              {...editor}
              page={screen.page ?? null} onPage={(page) => open({ tab: "recipes", page })}
              onBack={back} backLabel={backLabel}
              onMenuCategory={onMenuCategory}
              onRemoveMenuItem={(productId, pin) => owner({ action: "removeMenuItem", productId, pin })}
              onMergeStock={(shiftIds, pin) => owner({ action: "mergeStock", shiftIds, pin })}
            />
          );
          break;
        case "sales":
          page = (
            <SalesScreen state={state} online={online} onReverse={reverse} onRefresh={refreshSales} onSell={() => go("sell")}
              focus={screen.focus ?? null} onBack={screen.focus && previous ? back : undefined} backLabel={backLabel} />
          );
          break;
        case "shift":
          page = (
            <ShiftScreen
              state={state} online={online} demo={demo} openingId={screen.openingId}
              onStart={(openingId) => open({ tab: "shift", openingId })}
              onBack={back}
              onOpen={async (opening: Opening) => {
                await owner({ action: "open", ...opening });
                navigation.open(SELL, { from: entry.id, replace: true });
              }}
              onJoin={demo ? undefined : join}
              onSchedule={() => go("schedule")}
              onSales={onSales}
              onLoadBookingRecords={demo ? undefined : bookingRecords}
              onClose={(closing, pin) => owner({ action: "close", ...closing, pin })}
              onExpense={expense}
              onEditExpense={updateExpense}
              onUnexpense={unexpense}
              onAction={owner}
              onSaved={setToast}
              onSell={previous?.tab === "sell" ? back : () => go("sell")}
              sellLabel={previous?.tab === "sell" ? "Back to selling" : "Go to Sell"}
              onGoMenu={canManageRecipes ? () => open({ tab: "recipes", page: "menu" }) : undefined}
              editor={canManageRecipes ? editor : undefined}
            />
          );
          break;
        case "sell":
          page = (
            <div className="page sell-page">
              {state.shift && !state.shift.closedAt ? (
                <SellScreen
                  state={state} status={connection.text} online={online} pending={pending} onCart={cart}
                  onCharge={() => { void flush(true); }}
                  onCheckout={sell} onAvailability={available} onReverse={reverse}
                  onMenu={onMenu} onMenuCategory={onMenuCategory} onSaved={setToast} onTill={() => go("shift")}
                />
              ) : (
                <ClosedSellScreen otherTillOpen={otherTillOpen} onTill={() => go("shift")} />
              )}
            </div>
          );
          break;
      }
      return <HistoryScreen key={entry.id} entry={entry} active={index === navigation.index}>{page}</HistoryScreen>;
    });
  }

  return (
    <CelebrateProvider>
    <PhotoProvider value={upload}>
      <FacesProvider value={faces}>
    <ProfileLinkProvider value={state?.me ? (memberId) => navigation.open({ tab: "profile", memberId }, { from: navigation.current.id }) : undefined}>
    <ProofProvider value={loadProof}>
    <PinProvider key={key} hint={demo ? "The demo PIN is 1234." : undefined}>
      {business && !showOnboarding && (
        <header className="account-bar" data-sell={view === "sell" || undefined}>
          <button type="button" className="grow sell-brand" onClick={() => setSwitching(navigation.current.id)} aria-label={"Switch business, now " + business.name}>
            <BusinessMark name={business.name} logo={business.settings.logo} brand={business.settings.brand} ink={business.settings.ink} size={36} />
            <span className="strong ellipsis">{business.name}</span>
            <ChevronDown size={16} className="chev-down" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="account-button"
            aria-label="Account and settings"
            aria-current={view === "settings" ? "page" : undefined}
            aria-description={!online || visibleSyncError ? connection.text : undefined}
            onClick={() => go("settings")}
          >
            <span className={"avatar" + (state?.me?.photo ? " has-photo" : "")} aria-hidden="true">
              {state?.me?.photo ? <img src={state.me.photo} alt="" /> : state?.me?.name ? initialsOf(state.me.name) : <UserRound size={20} strokeWidth={1.8} />}
            </span>
            {(!online || visibleSyncError) && (
              <span className={online ? "account-dot" : "account-dot account-dot-offline"} aria-hidden="true" />
            )}
          </button>
        </header>
      )}
      {(offlineBanner || queued.length > 0 || Boolean(state?.syncIssues?.length) || notice || visibleSyncError) && (
        <div className="page-notices">
          {offlineBanner}
          {queued.length > 0 && (
            <SyncBanner events={queued} online={online} syncing={syncing} failed={Boolean(visibleSyncError)}
              action={!review && visibleSyncError && (
                <button type="button" className="register-banner-button"
                  onClick={visibleSyncError.needsSignIn ? () => setAccount(true) : () => void flush(true)}>
                  {visibleSyncError.needsSignIn ? "Sign in" : "Retry sync"}
                </button>
              )}
            />
          )}
          {visibleSyncError && queued.length > 0 && !review && <Notice tone="danger">{visibleSyncError.text}</Notice>}
          {review && <ReviewCommand event={review} online={online} onCompare={async () => {
            const data = await api(registerKey(parseKey(key).userId, review.request.businessId), { action: "bootstrap", deviceId: review.request.deviceId, till: review.request.till });
            if (!data.me?.owner || data.business?.id !== review.request.businessId) throw Error("Only the business owner can resolve this change.");
            const command = review.request.command;
            const latest = commandBase(String(command.action), data.business, data.menu, data.organizers ?? [],
              commandBookingIds(command).map((id) => data.bookings?.find((b) => b.id === id)));
            if (latest === undefined) throw Error("Reopen the affected record to review the latest version.");
            return { before: await digest(latest), latest, saved: command };
          }} onRetry={async (pin, before) => {
            await locked("sync-" + key, () => retryCommand(key, review.id, pin, before));
            await flush(true);
          }} onDiscard={async () => {
            await locked("sync-" + key, async () => {
              const current = await loadRegister(key);
              if (current.pending[0]?.id !== review.id) return;
              const opening = review.request.command.action === "open";
              const desiredTill = opening ? String(review.request.command.bookingId) : review.request.till;
              const data = await api(registerKey(parseKey(key).userId, review.request.businessId), { action: "bootstrap", deviceId: current.deviceId, till: desiredTill });
              if (opening && data.shift?.id !== desiredTill && current.pending.slice(1).some((e) => e.shiftId === desiredTill))
                throw Error("This till has saved activity. Restore its shift assignment or opening details, then retry this change.");
              if (current.pending.some((e) => e.type === "sale" && e.menuVersion === review.id))
                throw Error("Saved sales use this menu version. Retry or compare the menu change before syncing those sales.");
              show(key, await mergeServer(key, data, [review.id]));
            });
            await flush(true);
          }} />}
          {state?.syncIssues?.map((issue) => <Notice key={issue.id} tone="danger" onDismiss={() => {
            void dismissSyncIssue(key, issue.id).then((next) => show(key, next)).catch((error) => setNotice(message(error)));
          }}>{issue.message}</Notice>)}
          {notice && <Notice onDismiss={() => setNotice("")}>{notice}</Notice>}
          {visibleSyncError && queued.length === 0 && (
            <Notice
              tone="danger"
              action={
                <>
                  {visibleSyncError.needsSignIn && (
                    <button type="button" className="btn secondary" onClick={() => setAccount(true)}>
                      Sign in
                    </button>
                  )}
                  <button type="button" className={`btn ${visibleSyncError.needsSignIn ? "ghost" : "secondary"}`} onClick={() => void flush(true)}>
                    Retry
                  </button>
                </>
              }
            >
              {visibleSyncError.text}
            </Notice>
          )}
        </div>
      )}
      {showOnboarding && state && userId ? (
        <Onboarding
          key={key + ":" + state.business?.id}
          userId={userId}
          live={state}
          online={online}
          onAction={owner}
          onSaved={setToast}
          onLater={() => { setDeferredOnboarding(userId); go("sell"); }}
          onFinish={async () => {
            await owner({ action: "completeOnboarding" });
            go("sell");
          }}
        />
      ) : content}
      {business && !showOnboarding && (
        <nav
          className="tabbar"
          aria-label="Main"
          style={{
            "--tab-count": navTabs.length,
            "--tab-offset": `${Math.max(0, activeTabIndex) * 100}%`,
          } as CSSProperties}
        >
          {activeTabIndex >= 0 && <span className="tab-selection" aria-hidden="true" />}
          {navTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-current={view === t.id ? "page" : undefined}
              onClick={() => go(t.id)}
            >
              <t.icon size={20} strokeWidth={view === t.id ? 2.1 : 1.7} aria-hidden="true" />
              <span>{t.name}</span>
            </button>
          ))}
        </nav>
      )}
      <div className="sr-only" role="status" aria-atomic="true">
        {toast || undoNotices.at(-1)?.text}
      </div>
      {(toast || undoNotices.length > 0) && (
        <div className="toast-viewport" ref={toastLayer}>
          {toast && <Toast text={toast} stamp={toastStamp} onDone={() => setToast("")} />}
          {undoNotices.map((entry) => (
            <Toast
              key={entry.id}
              text={entry.text}
              undo={entry.restore}
              onDone={(restored) => {
                setUndoNotices((current) => current.filter((notice) => notice.id !== entry.id));
                if (restored) setToast(entry.restoredText);
              }}
            />
          ))}
        </div>
      )}
      {confirmSignOut && (
        <ConfirmSheet
          title="Sign out?"
          detail="You’ll need to sign in again to access this business on this device."
          confirmLabel="Sign out"
          onConfirm={signOut}
          onClose={() => setConfirmSignOut(false)}
        />
      )}
      {switching && state?.business && (
        <Activity mode={switching === navigation.current.id ? "visible" : "hidden"}>
          <BusinessSwitcher
            state={state}
            demo={demo}
            onClose={() => setSwitching(null)}
            onAdd={() => navigation.open({ tab: "add-business" }, { from: navigation.current.id })}
            onSwitch={(id) => {
              void switchBusiness(id).catch((e) => {
                setToast(message(e));
                setToastStamp((n) => n + 1);
              });
            }}
          />
        </Activity>
      )}
      {accountSheets}
      {askStaffDetails && userId && state?.me && business && (
        <StaffDetailsPrompt
          key={userId + ":" + business.id}
          userId={userId}
          businessId={business.id}
          timeZone={business.timeZone}
          name={state.me.name}
          details={state.me.details}
          onSave={(input) => owner({ action: "profile", ...input })}
          onSaved={setToast}
        />
      )}
      {account && !demo && (
        <Account
          onDismiss={() => setAccount(false)}
          signInOnly
          onSignedIn={async (id) => {
            setAccount(false);
            if (id === userId) await connect(key);
            else await openAccount(id);
          }}
        />
      )}
    </PinProvider>
    </ProofProvider>
    </ProfileLinkProvider>
      </FacesProvider>
    </PhotoProvider>
    </CelebrateProvider>
  );
}
