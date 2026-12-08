import { ageInYears, formatHtg, localDay, totalsByMethod, type MessageKey, type PaymentMethod } from "@swen/core";
import { useEffect, useMemo, useState } from "react";
import { BottomNav, Empty, TopBar } from "../app/components";
import { go } from "../app/router";
import { useApp, useSession } from "../app/store";
import { openBalances } from "../lib/billing";
import { localDb, type PaymentRow } from "../lib/db";
import { listPatients, searchPatients, type LocalPatient } from "../lib/repo";

/** The cash desk: who owes what, today's takings, and the way to each bill. */
export function Cashier() {
  const { t, dataVersion, device, fmtRelative } = useApp();
  const session = useSession();
  const [owing, setOwing] = useState<{ p: LocalPatient; balance: number; lastAt: string }[] | null>(null);
  const [mine, setMine] = useState<PaymentRow[]>([]);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<LocalPatient[] | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const [balances, patients, payments] = await Promise.all([openBalances(), listPatients(session, { includeDischarged: true }), localDb().payments.where("createdBy").equals(session.staff.id).toArray()]);
      if (!alive) return;
      const byId = new Map(patients.map((p) => [p.id, p]));
      setOwing(balances.flatMap((b) => (byId.has(b.patientId) ? [{ p: byId.get(b.patientId)!, balance: b.balance, lastAt: b.lastAt }] : [])));
      const today = localDay(new Date());
      setMine(payments.filter((p) => localDay(p.createdAt) === today));
    })();
    return () => {
      alive = false;
    };
  }, [session, dataVersion]);

  useEffect(() => {
    if (query.trim().length < 2) return setFound(null);
    let alive = true;
    const timer = setTimeout(() => void searchPatients(session, { text: query }).then((r) => alive && setFound(r.map((m) => m.person))), 150);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, session]);

  const totals = useMemo(() => totalsByMethod(mine), [mine]);
  const received = Object.entries(totals).filter(([m, v]) => m !== "waiver" && v !== 0);

  return (
    <>
      <TopBar title={t("cashier.title")} sub={device?.facility.name} actions={<button className="btn btn-quiet" onClick={() => go("/cashier/close")}>{t("cashier.close")}</button>} />
      <main className="content">
        <section className="panel">
          <h2>{t("cashier.today")}</h2>
          {received.length === 0 ? (
            <p className="muted">—</p>
          ) : (
            <dl className="money-grid">
              {received.map(([m, v]) => (
                <div key={m}>
                  <dt>{t(`method.${m}` as MessageKey)}</dt>
                  <dd>{formatHtg(v)}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <section className="panel">
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("search.placeholder")} aria-label={t("common.search")} />
          {found && (
            <ul className="result-list">
              {found.length === 0 && <li className="muted">{t("search.noResults")}</li>}
              {found.map((p) => (
                <li key={p.id}>
                  <a className="result-main" href={`#/patient/${p.id}/bill`}>
                    <strong>
                      {p.givenName} {p.familyName}
                    </strong>
                    <small>{[p.number, ageInYears(p.birthYear) != null ? t("patients.age", { n: ageInYears(p.birthYear)! }) : null, p.commune].filter(Boolean).join(" · ")}</small>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>

        <h2 className="section-title">{t("cashier.owing")}</h2>
        {owing === null ? (
          <p className="muted pad">{t("common.loading")}</p>
        ) : owing.length === 0 ? (
          <Empty>{t("cashier.none")}</Empty>
        ) : (
          <ul className="queue-list">
            {owing.map(({ p, balance, lastAt }) => (
              <li key={p.id} className="queue-row">
                <a href={`#/patient/${p.id}/bill`} className="queue-main money-row">
                  <span>
                    <strong>
                      {p.givenName} {p.familyName}
                    </strong>
                    <small>{[p.number, fmtRelative(lastAt)].filter(Boolean).join(" · ")}</small>
                  </span>
                  <span className="amount">{formatHtg(balance)}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </main>
      <BottomNav current="cashier" />
    </>
  );
}

export const METHOD_ORDER: PaymentMethod[] = ["cash", "moncash", "natcash", "card", "transfer", "waiver"];
