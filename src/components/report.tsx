"use client";

import { Fragment, useCallback, useMemo, useState } from "react";
import { plainReportText, reportLines, shiftReport } from "@/lib/report";
import { reportExport } from "@/lib/report-export";
import type { Business, RegisterState, Shift } from "@/lib/types";
import { shiftCurrency } from "./receipt";
import { ReportSaveSheet } from "./report-save";
import { facesOf, formatMoney, useProof } from "./ui";
import styles from "./operations.module.css";

/** The end-of-shift report: a picture to send to the group chat, or the same as text. */
export function ReportSheet({
  shift: initialShift,
  state: initialState,
  business: initialBusiness,
  justClosed = false,
  continueLabel,
  onDismiss,
}: {
  shift: Shift;
  state: RegisterState;
  business: Business;
  justClosed?: boolean;
  continueLabel?: string;
  onDismiss: () => void;
}) {
  // Keep page numbers, photos and copy text consistent while other phones keep selling.
  const [{ shift, state, business }] = useState(() => ({ shift: initialShift, state: initialState, business: initialBusiness }));
  const currency = shiftCurrency(shift, business);
  const loadProof = useProof();
  const booking = state.bookings?.find((b) => b.id === shift.bookingId);
  const report = useMemo(
    () => shiftReport(shift, state.sales, state.expenses ?? [], business, booking, {
        menu: state.menu,
        bookings: state.bookings,
        faces: facesOf(state).byId,
        names: Object.fromEntries([
          ...(state.team ?? []).map((m) => [m.id, m.name]),
          ...(state.me ? [[state.me.memberId, state.me.name]] : []),
        ]),
      }),
    [shift, state, business, booking],
  );
  const fmt = (n: number) => formatMoney(n, currency);
  const lines = reportLines(report, fmt);
  const build = useCallback(() => reportExport(report, state.sales, shift, business, (n) => formatMoney(n, currency), loadProof), [report, state.sales, shift, business, currency, loadProof]);

  return (
    <ReportSaveSheet
      title={`${report.name}${justClosed ? " closed" : " report"}`}
      filename={report.name}
      text={plainReportText(lines)}
      textPreview={lines.map((line, i) => <Fragment key={i}>{i > 0 && "\n"}{typeof line === "string" ? line :
        <>{line.lead}<span className={styles.expenseAmount}>{line.expense}</span>{line.tail}</>}</Fragment>)}
      build={build}
      onClose={onDismiss}
      continueLabel={continueLabel}
    />
  );
}
