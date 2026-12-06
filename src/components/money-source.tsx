import { useState } from "react";
import type { Expense, ExpenseDeduction, PaymentMethod, TeamRosterMember } from "@/lib/types";
import { SuggestInput, type Suggestion } from "./combobox";
import { PaymentMethodIcon } from "./payment-method-icon";
import { Avatar } from "./team";
import { buzz } from "./ui";

export type MoneySources = { payments: PaymentMethod[]; teammates: TeamRosterMember[] };
export type MoneySelection = { source: Expense["source"]; paymentId: string; memberId: string };
type SavedSource = Pick<Expense, "source" | "deduction" | "by">;

export function initialMoneySource(sources: MoneySources, saved?: SavedSource): MoneySelection {
  return {
    source: saved?.source ?? "till",
    paymentId: saved?.source === "till" ? saved.deduction?.id ?? "" : sources.payments.find((m) => m.on && m.kind === "cash")?.id ?? "",
    memberId: saved?.source === "pocket" ? saved.deduction?.id ?? "" : "",
  };
}

export function selectedMoneySource(selection: MoneySelection, sources: MoneySources, saved?: SavedSource): ExpenseDeduction | null {
  const { source, paymentId, memberId } = selection;
  if (source === "other") return null;
  const id = source === "till" ? paymentId : memberId;
  if (saved?.source === source && saved.deduction?.id === id) return saved.deduction;
  if (source === "till") {
    const payment = sources.payments.find((method) => method.id === id);
    return payment ? { id: payment.id, name: payment.name, kind: payment.kind } : null;
  }
  const person = sources.teammates.find((member) => member.id === id);
  return person ? { id: person.id, name: person.name, kind: "member" } : null;
}

/** The same source controls for expenses and cash added to the float. */
export function MoneySourcePicker({ sources, selection, onChange, saved, disabled, label = "Source", allowOther }: {
  sources: MoneySources;
  selection: MoneySelection;
  onChange: (selection: MoneySelection) => void;
  saved?: SavedSource;
  disabled?: boolean;
  label?: string;
  /** Expenses can come from somewhere that isn't tracked. Cash added to the float can't. */
  allowOther?: boolean;
}) {
  const [query, setQuery] = useState<string | null>(null);
  const { source, paymentId, memberId } = selection;
  const legacy = saved && !saved.deduction ? saved.source : undefined;
  const payments = sources.payments.filter((m) => m.on || m.id === paymentId || (saved?.source === "till" && m.id === saved.deduction?.id));
  const paymentOptions: Suggestion[] = payments.map((m) => ({ key: m.id, name: m.name, icon: <PaymentMethodIcon method={m} /> }));
  const memberOptions: Suggestion[] = sources.teammates.map((person) => ({
    key: person.id, name: person.name,
    detail: person.primaryOwner ? "Owner" : person.owner ? "Co-owner" : "Member",
    icon: <Avatar id={person.id} name={person.name} small link={false} />,
  }));
  const options = source === "pocket" ? memberOptions : paymentOptions;
  if (saved?.deduction && saved.source === source && !options.some((o) => o.key === saved.deduction!.id))
    options.push({ key: saved.deduction.id, name: saved.deduction.name });
  if (legacy === "till") paymentOptions.unshift({ key: "", name: "Cash", detail: "Originally from the drawer" });
  if (legacy === "pocket") memberOptions.unshift({ key: "", name: saved?.by || "Staff", detail: "Originally recorded payer" });
  const field = source === "pocket" ? "Teammate" : "Payment method";
  const selected = options.find((o) => o.key === (source === "pocket" ? memberId : paymentId));
  return (
    <div className="stack gap-8">
      <span className="label">{label}</span>
      <div className="segmented" role="group" aria-label={label}>
        {(allowOther ? ["till", "pocket", "other"] as const : ["till", "pocket"] as const).map((next) => (
          <button key={next} type="button" disabled={disabled} aria-pressed={source === next}
            onClick={() => { onChange({ ...selection, source: next }); setQuery(null); }}>
            {next === "till" ? "From till" : next === "pocket" ? "From team" : "Other"}
          </button>
        ))}
      </div>
      {source !== "other" && <div className="field">
        <span>{field}</span>
        <SuggestInput key={source} label={field} inFlow newText={false}
          placeholder={options.length ? `Select ${field.toLowerCase()}` : source === "till" ? "No payment methods available" : "No teammates available"}
          value={query ?? selected?.name ?? ""} suggestions={options} disabled={disabled || !options.length}
          onChange={setQuery} onDismiss={() => setQuery(null)}
          onPick={(option) => {
            buzz.tap();
            onChange({ ...selection, [source === "pocket" ? "memberId" : "paymentId"]: option.key });
            setQuery(null);
          }} />
      </div>}
    </div>
  );
}
