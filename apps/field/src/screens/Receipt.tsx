import { formatHtg, summarizeBill, type MessageKey } from "@swen/core";
import { useEffect, useState } from "react";
import { Empty, TopBar } from "../app/components";
import { useApp, useSession } from "../app/store";
import { billFor, cancelPayment, canHandleMoney, getPayment } from "../lib/billing";
import type { PaymentRow } from "../lib/db";
import { getPatient, type LocalPatient } from "../lib/repo";
import { ReasonSheet } from "./Bill";

/** A printable receipt. Prints on any printer from the tablet's browser. */
export function Receipt({ paymentId }: { paymentId: string }) {
  const { t, fmtTime, roster, device, changed, dataVersion } = useApp();
  const session = useSession();
  const [payment, setPayment] = useState<PaymentRow | null | undefined>(undefined);
  const [patient, setPatient] = useState<LocalPatient | null>(null);
  const [balanceAfter, setBalanceAfter] = useState<number | null>(null);
  const [cancelledBy, setCancelledBy] = useState<PaymentRow | null>(null);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    void getPayment(paymentId).then(async (p) => {
      setPayment(p ?? null);
      if (!p) return;
      setPatient(await getPatient(session, p.patientId));
      const bill = await billFor(p.patientId);
      // Balance as it stood right after this payment.
      setBalanceAfter(summarizeBill(bill.charges.filter((c) => c.createdAt <= p.createdAt), bill.payments.filter((x) => x.createdAt <= p.createdAt)).balance);
      setCancelledBy(bill.payments.find((x) => x.voidsId === p.id) ?? null);
    });
  }, [paymentId, session, dataVersion]);

  if (payment === undefined) return <TopBar title="…" backTo="/cashier" />;
  if (payment === null || !canHandleMoney(session.staff.role))
    return (
      <>
        <TopBar title={t("receipt.title")} backTo="/cashier" />
        <Empty>{t("patients.notFound")}</Empty>
      </>
    );

  const who = roster.find((s) => s.id === payment.createdBy)?.name ?? "—";
  return (
    <>
      <TopBar
        title={t("receipt.title")}
        sub={payment.receiptNo}
        backTo={`/patient/${payment.patientId}/bill`}
        actions={
          <button className="btn btn-primary" onClick={() => window.print()}>
            {t("receipt.print")}
          </button>
        }
      />
      <main className="content narrow">
        <article className="receipt" aria-label={t("receipt.title")}>
          <header>
            <strong>{device?.facility.name}</strong>
            <span>
              {t("receipt.number")} {payment.receiptNo}
            </span>
            <span>{fmtTime(payment.createdAt)}</span>
          </header>
          {(payment.voidsId || cancelledBy) && <p className="receipt-void">{t("receipt.cancelled")}</p>}
          <dl>
            <div>
              <dt>{t("receipt.patient")}</dt>
              <dd>
                {patient ? `${patient.givenName} ${patient.familyName}` : "—"}
                {patient?.number ? ` · ${patient.number}` : ""}
              </dd>
            </div>
            <div>
              <dt>{t("bill.method")}</dt>
              <dd>
                {t(`method.${payment.method}` as MessageKey)}
                {payment.reference ? ` · ${payment.reference}` : ""}
              </dd>
            </div>
            {payment.reason && (
              <div>
                <dt>{payment.voidsId ? t("bill.cancelReason") : t("bill.waiverReason")}</dt>
                <dd>{payment.reason}</dd>
              </div>
            )}
            <div className="grand">
              <dt>{t("bill.amount")}</dt>
              <dd>{formatHtg(payment.amount)}</dd>
            </div>
            {balanceAfter != null && !payment.voidsId && (
              <div>
                <dt>{t("receipt.balanceAfter")}</dt>
                <dd>{formatHtg(Math.max(0, balanceAfter))}</dd>
              </div>
            )}
          </dl>
          <footer>{t("receipt.by", { name: who })}</footer>
        </article>
        {!payment.voidsId && !cancelledBy && (
          <button className="btn btn-quiet no-print" onClick={() => setCancelling(true)}>
            {t("receipt.cancelPayment")}
          </button>
        )}
      </main>
      {cancelling && (
        <ReasonSheet
          title={t("receipt.cancelPayment")}
          label={t("bill.cancelReason")}
          onClose={() => setCancelling(false)}
          onConfirm={async (reason) => {
            await cancelPayment(session, payment.id, reason);
            setCancelling(false);
            changed();
          }}
        />
      )}
    </>
  );
}
