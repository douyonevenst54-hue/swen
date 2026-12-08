import { ageInYears, formatHtg, isCritical, labFlag, labTest, normalRange, type LabFlag, type MessageKey } from "@swen/core";
import { useEffect, useMemo, useState } from "react";
import { Banner, BottomNav, Empty, Field, TopBar } from "../app/components";
import { useApp, useSession } from "../app/store";
import { addResult, cancelOrder, labFor, labForVisit, labSummaryByVisit, labWorklist, LAB_WORK_ROLES, markCollected, ORDER_ROLES, orderableTests, type LabView, type OrderInput, type Orderable } from "../lib/lab";
import { getPatient, listPatients, type LocalPatient } from "../lib/repo";
import { ReasonSheet } from "./Bill";

type T = ReturnType<typeof useApp>["t"];

/** "Pozitif", "6.5 g/dL" — a result as people read it. */
export function resultText(t: T, locale: string, o: Pick<LabView, "testCode" | "result">): string {
  if (!o.result) return "";
  const test = labTest(o.testCode);
  if (test?.kind === "choice") {
    const c = test.choices.find((x) => x.value === o.result!.value);
    if (c) return c[locale === "en" ? "en" : locale === "fr" ? "fr" : "ht"];
  }
  return [o.result.value, o.result.unit].filter(Boolean).join(" ");
}

export function FlagTag({ flag }: { flag: LabFlag | null | undefined }) {
  const { t } = useApp();
  if (!flag || flag === "normal") return null;
  return <span className={`tag ${isCritical(flag) ? "tag-danger" : "tag-warn"}`}>{t(`lab.flag.${flag}` as MessageKey)}</span>;
}

