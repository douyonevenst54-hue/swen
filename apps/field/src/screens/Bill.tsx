import { CoverageBanner } from "./Insurance";
import { formatHtg, NEEDS_REFERENCE, parseHtg, voidedIds, type MessageKey, type PaymentMethod, type ServicePrice } from "@swen/core";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Banner, Empty, Field, Segmented, TopBar } from "../app/components";
import { go } from "../app/router";
import { useApp, useSession } from "../app/store";
import { addCharge, addPayment, billFor, cancelCharge, canHandleMoney, listPrices, type Bill as BillData } from "../lib/billing";
import { getPatient, openVisitFor, type LocalPatient } from "../lib/repo";
import { METHOD_ORDER } from "./Cashier";

/** A patient's bill: lines, payments, balance, and the payment form. */
export function Bill({ patientId }: { patientId: string }) {
  const { t, fmtTime, changed, dataVersion, roster } = useApp();
  const session = useSession();
  const [patient, setPatient] = useState<LocalPatient | null | undefined>(undefined);
  const [bill, setBill] = useState<BillData | null>(null);
  const [adding, setAdding] = useState(false);
  const [cancelling, setCancelling] = useState<string | null>(null);

  useEffect(() => {
    void Promise.all([getPatient(session, patientId), billFor(patientId)]).then(([p, b]) => {
      setPatient(p);
      setBill(b);
    });
  }, [patientId, session, dataVersion]);

  if (!canHandleMoney(session.staff.role)) return <TopBar title={t("bill.title")} backTo={`/patient/${patientId}`} />;
  if (patient === undefined || !bill) return <TopBar title="…" backTo="/cashier" />;
  if (patient === null)
    return (
      <>
        <TopBar title={t("bill.title")} backTo="/cashier" />
        <Empty>{t("patients.notFound")}</Empty>
      </>
    );

  const { summary } = bill;
  const cancelled = voidedIds(bill.charges);
  const lines = bill.charges.filter((c) => !c.voidsId);
  const reasonFor = (id: string) => bill.charges.find((c) => c.voidsId === id)?.reason ?? "";
  const who = (id: string) => roster.find((s) => s.id === id)?.name ?? "—";

  return (
    <>
      <TopBar title={`${t("bill.title")}: ${patient.givenName} ${patient.familyName}`} sub={patient.number ?? undefined} backTo="/cashier" />
      <main className="content narrow">
        <CoverageBanner patientId={patientId} />
        <section className="panel">
          <div className="row-between">
            <h2>{t("bill.lines")}</h2>
            <button className="btn btn-quiet small" onClick={() => setAdding(true)}>
              + {t("bill.addLine")}
            </button>
          </div>
          {lines.length === 0 ? (
            <p className="muted">{t("bill.empty")}</p>
          ) : (
            <table className="bill-table">
              <tbody>
                {lines.map((c) => (
                  <tr key={c.id} className={cancelled.has(c.id) ? "cancelled" : ""}>
                    <td>
                      {c.description}
                      {c.quantity > 1 && <small> × {c.quantity}</small>}
                      <small className="block muted">
                        {fmtTime(c.createdAt)}
                        {c.dirty === 1 ? " · ↻" : ""}
                        {cancelled.has(c.id) ? ` · ${t("bill.cancelled", { reason: reasonFor(c.id) })}` : ""}
                      </small>
                      {!cancelled.has(c.id) && (
                        <button className="link-button" onClick={() => setCancelling(c.id)}>
                          {t("bill.cancelLine")}
                        </button>
                      )}
                    </td>
                    <td className="amount">
                      {formatHtg(c.amount)}
                      {!!c.insurerShare && <small className="block muted">{t("ins.lineShare", { amount: formatHtg(c.insurerShare) })}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <dl className="bill-totals">
            <div>
              <dt>{t("bill.charged")}</dt>
              <dd>{formatHtg(summary.charged)}</dd>
            </div>
            {summary.insurer !== 0 && (
              <>
                <div>
                  <dt>{t("ins.insurerPart")}</dt>
                  <dd>{formatHtg(summary.insurer)}</dd>
                </div>
                <div>
                  <dt>{t("ins.patientPart")}</dt>
                  <dd>{formatHtg(summary.patientShare)}</dd>
                </div>
              </>
            )}
            <div>
              <dt>{t("bill.paid")}</dt>
              <dd>{formatHtg(summary.paid)}</dd>
            </div>
            {summary.waived !== 0 && (
              <div>
                <dt>{t("bill.waived")}</dt>
                <dd>{formatHtg(summary.waived)}</dd>
              </div>
            )}
            <div className="grand">
              <dt>{summary.balance < 0 ? t("bill.credit") : t("bill.balance")}</dt>
              <dd>{formatHtg(Math.abs(summary.balance))}</dd>
            </div>
          </dl>
        </section>

        {summary.balance > 0 && <PaymentForm patientId={patientId} balance={summary.balance} />}

        {bill.payments.length > 0 && (
          <section className="panel">
            <h2>{t("bill.payments")}</h2>
            <ul className="plain-list">
              {bill.payments.map((p) => (
                <li key={p.id}>
                  <a href={`#/receipt/${p.id}`} className="row-between">
                    <span>
                      {t(`method.${p.method}` as MessageKey)}
                      {p.reference ? ` · ${p.reference}` : ""}
                      <small className="block muted">
                        {p.receiptNo} · {fmtTime(p.createdAt)} · {who(p.createdBy)}
                        {p.voidsId ? ` · ${t("bill.cancelled", { reason: p.reason ?? "" })}` : ""}
                      </small>
                    </span>
                    <span className="amount">{formatHtg(p.amount)}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="muted small pad-x">{t("bill.neverBlocks")}</p>
      </main>

      {adding && (
        <AddLineSheet
          onClose={() => setAdding(false)}
          onAdd={async (price, quantity) => {
            const visit = await openVisitFor(patientId);
            await addCharge(session, { patientId, visitId: visit?.id ?? null, priceId: price.id, code: price.code, description: price.name, quantity, unitPrice: price.price, source: "manual" });
            setAdding(false);
            changed();
          }}
        />
      )}
      {cancelling && (
        <ReasonSheet
          title={t("bill.cancelLine")}
          label={t("bill.cancelReason")}
          onClose={() => setCancelling(null)}
          onConfirm={async (reason) => {
            await cancelCharge(session, cancelling, reason);
            setCancelling(null);
            changed();
          }}
        />
      )}
    </>
  );
}

function PaymentForm({ patientId, balance }: { patientId: string; balance: number }) {
  const { t, changed } = useApp();
  const session = useSession();
  const [amountText, setAmountText] = useState(formatHtg(balance, { currency: false }));
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const amount = parseHtg(amountText);
  const needsRef = NEEDS_REFERENCE.has(method);
  const ok = amount != null && amount > 0 && (!needsRef || reference.trim()) && (method !== "waiver" || reason.trim());

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ok || amount == null) return;
    setBusy(true);
    try {
      const p = await addPayment(session, { patientId, amount, method, reference, reason: method === "waiver" ? reason : null });
      changed();
      go(`/receipt/${p.id}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel stack" onSubmit={submit}>
      <h2>{t("bill.receive")}</h2>
      <Field label={t("bill.amount")} error={amountText && amount == null ? t("bill.badAmount") : null}>
        <input inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} className="amount-input" />
      </Field>
      <Field label={t("bill.method")}>
        <div className="method-picker">
          <Segmented name={t("bill.method")} value={method} onChange={setMethod} options={METHOD_ORDER.map((m) => ({ value: m, label: t(`method.${m}` as MessageKey) }))} />
        </div>
      </Field>
      {needsRef && (
        <Field label={t("bill.reference")}>
          <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} autoComplete="off" />
        </Field>
      )}
      {method === "waiver" && (
        <Field label={t("bill.waiverReason")}>
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
        </Field>
      )}
      {amount != null && amount > balance && <Banner tone="warn">{t("bill.credit")}: {formatHtg(amount - balance)}</Banner>}
      <button className="btn btn-primary btn-lg" disabled={busy || !ok}>
        {t("bill.receive")}
        {amount != null && amount > 0 ? ` · ${formatHtg(amount)}` : ""}
      </button>
    </form>
  );
}

function AddLineSheet({ onClose, onAdd }: { onClose: () => void; onAdd: (price: ServicePrice, quantity: number) => Promise<void> }) {
  const { t } = useApp();
  const [prices, setPrices] = useState<ServicePrice[]>([]);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<ServicePrice | null>(null);
  const [qty, setQty] = useState("1");
  useEffect(() => void listPrices().then(setPrices), []);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return prices.filter((p) => !q || `${p.name} ${p.code}`.toLowerCase().includes(q));
  }, [prices, query]);
  const quantity = Math.max(1, Math.min(1000, Math.trunc(Number(qty) || 1)));

  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={t("bill.addLine")}>
      <div className="sheet-card">
        <h2>{t("bill.addLine")}</h2>
        {!picked ? (
          <>
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("bill.search")} aria-label={t("bill.search")} autoFocus />
            <ul className="plain-list price-pick">
              {shown.map((p) => (
                <li key={p.id}>
                  <button type="button" className="row-between" onClick={() => setPicked(p)}>
                    <span>
                      {p.name}
                      <small className="block muted">
                        {t(`category.${p.category}` as MessageKey)} · {p.code}
                      </small>
                    </span>
                    <span className="amount">{formatHtg(p.price)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <p>
              <strong>{picked.name}</strong> · {formatHtg(picked.price)}
            </p>
            <Field label={t("bill.quantity")}>
              <input type="number" inputMode="numeric" min={1} max={1000} value={qty} onChange={(e) => setQty(e.target.value)} />
            </Field>
            <button className="btn btn-primary btn-lg" onClick={() => void onAdd(picked, quantity)}>
              {t("bill.addLine")} · {formatHtg(picked.price * quantity)}
            </button>
          </>
        )}
        <button type="button" className="btn btn-quiet" onClick={onClose}>
          {t("common.cancel")}
        </button>
      </div>
    </div>
  );
}

export function ReasonSheet({ title, label, onClose, onConfirm }: { title: string; label: string; onClose: () => void; onConfirm: (reason: string) => Promise<void> }) {
  const { t } = useApp();
  const [reason, setReason] = useState("");
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
      <form
        className="sheet-card"
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim()) void onConfirm(reason);
        }}
      >
        <h2>{title}</h2>
        <Field label={label}>
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoFocus />
        </Field>
        <button className="btn btn-danger btn-lg" disabled={!reason.trim()}>
          {title}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onClose}>
          {t("common.back")}
        </button>
      </form>
    </div>
  );
}
