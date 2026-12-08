import { cashDifference, formatHtg, parseHtg, type CashClosing, type MessageKey, type PaymentMethod } from "@swen/core";
import { useEffect, useState, type FormEvent } from "react";
import { Banner, Field, TopBar } from "../app/components";
import { useApp, useSession } from "../app/store";
import { closeCash, closingPreview, closingsFor } from "../lib/billing";
import { METHOD_ORDER } from "./Cashier";

/** End of the day: compare what Swen recorded with the cash in the drawer. */
export function CashClose() {
  const { t, fmtTime, changed, dataVersion } = useApp();
  const session = useSession();
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof closingPreview>> | null>(null);
  const [history, setHistory] = useState<CashClosing[]>([]);
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [done, setDone] = useState<CashClosing | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void Promise.all([closingPreview(session), closingsFor(session.staff.id)]).then(([p, h]) => {
      setPreview(p);
      setHistory(h);
    });
  }, [session, dataVersion]);

  const countedCash = parseHtg(counted);
  const expected = preview?.expected;
  const diff = expected && countedCash != null ? cashDifference({ expected, countedCash }) : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (countedCash == null) return;
    setBusy(true);
    try {
      setDone(await closeCash(session, countedCash, note));
      setCounted("");
      setNote("");
      changed();
    } finally {
      setBusy(false);
    }
  }

  const differenceText = (d: number) => (d === 0 ? t("close.exact") : d > 0 ? t("close.over", { amount: formatHtg(d) }) : t("close.short", { amount: formatHtg(-d) }));

  return (
    <>
      <TopBar title={t("close.title")} sub={session.staff.name} backTo="/cashier" />
      <main className="content narrow">
        {done && (
          <Banner tone={cashDifference(done) === 0 ? "ok" : "warn"}>
            {t("close.done")} {differenceText(cashDifference(done))}
          </Banner>
        )}
        {preview && (
          <form className="panel stack" onSubmit={submit}>
            <p className="muted">{t("close.since", { time: fmtTime(preview.from) })}</p>
            {preview.payments.length === 0 ? (
              <p>{t("close.nothing")}</p>
            ) : (
              <>
                <h2>{t("close.expected")}</h2>
                <dl className="money-grid">
                  {METHOD_ORDER.filter((m) => expected![m] !== 0).map((m: PaymentMethod) => (
                    <div key={m}>
                      <dt>{t(`method.${m}` as MessageKey)}</dt>
                      <dd>{formatHtg(expected![m])}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
            <Field label={t("close.counted")} error={counted && countedCash == null ? t("bill.badAmount") : null}>
              <input inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} className="amount-input" />
            </Field>
            {diff != null && <Banner tone={diff === 0 ? "ok" : "warn"}>{t("close.difference")}: {differenceText(diff)}</Banner>}
            <Field label={t("vitals.note")} hint={t("common.optional")}>
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
            </Field>
            <button className="btn btn-primary btn-lg" disabled={busy || countedCash == null}>
              {t("close.submit")}
            </button>
          </form>
        )}
        {history.length > 0 && (
          <section className="panel">
            <h2>{t("close.history")}</h2>
            <ul className="plain-list">
              {history.map((c) => (
                <li key={c.id} className="row-between">
                  <span>
                    {fmtTime(c.to)}
                    <small className="block muted">{differenceText(cashDifference(c))}</small>
                  </span>
                  <span className="amount">{formatHtg(c.countedCash)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </>
  );
}