/** Tests to order, inside the consultation. Saved with the note. */
export function LabOrderPicker({ picked, setPicked }: { picked: OrderInput[]; setPicked: (f: (p: OrderInput[]) => OrderInput[]) => void }) {
  const { t, locale } = useApp();
  const [all, setAll] = useState<Orderable[]>([]);
  const [q, setQ] = useState("");
  useEffect(() => void orderableTests(locale).then(setAll), [locale]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const chosen = new Set(picked.map((p) => p.code));
    return all.filter((x) => !chosen.has(x.code) && (!s || `${x.label} ${x.code}`.toLowerCase().includes(s))).slice(0, s ? 10 : 6);
  }, [q, all, picked]);
  return (
    <fieldset className="subgroup">
      <legend>{t("lab.order")}</legend>
      {picked.map((p) => (
        <div key={p.code} className="dx-row">
          <span>
            <strong>{p.label}</strong>
          </span>
          <span className="row-tight">
            <label className="check">
              <input type="checkbox" checked={!!p.urgent} onChange={(e) => setPicked((list) => list.map((x) => (x.code === p.code ? { ...x, urgent: e.target.checked } : x)))} />
              <span>{t("lab.urgent")}</span>
            </label>
            <button type="button" className="link-button" onClick={() => setPicked((list) => list.filter((x) => x.code !== p.code))}>
              {t("consult.remove")}
            </button>
          </span>
        </div>
      ))}
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("lab.search")} aria-label={t("lab.search")} />
      <div className="chips wrap">
        {shown.map((x) => (
          <button
            type="button"
            key={x.code}
            onClick={() => {
              setPicked((list) => [...list, { code: x.code, label: x.label }]);
              setQ("");
            }}
          >
            {x.label}
            {x.price && x.price.price > 0 ? <small> · {formatHtg(x.price.price)}</small> : null}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** This visit's tests and results, at the top of the consultation. */
export function VisitResults({ visitId }: { visitId: string }) {
  const { t, locale, dataVersion } = useApp();
  const [rows, setRows] = useState<LabView[]>([]);
  useEffect(() => void labForVisit(visitId).then((r) => setRows(r.filter((x) => x.state !== "cancelled"))), [visitId, dataVersion]);
  if (!rows.length) return null;
  return (
    <section className={`panel ${rows.some((r) => isCritical(r.result?.flag)) ? "lab-critical" : ""}`}>
      <h2>{t("lab.results")}</h2>
      <ul className="plain-list">
        {rows.map((r) => (
          <li key={r.id} className="row-between">
            <span>
              {r.label}
              {r.result?.note && <small className="block muted">{r.result.note}</small>}
            </span>
            <span className="row-tight">
              {r.result ? <strong>{resultText(t, locale, r)}</strong> : <span className="muted">{t(`lab.state.${r.state}` as MessageKey)}</span>}
              <FlagTag flag={r.result?.flag} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Small tags on a queue row: tests waiting, results ready, critical. */
export function useLabSummary() {
  const { dataVersion } = useApp();
  const [map, setMap] = useState<Awaited<ReturnType<typeof labSummaryByVisit>>>(new Map());
  useEffect(() => void labSummaryByVisit().then(setMap), [dataVersion]);
  return map;
}

export function LabTags({ s }: { s?: { pending: number; ready: number; critical: number; abnormal: number } }) {
  const { t } = useApp();
  if (!s) return null;
  return (
    <>
      {s.critical > 0 && <span className="tag tag-danger">{t("lab.tagCritical")}</span>}
      {s.ready > 0 && s.critical === 0 && <span className="tag tag-ok">{t("lab.tagReady", { n: s.ready })}</span>}
      {s.pending > 0 && <span className="tag">{t("lab.tagPending", { n: s.pending })}</span>}
    </>
  );
}

/** The lab's worklist: patients with tests waiting, urgent first. */
export function LabList() {
  const { t, dataVersion, fmtRelative } = useApp();
  const session = useSession();
  const [rows, setRows] = useState<{ p?: LocalPatient; orders: LabView[]; urgent: boolean; since: string; patientId: string }[] | null>(null);
  useEffect(() => {
    void Promise.all([labWorklist(), listPatients(session, { includeDischarged: true })]).then(([w, ps]) => {
      const byId = new Map(ps.map((p) => [p.id, p]));
      setRows(w.map((x) => ({ ...x, p: byId.get(x.patientId) })));
    });
  }, [session, dataVersion]);
  return (
    <>
      <TopBar title={t("lab.title")} />
      <main className="content">
        {rows === null ? (
          <p className="muted pad">{t("common.loading")}</p>
        ) : rows.length === 0 ? (
          <Empty>{t("lab.empty")}</Empty>
        ) : (
          <ul className="queue-list">
            {rows.map((r) => (
              <li key={r.patientId} className={`queue-row ${r.urgent ? "is-emergency" : ""}`}>
                <a href={`#/lab/${r.patientId}`} className="queue-main money-row">
                  <span>
                    <strong>{r.p ? `${r.p.givenName} ${r.p.familyName}` : "…"}</strong>
                    <small>{[r.p?.number, r.orders.map((o) => o.label).join(", "), fmtRelative(r.since)].filter(Boolean).join(" · ")}</small>
                  </span>
                  <span className="stack-tight end">
                    {r.urgent && <span className="tag tag-danger">{t("lab.urgent")}</span>}
                    <span className="tag">{r.orders.length}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </main>
      <BottomNav current="lab" />
    </>
  );
}

/** One patient's tests: sample taken, result entry, and today's results (with correction). */
export function LabPatient({ patientId }: { patientId: string }) {
  const { t, locale, dataVersion, changed, fmtTime } = useApp();
  const session = useSession();
  const [patient, setPatient] = useState<LocalPatient | null>(null);
  const [rows, setRows] = useState<LabView[]>([]);
  const [message, setMessage] = useState<{ tone: "ok" | "danger"; text: string } | null>(null);
  const [correcting, setCorrecting] = useState<string | null>(null);
  useEffect(() => {
    void getPatient(session, patientId).then(setPatient);
    void labFor(patientId).then(setRows);
  }, [patientId, session, dataVersion]);
  const age = patient ? ageInYears(patient.birthYear) : null;
  const open = rows.filter((r) => r.state === "ordered" || r.state === "collected");
  const done = rows.filter((r) => r.state === "resulted" && Date.now() - Date.parse(r.result!.createdAt) < 3 * 86_400_000);

  async function save(r: LabView, value: string, note: string, replaces: string | null) {
    const res = await addResult(session, r, { value, note, replaces }, patient?.sex);
    if (!res) return;
    setCorrecting(null);
    setMessage(isCritical(res.flag) ? { tone: "danger", text: t("lab.criticalSaved", { test: r.label }) } : { tone: "ok", text: t("lab.saved", { test: r.label }) });
    changed();
  }

  return (
    <>
      <TopBar
        title={patient ? `${patient.givenName} ${patient.familyName}` : "…"}
        sub={[patient?.number, age != null ? t("patients.age", { n: age }) : null, patient ? t(`patients.sex.${patient.sex}` as MessageKey) : null].filter(Boolean).join(" · ")}
        backTo="/lab"
      />
      <main className="content narrow">
        {message && <Banner tone={message.tone}>{message.text}</Banner>}
        {open.length === 0 && <Empty>{t("lab.nothingLeft")}</Empty>}
        {open.map((r) => (
          <section key={r.id} className="panel stack">
            <div className="row-between">
              <strong>{r.label}</strong>
              <span className="row-tight">
                {r.urgent && <span className="tag tag-danger">{t("lab.urgent")}</span>}
                <span className="tag">{t(`lab.state.${r.state}` as MessageKey)}</span>
              </span>
            </div>
            <small className="muted">{fmtTime(r.createdAt)}{r.note ? ` · ${r.note}` : ""}</small>
            {!r.collectedAt && (
              <button className="btn btn-quiet" onClick={async () => (await markCollected(session, r.id), changed())}>
                {t("lab.collect")}
              </button>
            )}
            <ResultEntry order={r} sex={patient?.sex} onSave={(v, n) => save(r, v, n, null)} />
          </section>
        ))}
        {done.length > 0 && (
          <section className="panel">
            <h2>{t("lab.doneRecent")}</h2>
            <ul className="plain-list">
              {done.map((r) => (
                <li key={r.id}>
                  <div className="row-between">
                    <span>{r.label}</span>
                    <span className="row-tight">
                      <strong>{resultText(t, locale, r)}</strong>
                      <FlagTag flag={r.result?.flag} />
                      <button className="link-button" onClick={() => setCorrecting(correcting === r.id ? null : r.id)}>
                        {t("lab.correct")}
                      </button>
                    </span>
                  </div>
                  {correcting === r.id && <ResultEntry order={r} sex={patient?.sex} onSave={(v, n) => save(r, v, n, r.result!.id)} />}
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </>
  );
}

function ResultEntry({ order, sex, onSave }: { order: LabView; sex: LocalPatient["sex"] | undefined; onSave: (value: string, note: string) => Promise<void> }) {
  const { t, locale } = useApp();
  const test = labTest(order.testCode);
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const name = (c: { en: string; fr: string; ht: string }) => c[locale === "en" ? "en" : locale === "fr" ? "fr" : "ht"];
  const preview = test?.kind === "numeric" && value.trim() ? labFlagPreview(order.testCode, value, sex) : null;
  return (
    <div className="stack">
      {test?.kind === "choice" ? (
        <div className="segmented wrap" role="radiogroup" aria-label={`${t("lab.result")}: ${order.label}`}>
          {test.choices.map((c) => (
            <button key={c.value} type="button" role="radio" aria-checked={value === c.value} aria-label={name(c)} className={value === c.value ? "on" : ""} onClick={() => setValue(c.value)}>
              {name(c)}
            </button>
          ))}
        </div>
      ) : test?.kind === "numeric" ? (
        <Field label={`${t("lab.result")} (${test.unit})`} hint={t("lab.normal", { low: normalRange(test, sex).low, high: normalRange(test, sex).high, unit: test.unit })}>
          <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
      ) : (
        <Field label={t("lab.result")}>
          <textarea rows={3} value={value} onChange={(e) => setValue(e.target.value)} maxLength={1000} />
        </Field>
      )}
      {preview && preview !== "normal" && <Banner tone={isCritical(preview) ? "danger" : "warn"}>{t(`lab.flag.${preview}` as MessageKey)}</Banner>}
      <Field label={t("lab.note")} hint={t("common.optional")}>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
      </Field>
      <button className="btn btn-primary" disabled={!value.trim() || (test?.kind === "numeric" && preview == null)} onClick={() => void onSave(value, note).then(() => (setValue(""), setNote("")))}>
        {t("lab.saveResult")}
      </button>
    </div>
  );
}

const labFlagPreview = (code: string, value: string, sex: LocalPatient["sex"] | undefined) => labFlag(code, value, sex);

/** Tests and results on the patient page; doctors and nurses can cancel a test without a result. */
export function PatientLab({ patientId }: { patientId: string }) {
  const { t, locale, dataVersion, changed, fmtTime } = useApp();
  const session = useSession();
  const [rows, setRows] = useState<LabView[]>([]);
  const [cancelling, setCancelling] = useState<LabView | null>(null);
  useEffect(() => void labFor(patientId).then(setRows), [patientId, dataVersion]);
  if (!rows.length || !LAB_WORK_ROLES.has(session.staff.role)) return null;
  const canCancel = ORDER_ROLES.has(session.staff.role);
  return (
    <section className="panel lab-panel">
      <h2>{t("lab.title")}</h2>
      <ul className="plain-list">
        {rows.slice(0, 12).map((r) => (
          <li key={r.id} className={`row-between ${r.state === "cancelled" ? "muted" : ""}`}>
            <span>
              {r.label}
              <small className="block muted">{fmtTime(r.result?.createdAt ?? r.createdAt)}{r.cancelReason ? ` · ${r.cancelReason}` : ""}</small>
            </span>
            <span className="row-tight">
              {r.result ? <strong>{resultText(t, locale, r)}</strong> : <span className="tag">{t(`lab.state.${r.state}` as MessageKey)}</span>}
              <FlagTag flag={r.result?.flag} />
              {canCancel && (r.state === "ordered" || r.state === "collected") && (
                <button className="link-button" onClick={() => setCancelling(r)}>
                  {t("lab.cancel")}
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {cancelling && (
        <ReasonSheet
          title={`${t("lab.cancel")}: ${cancelling.label}`}
          label={t("lab.cancelReason")}
          onClose={() => setCancelling(null)}
          onConfirm={async (reason) => {
            await cancelOrder(session, cancelling.id, reason);
            setCancelling(null);
            changed();
          }}
        />
      )}
    </section>
  );
}
