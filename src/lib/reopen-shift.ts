import { dayOf } from "./team";
import type { Booking, Business, Shift } from "./types";

export function reopenShiftProblem(
  shift: Shift,
  business: Pick<Business, "timeZone" | "currency">,
  booking?: Pick<Booking, "startsAt">,
  now = Date.now(),
) {
  if (!shift.closedAt) return "This shift is already open.";
  if (dayOf(booking?.startsAt ?? shift.openedAt, business.timeZone) !== dayOf(now, business.timeZone))
    return "A shift can only be reopened on its scheduled day in the business timezone.";
  if (shift.mergedAt) return "This shift's remaining stock was already merged. Start a new shift.";
  if (shift.settings.currency !== business.currency)
    return "Restore the business currency before reopening this shift.";
  return null;
}

/** Resume the same register, keeping its closing stock count as the latest count. */
export function reopenShift(shift: Shift, at = new Date().toISOString()): Shift {
  const {
    countedCash: _cash, difference: _difference, closingCount: _count, closingPhotos: _photos, closingNeeds: _needs,
    closingStock, usedStock: _used, leftStock: _left, ...rest
  } = shift;
  return {
    ...rest,
    closedAt: null,
    stockSets: [
      ...(shift.stockSets ?? []),
      ...Object.entries(closingStock ?? {}).map(([stockId, amount]) => ({ stockId, amount, at })),
    ],
  };
}
