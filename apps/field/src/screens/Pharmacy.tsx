import { ageInYears, type Allergy, type Item, type MessageKey } from "@swen/core";
import { useEffect, useMemo, useState } from "react";
import { Banner, BottomNav, Empty, TopBar } from "../app/components";
import { useApp, useSession } from "../app/store";
import { allergiesFor } from "../lib/clinical";
import { dispensePrescription, pharmacyQueue, prescriptionsFor, usableStock, type PrescriptionView } from "../lib/prescriptions";
import { getPatient, listItems, listPatients, type LocalPatient } from "../lib/repo";
import { rxSummary } from "./Prescribe";

/** The pharmacy's list: patients with medicines still to give, oldest first. */
export function Pharmacy() {
  const { t, dataVersion, device, fmtRelative } = useApp();
  const session = useSession();
  const [rows, setRows] = useState<{ p: LocalPatient | undefined; lines: PrescriptionView[]; since: string }[] | null>(null);
  useEffect(() => {
    void Promise.all([pharmacyQueue(), listPatients(session, { includeDischarged: true })]).then(([q, people]) => {
      const byId = new Map(people.map((p) => [p.id, p]));
      setRows(q.map((e) => ({ p: byId.get(e.patientId), lines: e.lines, since: e.since })));
    });
  }, [session, dataVersion]);

  return (
    <>
      <TopBar title={t("pharmacy.title")} sub={device?.facility.name} />
      <main className="content">
        {rows === null ? (
          <p className="muted pad">{t("common.loading")}</p>
        ) : rows.length === 0 ? (
          <Empty>{t("pharmacy.empty")}</Empty>
        ) : (
          <ul className="queue-list">
            {rows.map(({ p, lines, since }) => (
              <li key={lines[0]!.patientId} className="queue-row">
                <a href={`#/pharmacy/${lines[0]!.patientId}`} className="queue-main money-row">
                  <span>
                    <strong>{p ? `${p.givenName} ${p.familyName}` : "…"}</strong>
                    <small>{[p?.number, lines.map((l) => l.drug).join(", "), fmtRelative(since)].filter(Boolean).join(" · ")}</small>
                  </span>
                  <span className="tag">{lines.length}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </main>
      <BottomNav current="pharmacy" />
    </>
  );
}

/** Give a patient's medicines: each line, how much is left, how much is in stock. */
export function Dispense({ patientId }: { patientId: string }) {
  const { t, dataVersion, changed, fmtTime } = useApp();
  const session = useSession();
  const [patient, setPatient] = useState<LocalPatient | null>(null);
  const [lines, setLines] = useState<PrescriptionView[]>([]);
  const [allergies, setAllergies] = useState<Allergy[]>([]);
  const [items, setItems] = useState<Map<string, Item>>(new Map());
  const [stock, setStock] = useState<Map<string, number>>(new Map());
  const [qty, setQty] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const [p, rx, a, all] = await Promise.all([getPatient(session, patientId), prescriptionsFor(patientId), allergiesFor(patientId), listItems()]);
      setPatient(p);
      setLines(rx);
      setAllergies(a);
      setItems(new Map(all.map((i) => [i.id, i])));
      const ids = [...new Set(rx.map((r) => r.itemId).filter((x): x is string => !!x))];
      setStock(new Map(await Promise.all(ids.map(async (id) => [id, await usableStock(id)] as const))));
    })();
  }, [patientId, session, dataVersion]);

  const open = useMemo(() => lines.filter((l) => l.remaining > 0), [lines]);
  const other = useMemo(() => lines.filter((l) => l.remaining === 0), [lines]);
  const age = patient ? ageInYears(patient.birthYear) : null;

  async function give(l: PrescriptionView) {
    const item = l.itemId ? items.get(l.itemId) : undefined;
    if (!item) return;
    const n = Math.trunc(Number(qty[l.id] ?? Math.min(l.remaining, stock.get(l.itemId!) ?? 0)));
    const res = await dispensePrescription(session, l, n, item);
    setMessage(res.shortfall ? t("pharmacy.short", { given: res.given, missing: res.shortfall }) : t("pharmacy.given", { n: res.given, drug: l.drug }));
    changed();
  }

  return (
    <>
      <TopBar
        title={patient ? `${patient.givenName} ${patient.familyName}` : "…"}
        sub={[patient?.number, age != null ? t("patients.age", { n: age }) : null].filter(Boolean).join(" · ")}
        backTo="/pharmacy"
        actions={
          <a className="btn btn-quiet" href={`#/patient/${patientId}/prescription`}>
            {t("rx.print")}
          </a>
        }
      />
      <main className="content narrow">
        {allergies.length > 0 && <Banner tone="danger">{t("allergy.banner", { list: allergies.map((a) => a.substance).join(", ") })}</Banner>}
        {message && <Banner tone="ok">{message}</Banner>}
        {open.length === 0 && <Empty>{t("pharmacy.nothingLeft")}</Empty>}
        {open.map((l) => {
          const inStock = l.itemId ? (stock.get(l.itemId) ?? 0) : 0;
          const unit = l.itemId ? items.get(l.itemId)?.unit : "";
          return (
            <section key={l.id} className="panel stack">
              <div className="row-between">
                <strong>{l.drug}</strong>
                <span className="tag">{t(`rx.state.${l.state}` as MessageKey)}</span>
              </div>
              <p className="small">{rxSummary(t, l)}</p>
              {l.allergyOverride && <Banner tone="danger">⚠ {l.allergyOverride}</Banner>}
              <p className="small muted">
                {t("pharmacy.left", { n: l.remaining, unit: unit ?? "" })} · {t("pharmacy.inStock", { n: inStock })} · {fmtTime(l.createdAt)}
              </p>
              {inStock < l.remaining && <Banner tone="warn">{t("pharmacy.notEnough")}</Banner>}
              <div className="give-row">
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={l.remaining}
                  value={qty[l.id] ?? String(Math.min(l.remaining, inStock))}
                  onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })}
                  aria-label={t("rx.quantity")}
                />
                <button className="btn btn-primary" disabled={inStock <= 0} onClick={() => void give(l)}>
                  {t("pharmacy.give")}
                </button>
              </div>
            </section>
          );
        })}
        {other.length > 0 && (
          <section className="panel">
            <h2>{t("pharmacy.done")}</h2>
            <ul className="plain-list">
              {other.map((l) => (
                <li key={l.id} className="row-between">
                  <span>
                    {l.drug}
                    <small className="block muted">{rxSummary(t, l)}</small>
                  </span>
                  <span className="tag">{t(`rx.state.${l.state}` as MessageKey)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </>
  );
}
