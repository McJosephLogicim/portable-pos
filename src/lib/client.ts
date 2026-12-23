import { createClient, isAuthRetryableFetchError, type SupabaseClient } from "@supabase/supabase-js";
import { LoginExpired, loginDeadline } from "./login-session";
import type { BookingRecordKind, BookingRecords, RegisterResponse, Revision, Sale } from "./types";

export class RequestFailure extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const clients = new Map<string, SupabaseClient>();
const SAVED_ACCOUNTS = "portable-pos-saved-accounts";
export const accountsEnabled = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL &&
    (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
);
export function authClient(slot = "") {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key)
    throw Error(
      "Live accounts require a configured Supabase connection. The demo register is available on this device.",
    );
  let client = clients.get(slot);
  if (!client) {
    client = createClient(url, key, slot ? {
      auth: {
        storageKey: "portable-pos-auth-" + slot,
        detectSessionInUrl: false,
        autoRefreshToken: false,
      },
    } : undefined);
    clients.set(slot, client);
  }
  return client;
}
export interface SavedAccount {
  id: string;
  email?: string;
  slot?: string;
  register?: string;
  name?: string;
  business?: string;
  loginExpiresAt?: number;
}

export function savedAccounts(): SavedAccount[] {
  try {
    const stored = JSON.parse(localStorage.getItem(SAVED_ACCOUNTS) ?? "[]");
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

export function rememberAccount(account: SavedAccount) {
  const accounts = savedAccounts();
  const before = accounts.find((entry) => entry.id === account.id);
  const next = { ...before, ...account };
  localStorage.setItem(SAVED_ACCOUNTS, JSON.stringify([
    next,
    ...accounts.filter((entry) => entry.id !== account.id),
  ]));
}

export function forgetAccount(id: string) {
  localStorage.setItem(SAVED_ACCOUNTS, JSON.stringify(savedAccounts().filter((entry) => entry.id !== id)));
}

export function authForUser(id?: string) {
  return authClient(savedAccounts().find((account) => account.id === id)?.slot);
}

/** Check the saved deadline even when there is no connection to refresh the token. */
export function checkSavedLogin(userId?: string) {
  const account = savedAccounts().find((entry) => entry.id === userId);
  if (account?.loginExpiresAt !== undefined && account.loginExpiresAt <= Date.now())
    throw new LoginExpired();
  return account;
}

export async function accountSession(userId?: string) {
  const account = checkSavedLogin(userId);
  const result = await authClient(account?.slot).auth.getSession();
  const session = result.data.session;
  if (session && !session.user.is_anonymous) {
    const loginExpiresAt = loginDeadline(session.access_token);
    if ((!userId || session.user.id === userId) &&
      (account?.loginExpiresAt !== loginExpiresAt || account.email !== session.user.email))
      rememberAccount({ id: session.user.id, email: session.user.email, loginExpiresAt });
  }
  return result;
}

/**
 * A register on this device is keyed by the account, plus the business when the
 * person switched away from their first one.
 */
export function registerKey(userId: string, businessId?: string) {
  return businessId ? `${userId}@${businessId}` : userId;
}
export function parseKey(key: string) {
  const [userId, businessId] = key.split("@");
  return { userId, businessId: businessId || undefined };
}
async function post(
  path: string,
  init: RequestInit,
  timeout: number,
  connectionError: string,
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(path, {
      ...init,
      method: "POST",
      signal: controller.signal,
    });
    const text = await response.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    // A failed reply that isn't ours (a paused or broken host) is an outage, not a refusal.
    if (!response.ok && !data)
      throw new Error("The POS server isn't responding right now. Try again in a few minutes.", {
        cause: response.status,
      });
    return { response, data };
  } catch (error) {
    if (!controller.signal.aborted && error instanceof Error && typeof error.cause === "number") throw error;
    throw new Error(
      controller.signal.aborted
        ? "The server took too long to respond. Try again."
        : connectionError,
      { cause: error },
    );
  } finally {
    clearTimeout(timer);
  }
}

async function sessionFor(key: string, what: string) {
  const { userId, businessId } = parseKey(key);
  const {
    data: { session },
    error,
  } = await accountSession(userId);
  if (isAuthRetryableFetchError(error))
    throw new Error("Couldn't reach your account. Check the connection and try again.", { cause: error });
  if (error || !session || session.user.id !== userId)
    throw new RequestFailure(401, `Sign back into this account to ${what}.`);
  return {
    session,
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      ...(businessId ? { "X-Business-Id": businessId } : {}),
    } as Record<string, string>,
  };
}

export function api(key: string, body: Record<string, unknown>): Promise<RegisterResponse> {
  return registerRequest(key, body);
}

/** Check in with what this phone holds. Null when there is nothing newer. */
export async function checkRegister(key: string, body: { deviceId: string; till: string | null; known: Revision | null }): Promise<RegisterResponse | null> {
  const data = await registerRequest<RegisterResponse & { unchanged?: true }>(key, { action: "bootstrap", ...body });
  return data.unchanged ? null : data;
}

export function loadBookingRecords(key: string, bookingId: string, kind: BookingRecordKind): Promise<BookingRecords> {
  return registerRequest(key, { action: "bookingRecords", bookingId, kind });
}

async function registerRequest<T extends { sales: Sale[] }>(
  key: string,
  body: Record<string, unknown>,
): Promise<T> {
  const { headers: auth } = await sessionFor(key, "sync this register");
  async function send<T>(command: Record<string, unknown>): Promise<T> {
    const { response, data } = await post(
      "/api/pos",
      {
        headers: { "Content-Type": "application/json", ...auth },
        body: JSON.stringify(command),
        cache: "no-store",
      },
      20_000,
      ["bootstrap", "historyPage", "bookingRecords"].includes(String(command.action))
        ? "Couldn't load the register. Check your connection and try again."
        : "Couldn't confirm the save. Check your connection and try again.",
    );
    if (!response.ok || !data)
      throw new RequestFailure(
        response.status,
        data?.error || "The register couldn't get a response. Try again.",
      );
    return data;
  }
  const data = await send<T & { nextSales?: string }>(body);
  let cursor = data.nextSales;
  while (cursor) {
    const page = await send<{ sales: Sale[]; nextSales?: string }>({
      action: "historyPage",
      cursor,
    });
    data.sales.push(...page.sales);
    cursor = page.nextSales;
  }
  return data;
}

/** Upload a photo and return the address it is served from. Proofs stay private. */
export async function uploadImage(key: string, photo: Blob, proof = false, face = false, id?: string, document = false): Promise<string> {
  const { headers } = await sessionFor(key, "add photos");
  const { response, data } = await post(
    "/api/images?" + new URLSearchParams({ ...(proof && { proof: "1" }), ...(face && { face: "1" }), ...(id && { id }), ...(document && { document: "1" }) }),
    { headers: { "Content-Type": photo.type, ...headers }, body: photo },
    30_000,
    "Couldn't upload the photo. Check your connection and try again.",
  );
  if (!response.ok || !data?.url)
    throw new RequestFailure(response.status, data?.error || "The photo didn't upload. Try again.");
  return data.url as string;
}

/** Download a private receipt photo using the signed-in account. */
export async function proofBlob(key: string, url: string): Promise<Blob> {
  if (!/^\/api\/proofs\/[0-9a-f-]{36}$/.test(url)) throw Error("Invalid receipt photo.");
  const { headers } = await sessionFor(key, "see this photo");
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw Error("The photo isn't available.");
  return response.blob();
}
