import type { Locator, Page } from "@playwright/test";

/** Log the rent prerequisite without changing the cash count under test. */
export async function logRentInSheet(page: Page, sheet: Locator) {
  await sheet.getByRole("region", { name: "Expenses" }).getByRole("button", { name: "Add", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Log an expense", exact: true });
  await form.getByRole("combobox", { name: "What for", exact: true }).fill("Rent");
  await form.getByRole("textbox", { name: "Amount", exact: true }).fill("1");
  await form.getByRole("button", { name: "From team", exact: true }).click();
  await form.getByRole("combobox", { name: "Teammate", exact: true }).click();
  await form.getByRole("listbox", { name: "Teammate", exact: true }).getByRole("option").first().click();
  await form.getByRole("button", { name: /^Log / }).click();
}
