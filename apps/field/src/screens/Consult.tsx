import { ageInYears, effectiveObservations, searchIcd, type Allergy, type ClinicalNote, type Diagnosis, type MessageKey, type MewsLevel } from "@swen/core";
import { useEffect, useMemo, useState } from "react";
import { Banner, Empty, Field, MewsBadge, Segmented, TopBar } from "../app/components";
import { go } from "../app/router";
import { useApp, useSession } from "../app/store";
import { addAllergy, addDiagnoses, addNote, allergiesFor, diagnosesFor, DOCTOR_ROLES, notesFor, removeAllergy, removeDiagnosis, type DiagnosisInput } from "../lib/clinical";
import type { ObservationRow, VisitRow } from "../lib/db";
import { getPatient, getVisit, observationsFor, updateVisit, type LocalPatient } from "../lib/repo";
import { addPrescriptions } from "../lib/prescriptions";
import { PrescriptionEditor, type RxDraft } from "./Prescribe";
import { openCases, triggersFromDiagnoses } from "../lib/surveillance";
import { SignsPicker } from "./Surveillance";
import { LabOrderPicker, VisitResults } from "./Lab";
import { orderTests, type OrderInput } from "../lib/lab";
import { ADMIT_ROLES } from "../lib/inpatient";
import { book } from "../lib/appointments";
import { localDay, syndromeTrigger, type SyndromeKey } from "@swen/core";

type Draft = DiagnosisInput & { key: string; notifiable?: boolean };

