import { randomUUID } from "node:crypto";
import type { Bootstrap } from "../src/lib/types";

/** A closing fixture paid outside the drawer, so cash expectations stay unchanged. */
export async function logRent(cmd: (input: object) => Promise<unknown>, shiftId: string, deviceId?: string) {
  const id = randomUUID();
  await cmd({ action: "sync", till: shiftId, ...(deviceId ? { deviceId } : {}), events: [{
    type: "expense", id, shiftId,
    expense: { id, shiftId, createdAt: new Date().toISOString(), label: "Rent", amount: 1, source: "pocket" },
  }] });
}

/** Schedule a shift running right now, so a till can open for it. */
export async function shiftNow(cmd: (input: object) => Promise<unknown>, pin: string, assignSelf = true,
  booth: { organizer: { id: string; name: string } | null; event: { id: string; name: string } | null } = { organizer: null, event: null },
  rent = 0) {
  const id = randomUUID();
  const me = assignSelf ? (await cmd({ action: "bootstrap" }) as Bootstrap).me : null;
  await cmd({
    action: "booking",
    pin,
    booking: {
      id,
      startsAt: new Date(Date.now() - 3600000).toISOString(),
      endsAt: new Date(Date.now() + 6 * 3600000).toISOString(),
      place: { name: "Legazpi Park" },
      ...booth,
      seats: 2,
      staff: me ? [{ memberId: me.memberId, name: me.name, role: "cashier" }] : [],
      rent,
      quota: 0,
      incentive: 0,
    },
  });
  return id;
}
