import type { Expense, ExpenseDeduction } from "./types";

/** "Other" has no payment method or teammate behind it; till and team expenses need theirs (older rows may have none). */
export function sourceMatches(source: Expense["source"], deduction?: ExpenseDeduction | null) {
  if (source === "other") return !deduction;
  return !deduction || (deduction.kind === "member") === (source === "pocket");
}