/** The doctor's consultation: history, examination, assessment, plan and diagnoses. */
export function Consult({ visitId }: { visitId: string }) {
  const { t, locale, changed, dataVersion, fmtTime, fmtRelative } = useApp();
  const session = useSession();
  const [visit, setVisit] = useState<VisitRow | null | undefined>(undefined);
  const [patient, setPatient] = useState<LocalPatient | null>(null);
  const [latest, setLatest] = useState<ObservationRow | null>(null);
  const [allergies, setAllergies] = useState<Allergy[]>([]);
  const [existing, setExisting] = useState<{ active: Diagnosis[]; problems: Diagnosis[] }>({ active: [], problems: [] });
  const [history, setHistory] = useState("");
  const [exam, setExam] = useState("");
  const [assessment, setAssessment] = useState("");
  const [plan, setPlan] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [rx, setRx] = useState<RxDraft[]>([]);
  const [signs, setSigns] = useState<SyndromeKey[]>([]);
  const [tests, setTests] = useState<OrderInput[]>([]);
  const [follow, setFollow] = useState({ day: "", time: "09:00" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getVisit(visitId).then(async (v) => {
      setVisit(v ?? null);
      if (!v) return;
      const [p, obs] = await Promise.all([getPatient(session, v.patientId), observationsFor(v.patientId)]);
      setPatient(p);
      setLatest(effectiveObservations(obs)[0] ?? null);
      if (!history && v.chiefComplaint) setHistory(v.chiefComplaint);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visitId, session]);

  useEffect(() => {
    if (!visit) return;
    void Promise.all([allergiesFor(visit.patientId), diagnosesFor(visit.patientId)]).then(([a, d]) => {
      setAllergies(a);
      setExisting({ active: d.active.filter((x) => x.visitId === visit.id), problems: d.problems });
    });
  }, [visit, dataVersion]);

  if (!DOCTOR_ROLES.has(session.staff.role))
    return (
      <>
        <TopBar title={t("consult.title")} backTo="/queue" />
        <Empty>{t("consult.onlyDoctors")}</Empty>
      </>
    );
  if (visit === undefined) return <TopBar title="…" backTo="/queue" />;
  if (visit === null || !patient)
    return (
      <>
        <TopBar title={t("consult.title")} backTo="/queue" />
        <Empty>{t("patients.notFound")}</Empty>
      </>
    );

  const age = ageInYears(patient.birthYear);
  const nothing = !history.trim() && !exam.trim() && !assessment.trim() && !plan.trim() && drafts.length === 0 && rx.length === 0 && signs.length === 0 && tests.length === 0;

  async function save(finish: boolean, admit = false) {
    if (nothing || !visit) return setError(t("consult.empty"));
    setBusy(true);
    setError(null);
    try {
      await addNote(session, { patientId: visit.patientId, visitId: visit.id, kind: "consultation", history, exam, assessment, plan });
      const dx = await addDiagnoses(session, visit.patientId, visit.id, drafts);
      // Notifiable diagnoses and warning signs open surveillance cases, whatever the doctor does next.
      const newCases = await openCases(session, visit.patientId, visit.id, [
        ...triggersFromDiagnoses(dx),
        ...signs.map((k) => ({ trigger: syndromeTrigger(k), label: t(`syn.${k}` as MessageKey) })),
      ]);
      await addPrescriptions(session, visit.patientId, visit.id, rx);
      await orderTests(session, visit.patientId, visit.id, tests);
      if (follow.day) await book(session, visit.patientId, { scheduledFor: new Date(`${follow.day}T${follow.time || "09:00"}`).toISOString(), service: visit.service, note: t("appt.followUpNote") });
      if (finish) await updateVisit(session, visit.id, { status: "done" });
      else if (visit.status === "waiting" || visit.status === "triaged") await updateVisit(session, visit.id, { status: "consulting" });
      changed();
      // With prescriptions, show the printable prescription for the patient.
      // Admitting: the prescriptions go on the ward's medication chart instead of a printed prescription.
      const next = admit ? `/patient/${visit.patientId}/admit?visit=${visit.id}` : rx.length ? `/visit/${visit.id}/prescription` : finish ? "/queue" : `/patient/${visit.patientId}`;
      // New cases first: the isolation and declaration screen, then where the doctor was going.
      go(newCases.length ? `/visit/${visit.id}/protocol?next=${encodeURIComponent(next)}` : next);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <TopBar
        title={`${t("consult.title")}: ${patient.givenName} ${patient.familyName}`}
        sub={[patient.number, age != null ? t("patients.age", { n: age }) : null, t(`patients.sex.${patient.sex}` as MessageKey), patient.isPregnant ? t("patients.pregnant") : null].filter(Boolean).join(" · ")}
        backTo="/queue"
      />
      <main className="content narrow">
        <AllergyPanel patientId={patient.id} allergies={allergies} onChange={changed} />
        {existing.problems.length > 0 && (
          <Banner tone="info">
            {t("problems.title")}: {existing.problems.map((d) => d.label).join(", ")}
          </Banner>
        )}
        <VisitResults visitId={visit.id} />
        <section className="panel">
          <h2>{t("consult.vitals")}</h2>
          {latest ? (
            <div className="row-between">
              <span>
                <MewsBadge total={latest.mewsTotal} level={latest.mewsLevel as MewsLevel} />{" "}
                {[
                  latest.rr != null ? `FR ${latest.rr}` : null,
                  latest.hr != null ? `FC ${latest.hr}` : null,
                  latest.sbp != null ? `TA ${latest.sbp}/${latest.dbp ?? "—"}` : null,
                  latest.tempC != null ? `T ${latest.tempC.toFixed(1)}` : null,
                  latest.spo2 != null ? `SpO₂ ${latest.spo2}` : null,
                  latest.avpu,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <small className="muted">{fmtRelative(latest.recordedAt)}</small>
            </div>
          ) : (
            <p className="muted">{t("patients.noVitals")}</p>
          )}
          {visit.triageColor && (
            <p>
              <span className={`tri-chip tri-${visit.triageColor}`}>{t(`triage.short.${visit.triageColor}` as MessageKey)}</span> {visit.chiefComplaint}
            </p>
          )}
        </section>

        <form
          className="panel stack"
          onSubmit={(e) => {
            e.preventDefault();
            void save(false);
          }}
        >
          <Field label={t("consult.history")}>
            <textarea rows={4} value={history} onChange={(e) => setHistory(e.target.value)} maxLength={5000} />
          </Field>
          <Field label={t("consult.exam")}>
            <textarea rows={4} value={exam} onChange={(e) => setExam(e.target.value)} maxLength={5000} />
          </Field>
          <Field label={t("consult.assessment")}>
            <textarea rows={2} value={assessment} onChange={(e) => setAssessment(e.target.value)} maxLength={3000} />
          </Field>

          <DiagnosisPicker drafts={drafts} setDrafts={setDrafts} locale={locale} saved={existing.active} onRemoveSaved={async (id) => (await removeDiagnosis(session, id), changed())} />

          <LabOrderPicker picked={tests} setPicked={setTests} />

          <SignsPicker signs={signs} setSigns={setSigns} />

          <PrescriptionEditor drafts={rx} setDrafts={setRx} allergies={allergies} />

          <div className="grid-2">
            <Field label={t("appt.followUp")} hint={t("common.optional")}>
              <input type="date" value={follow.day} min={localDay(new Date())} onChange={(e) => setFollow({ ...follow, day: e.target.value })} />
            </Field>
            <Field label={t("appt.time")}>
              <input type="time" value={follow.time} step={900} onChange={(e) => setFollow({ ...follow, time: e.target.value })} />
            </Field>
          </div>

          <Field label={t("consult.plan")}>
            <textarea rows={4} value={plan} onChange={(e) => setPlan(e.target.value)} maxLength={5000} />
          </Field>
          {error && <Banner tone="warn">{error}</Banner>}
          <button type="button" className="btn btn-primary btn-lg" disabled={busy} onClick={() => void save(true)}>
            {t("consult.saveFinish")}
          </button>
          {ADMIT_ROLES.has(session.staff.role) && (
            <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void save(true, true)}>
              {t("consult.saveAdmit")}
            </button>
          )}
          <button className="btn btn-quiet" disabled={busy}>
            {t("consult.save")}
          </button>
        </form>
        <PreviousConsultations patientId={patient.id} excludeVisitId={visit.id} fmtTime={fmtTime} />
      </main>
    </>
  );
}

function DiagnosisPicker({
  drafts,
  setDrafts,
  locale,
  saved,
  onRemoveSaved,
}: {
  drafts: Draft[];
  setDrafts: (f: (d: Draft[]) => Draft[]) => void;
  locale: "ht" | "fr" | "en";
  saved: Diagnosis[];
  onRemoveSaved: (id: string) => Promise<void>;
}) {
  const { t } = useApp();
  const [q, setQ] = useState("");
  const results = useMemo(() => searchIcd(q, 8), [q]);
  const add = (d: Omit<Draft, "key" | "certainty" | "primary">) => {
    setDrafts((list) => [...list, { ...d, key: crypto.randomUUID(), certainty: "suspected", primary: list.length === 0 && saved.length === 0 }]);
    setQ("");
  };
  const update = (key: string, change: Partial<Draft>) =>
    setDrafts((list) => list.map((d) => (d.key === key ? { ...d, ...change } : change.primary ? { ...d, primary: false } : d)));

  return (
    <fieldset className="subgroup">
      <legend>{t("consult.diagnoses")}</legend>
      {saved.map((d) => (
        <div key={d.id} className="dx-row">
          <span>
            <strong>{d.label}</strong> {d.code && <small className="muted">{d.code}</small>}
            <small className="block muted">{[d.primary ? t("consult.primary") : null, t(`consult.${d.certainty}` as MessageKey), d.chronic ? t("consult.chronic") : null].filter(Boolean).join(" · ")}</small>
          </span>
          <button type="button" className="link-button" onClick={() => void onRemoveSaved(d.id)}>
            {t("consult.remove")}
          </button>
        </div>
      ))}
      {drafts.map((d) => (
        <div key={d.key} className="dx-row">
          <span>
            <strong>{d.label}</strong> {d.code && <small className="muted">{d.code}</small>}
            {d.notifiable && <span className="tag tag-danger">{t("consult.notifiable")}</span>}
          </span>
          <div className="dx-controls">
            <Segmented
              name={t("consult.diagnoses")}
              value={d.certainty}
              onChange={(v) => update(d.key, { certainty: v })}
              options={[
                { value: "suspected", label: t("consult.suspected") },
                { value: "confirmed", label: t("consult.confirmed") },
              ]}
            />
            <label className="check">
              <input type="checkbox" checked={!!d.primary} onChange={(e) => update(d.key, { primary: e.target.checked })} />
              {t("consult.primary")}
            </label>
            <label className="check">
              <input type="checkbox" checked={!!d.chronic} onChange={(e) => update(d.key, { chronic: e.target.checked })} />
              {t("consult.chronic")}
            </label>
            <button type="button" className="link-button" onClick={() => setDrafts((list) => list.filter((x) => x.key !== d.key))}>
              {t("consult.remove")}
            </button>
          </div>
        </div>
      ))}
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("consult.searchDx")} aria-label={t("consult.searchDx")} />
      {q.trim().length >= 2 && (
        <ul className="plain-list">
          {results.map((e) => (
            <li key={e.code}>
              <button type="button" onClick={() => add({ code: e.code, label: e[locale], notifiable: e.notifiable })}>
                <span>
                  {e[locale]} <small className="muted">{e.code}</small>
                </span>
                {e.notifiable && <span className="tag tag-danger">!</span>}
              </button>
            </li>
          ))}
          <li>
            <button type="button" onClick={() => add({ code: null, label: q.trim() })}>
              <span>{t("consult.freeDx", { text: q.trim() })}</span>
            </button>
          </li>
        </ul>
      )}
    </fieldset>
  );
}

export function AllergyPanel({ patientId, allergies, onChange }: { patientId: string; allergies: Allergy[]; onChange: () => void }) {
  const { t } = useApp();
  const session = useSession();
  const [adding, setAdding] = useState(false);
  const [substance, setSubstance] = useState("");
  const [reaction, setReaction] = useState("");
  const [severity, setSeverity] = useState<Allergy["severity"]>("moderate");
  return (
    <section className={`panel ${allergies.length ? "allergy-alert" : ""}`}>
      <div className="row-between">
        <h2>{allergies.length ? t("allergy.banner", { list: allergies.map((a) => a.substance).join(", ") }) : t("allergy.none")}</h2>
        <button className="btn btn-quiet small" onClick={() => setAdding((x) => !x)}>
          + {t("allergy.add")}
        </button>
      </div>
      {allergies.map((a) => (
        <div key={a.id} className="dx-row">
          <span>
            <strong>{a.substance}</strong>
            <small className="block">{[t(`allergy.severity.${a.severity}` as MessageKey), a.reaction].filter(Boolean).join(" · ")}</small>
          </span>
          <button className="link-button" onClick={async () => (await removeAllergy(session, a.id), onChange())}>
            {t("consult.remove")}
          </button>
        </div>
      ))}
      {adding && (
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!substance.trim()) return;
            await addAllergy(session, patientId, { substance, reaction, severity });
            setSubstance("");
            setReaction("");
            setAdding(false);
            onChange();
          }}
        >
          <Field label={t("allergy.substance")}>
            <input value={substance} onChange={(e) => setSubstance(e.target.value)} maxLength={120} autoFocus />
          </Field>
          <Field label={t("allergy.reaction")} hint={t("common.optional")}>
            <input value={reaction} onChange={(e) => setReaction(e.target.value)} maxLength={200} />
          </Field>
          <Field label={t("allergy.severity")}>
            <Segmented
              name={t("allergy.severity")}
              value={severity}
              onChange={setSeverity}
              options={(["mild", "moderate", "severe"] as const).map((s) => ({ value: s, label: t(`allergy.severity.${s}`) }))}
            />
          </Field>
          <button className="btn btn-primary" disabled={!substance.trim()}>
            {t("allergy.add")}
          </button>
        </form>
      )}
    </section>
  );
}

export function PreviousConsultations({ patientId, excludeVisitId, fmtTime }: { patientId: string; excludeVisitId?: string; fmtTime: (s: string) => string }) {
  const { t, roster, dataVersion } = useApp();
  const session = useSession();
  const [notes, setNotes] = useState<ClinicalNote[] | null>(null);
  const [dx, setDx] = useState<Diagnosis[]>([]);
  useEffect(() => {
    void Promise.all([notesFor(session, patientId), diagnosesFor(patientId)]).then(([n, d]) => {
      setNotes(n.filter((x) => x.kind === "consultation" && x.visitId !== excludeVisitId));
      setDx(d.active);
    });
  }, [patientId, session, excludeVisitId, dataVersion]);
  if (!notes) return null;
  const who = (id: string) => roster.find((s) => s.id === id)?.name ?? "—";
  return (
    <section className="panel">
      <h2>{t("consult.previous")}</h2>
      {notes.length === 0 ? (
        <p className="muted">{t("consult.none")}</p>
      ) : (
        <ul className="plain-list consult-list">
          {notes.map((n) => (
            <li key={n.id}>
              <div>
                <strong>{fmtTime(n.createdAt)}</strong> <small className="muted">{who(n.createdBy)}</small>
                {dx.filter((d) => d.visitId && d.visitId === n.visitId).length > 0 && (
                  <div className="dx-chips">
                    {dx
                      .filter((d) => d.visitId === n.visitId)
                      .map((d) => (
                        <span key={d.id} className="tag">
                          {d.code ? `${d.code} · ` : ""}
                          {d.label}
                        </span>
                      ))}
                  </div>
                )}
                {n.assessment && <p className="prewrap">{n.assessment}</p>}
                {n.plan && <p className="prewrap muted">{n.plan}</p>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
