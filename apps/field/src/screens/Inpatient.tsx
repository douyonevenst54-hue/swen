import { ageInYears, type MewsLevel, dayOfStay, isCritical, localDay, type Admission, type ChartRow, type ClinicalNote, type DoseSlot, type MedAdminStatus, type MessageKey } from "@swen/core";
import QRCode from "qrcode";
import { useEffect, useMemo, useState } from "react";
import { Banner, Empty, Field, MewsBadge, Segmented, TopBar } from "../app/components";
import { go } from "../app/router";
import { useApp, useSession } from "../app/store";
import { addNote, allergiesFor, diagnosesFor, notesFor } from "../lib/clinical";
import type { AdmissionRow } from "../lib/db";
import { arrive, markMissed } from "../lib/appointments";
import {
  ADMIT_ROLES,
  admissionsFor,
  admitPatient,
  bedTaken,
  chartFor,
  currentAdmission,
  dischargeAdmission,
  getAdmission,
  inpatients,
  moveBed,
  recordCounterReferral,
  recordDose,
  WARD_ROLES,
  type DischargeInput,
} from "../lib/inpatient";
import { labFor, orderTests, type OrderInput } from "../lib/lab";
import { addPrescriptions, prescriptionsFor } from "../lib/prescriptions";
import { bookedOn, getPatient, listPatients, observationsFor, placePatient, updateVisit, type LocalPatient } from "../lib/repo";
import { LabOrderPicker, PatientLab } from "./Lab";
import { PrescriptionEditor, rxSummary, type RxDraft } from "./Prescribe";

type T = ReturnType<typeof useApp>["t"];
const fmtHour = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

function usePatient(id: string | null | undefined) {
  const session = useSession();
  const { dataVersion } = useApp();
  const [p, setP] = useState<LocalPatient | null>(null);
  useEffect(() => void (id ? getPatient(session, id).then(setP) : setP(null)), [id, session, dataVersion]);
  return p;
}

const who = (p: LocalPatient | null) => (p ? `${p.givenName} ${p.familyName}` : "…");

/** On the patient page: the stay in progress, or (for doctors) a button to admit. */
export function StayLink({ patient }: { patient: LocalPatient }) {
  const patientId = patient.id;
  const { t, dataVersion, changed } = useApp();
  const session = useSession();
  const [a, setA] = useState<AdmissionRow | null | undefined>(undefined);
  useEffect(() => void currentAdmission(patientId).then(setA), [patientId, dataVersion]);
  if (a === undefined) return null;
  if (a)
    return (
      <a className="btn btn-primary btn-lg stay-link" href={`#/stay/${a.id}`}>
        {t("stay.open", { ward: a.ward, bed: a.bed ?? "—", day: dayOfStay(a) })}
      </a>
    );
  return (
    <>
      {ADMIT_ROLES.has(session.staff.role) && (
        <a className="btn btn-quiet" href={`#/patient/${patientId}/admit`}>
          {t("stay.admit")}
        </a>
      )}
      {/* Patients put on a ward before stays were recorded: the plain discharge toggle. */}
      {patient.ward && !patient.dischargedAt && (
        <button
          className="btn btn-quiet"
          onClick={async () => {
            await placePatient(session, patientId, { discharged: true });
            changed();
          }}
        >
          {t("patients.discharge")}
        </button>
      )}
    </>
  );
}

/** Earlier stays on the patient page: summaries, referral letters, counter-referrals. */
export function PastStays({ patientId }: { patientId: string }) {
  const { t, dataVersion, fmtTime } = useApp();
  const [rows, setRows] = useState<AdmissionRow[]>([]);
  useEffect(() => void admissionsFor(patientId).then((r) => setRows(r.filter((a) => a.status !== "admitted"))), [patientId, dataVersion]);
  if (!rows.length) return null;
  return (
    <section className="panel">
      <h2>{t("stay.past")}</h2>
      <ul className="plain-list">
        {rows.map((a) => (
          <li key={a.id}>
            <a href={`#/stay/${a.id}/print`} className="row-between">
              <span>
                <strong>{a.reason}</strong>
                <small className="block muted">
                  {fmtTime(a.admittedAt)} → {a.dischargedAt ? fmtTime(a.dischargedAt) : "—"} · {a.ward}
                </small>
              </span>
              <span className="stack-tight end">
                <span className="tag">{t(`stay.status.${a.status}` as MessageKey)}</span>
                {a.status === "referred" && <span className={`tag ${a.counterReferral ? "tag-ok" : "tag-warn"}`}>{t(a.counterReferral ? "stay.counterIn" : "stay.counterWaiting")}</span>}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Admit: ward, bed, reason. */
export function AdmitScreen({ patientId, visitId }: { patientId: string; visitId: string | null }) {
  const { t, changed } = useApp();
  const session = useSession();
  const patient = usePatient(patientId);
  const [wards, setWards] = useState<string[]>([]);
  const [ward, setWard] = useState("");
  const [bed, setBed] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void listPatients(session, { includeDischarged: true }).then((ps) => setWards([...new Set(ps.map((p) => p.ward).filter(Boolean))].sort()));
    void diagnosesFor(patientId).then((d) => setReason((r) => r || d.active.map((x) => x.label).join(", ")));
  }, [session, patientId]);
  if (!ADMIT_ROLES.has(session.staff.role)) return <Empty>{t("stay.doctorsOnly")}</Empty>;
  return (
    <>
      <TopBar title={t("stay.admitTitle")} sub={who(patient)} backTo={`/patient/${patientId}`} />
      <main className="content narrow">
        <form
          className="stack panel"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!ward.trim() || !reason.trim()) return;
            setBusy(true);
            const a = await admitPatient(session, patientId, { ward, bed, reason, visitId });
            if (visitId) await updateVisit(session, visitId, { status: "done" });
            changed();
            go(`/stay/${a.id}`);
          }}
        >
          <Field label={t("patients.ward")}>
            <input list="wards" value={ward} onChange={(e) => setWard(e.target.value)} required maxLength={60} />
            <datalist id="wards">
              {wards.map((w) => (
                <option key={w} value={w} />
              ))}
            </datalist>
          </Field>
          <Field label={t("patients.bed")} hint={t("common.optional")}>
            <input value={bed} onChange={(e) => setBed(e.target.value)} maxLength={20} />
          </Field>
          <BedWarning ward={ward} bed={bed} />
          <Field label={t("stay.reason")}>
            <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} />
          </Field>
          <button className="btn btn-primary btn-lg" disabled={busy || !ward.trim() || !reason.trim()}>
            {t("stay.admit")}
          </button>
        </form>
      </main>
    </>
  );
}

const SLOT_CLASS: Record<string, string> = { given: "slot-given", refused: "slot-refused", held: "slot-held", not_available: "slot-held", due: "slot-due", late: "slot-late", upcoming: "slot-upcoming" };

/** The day's medication chart: one row per medicine, one button per dose time. */
function MedChart({ admission }: { admission: Admission }) {
  const { t, dataVersion, changed, roster } = useApp();
  const session = useSession();
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<ChartRow[]>([]);
  const [open, setOpen] = useState<{ row: ChartRow; slot: DoseSlot | null } | null>(null);
  const day = useMemo(() => new Date(Date.now() + offset * 86_400_000), [offset]);
  useEffect(() => {
    void chartFor(admission.patientId, admission, day).then(setRows);
    const timer = setInterval(() => void chartFor(admission.patientId, admission, day).then(setRows), 60_000);
    return () => clearInterval(timer);
  }, [admission, day, dataVersion]);
  const canChart = WARD_ROLES.has(session.staff.role);
  const name = (id: string) => roster.find((s) => s.id === id)?.name ?? "";
  return (
    <section className="panel med-chart">
      <div className="row-between">
        <h2>{t("mar.title")}</h2>
        <span className="row-tight">
          <button className="link-button" onClick={() => setOffset(offset - 1)} aria-label={t("mar.prevDay")}>
            ‹
          </button>
          <span>{offset === 0 ? t("mar.today") : localDay(day)}</span>
          <button className="link-button" disabled={offset >= 0} onClick={() => setOffset(offset + 1)} aria-label={t("mar.nextDay")}>
            ›
          </button>
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="muted">{t("mar.none")}</p>
      ) : (
        <ul className="plain-list">
          {rows.map((r) => (
            <li key={r.prescription.id} className="mar-row">
              <div>
                <strong>{r.prescription.drug}</strong>
                <small className="block muted">{rxSummary(t, r.prescription)}</small>
              </div>
              <div className="mar-slots">
                {r.slots.map((s) => (
                  <button
                    key={s.at}
                    type="button"
                    className={`slot ${SLOT_CLASS[s.state]}`}
                    disabled={!canChart || !!s.record}
                    title={s.record ? `${t(`mar.state.${s.state}` as MessageKey)} · ${name(s.record.createdBy)}${s.record.note ? ` · ${s.record.note}` : ""}` : undefined}
                    aria-label={`${r.prescription.drug} ${fmtHour(s.at)}: ${t(`mar.state.${s.state}` as MessageKey)}`}
                    onClick={() => setOpen({ row: r, slot: s })}
                  >
                    <span>{fmtHour(s.at)}</span>
                    <small>{t(`mar.state.${s.state}` as MessageKey)}</small>
                  </button>
                ))}
                {r.prn && canChart && offset === 0 && (
                  <button type="button" className="slot slot-upcoming" onClick={() => setOpen({ row: r, slot: null })}>
                    <span>+</span>
                    <small>{t("mar.giveNow")}</small>
                  </button>
                )}
              </div>
              {r.givenToday.length > 0 && (
                <small className="muted">
                  {t("mar.prnGiven")}: {r.givenToday.map((g) => `${fmtHour(g.createdAt)} (${t(`mar.state.${g.status}` as MessageKey)})`).join(", ")}
                </small>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && (
        <DoseSheet
          t={t}
          title={`${open.row.prescription.drug} · ${open.slot ? fmtHour(open.slot.at) : t("mar.giveNow")}`}
          onClose={() => setOpen(null)}
          onSave={async (status, note) => {
            await recordDose(session, open.row.prescription, open.slot?.at ?? null, status, note);
            setOpen(null);
            changed();
          }}
        />
      )}
    </section>
  );
}

function DoseSheet({ t, title, onClose, onSave }: { t: T; title: string; onClose: () => void; onSave: (s: MedAdminStatus, note: string) => Promise<void> }) {
  const [status, setStatus] = useState<MedAdminStatus>("given");
  const [note, setNote] = useState("");
  const needsNote = status !== "given";
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
      <form
        className="sheet-card"
        onSubmit={(e) => {
          e.preventDefault();
          if (!needsNote || note.trim()) void onSave(status, note);
        }}
      >
        <h2>{title}</h2>
        <Segmented
          name={t("mar.what")}
          value={status}
          onChange={setStatus}
          options={(["given", "refused", "held", "not_available"] as const).map((s) => ({ value: s, label: t(`mar.state.${s}` as MessageKey) }))}
        />
        <Field label={t("mar.note")} hint={needsNote ? t("mar.noteNeeded") : t("common.optional")}>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        </Field>
        <button className="btn btn-primary btn-lg" disabled={needsNote && !note.trim()}>
          {t("common.save")}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onClose}>
          {t("common.back")}
        </button>
      </form>
    </div>
  );
}

/** The doctor's daily round: how the patient is, the plan, new medicines and tests. */
function RoundForm({ admission, onSaved }: { admission: Admission; onSaved: () => void }) {
  const { t, changed } = useApp();
  const session = useSession();
  const [assessment, setAssessment] = useState("");
  const [plan, setPlan] = useState("");
  const [rx, setRx] = useState<RxDraft[]>([]);
  const [tests, setTests] = useState<OrderInput[]>([]);
  const [allergies, setAllergies] = useState<Awaited<ReturnType<typeof allergiesFor>>>([]);
  useEffect(() => void allergiesFor(admission.patientId).then(setAllergies), [admission.patientId]);
  const empty = !assessment.trim() && !plan.trim() && !rx.length && !tests.length;
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        if (empty) return;
        if (assessment.trim() || plan.trim()) await addNote(session, { patientId: admission.patientId, visitId: admission.visitId ?? null, kind: "progress", assessment, plan });
        await addPrescriptions(session, admission.patientId, admission.visitId ?? null, rx);
        await orderTests(session, admission.patientId, admission.visitId ?? null, tests);
        setAssessment("");
        setPlan("");
        setRx([]);
        setTests([]);
        changed();
        onSaved();
      }}
    >
      <Field label={t("round.assessment")}>
        <textarea rows={3} value={assessment} onChange={(e) => setAssessment(e.target.value)} maxLength={3000} />
      </Field>
      <Field label={t("round.plan")}>
        <textarea rows={3} value={plan} onChange={(e) => setPlan(e.target.value)} maxLength={5000} />
      </Field>
      <PrescriptionEditor drafts={rx} setDrafts={setRx} allergies={allergies} />
      <LabOrderPicker picked={tests} setPicked={setTests} />
      <button className="btn btn-primary" disabled={empty}>
        {t("round.save")}
      </button>
    </form>
  );
}

function NursingForm({ patientId, visitId }: { patientId: string; visitId: string | null }) {
  const { t, changed } = useApp();
  const session = useSession();
  const [text, setText] = useState("");
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim()) return;
        await addNote(session, { patientId, visitId, kind: "nursing", assessment: text });
        setText("");
        changed();
      }}
    >
      <Field label={t("nursing.note")} hint={t("nursing.hint")}>
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={3000} />
      </Field>
      <button className="btn btn-primary" disabled={!text.trim()}>
        {t("nursing.save")}
      </button>
    </form>
  );
}

function NotesList({ notes }: { notes: ClinicalNote[] }) {
  const { t, fmtTime, roster } = useApp();
  if (!notes.length) return <p className="muted">{t("common.none")}</p>;
  return (
    <ul className="timeline">
      {notes.map((n) => (
        <li key={n.id}>
          <small className="muted">
            {fmtTime(n.createdAt)} · {roster.find((s) => s.id === n.createdBy)?.name ?? ""}
          </small>
          {n.assessment && <div className="pre">{n.assessment}</div>}
          {n.plan && (
            <div className="pre">
              <strong>{t("round.plan")}:</strong> {n.plan}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The inpatient file: chart, rounds, nursing notes, tests, bed move, discharge. */
export function StayView({ admissionId }: { admissionId: string }) {
  const { t, dataVersion, changed, fmtTime, roster } = useApp();
  const session = useSession();
  const [a, setA] = useState<AdmissionRow | null | undefined>(undefined);
  const [notes, setNotes] = useState<ClinicalNote[]>([]);
  const [allergies, setAllergies] = useState<string[]>([]);
  const [latest, setLatest] = useState<Awaited<ReturnType<typeof observationsFor>>[number] | null>(null);
  const [moving, setMoving] = useState(false);
  const [bedWard, setBedWard] = useState({ ward: "", bed: "" });
  const patient = usePatient(a?.patientId);
  useEffect(() => {
    void getAdmission(admissionId).then(async (x) => {
      setA(x);
      if (!x) return;
      setNotes((await notesFor(session, x.patientId)).filter((n) => Date.parse(n.createdAt) >= Date.parse(x.admittedAt) - 3_600_000));
      setAllergies((await allergiesFor(x.patientId)).map((al) => al.substance));
      setLatest((await observationsFor(x.patientId)).filter((o) => !o.supersedesId)[0] ?? null);
    });
  }, [admissionId, session, dataVersion]);
  if (a === undefined) return null;
  if (a === null) return <Empty>{t("stay.notFound")}</Empty>;
  if (a.status !== "admitted") {
    go(`/stay/${a.id}/print`);
    return null;
  }
  const isDoctor = ADMIT_ROLES.has(session.staff.role);
  const age = patient ? ageInYears(patient.birthYear) : null;
  return (
    <>
      <TopBar
        title={who(patient)}
        sub={[a.ward, a.bed ? t("stay.bed", { bed: a.bed }) : null, t("stay.day", { n: dayOfStay(a) }), age != null ? t("patients.age", { n: age }) : null].filter(Boolean).join(" · ")}
        backTo={`/patient/${a.patientId}`}
      />
      <main className="content narrow">
        {allergies.length > 0 && <Banner tone="danger">{t("allergy.banner", { list: allergies.join(", ") })}</Banner>}
        <section className="panel">
          <div className="row-between">
            <span>
              <strong>{a.reason}</strong>
              <small className="block muted">{t("stay.admittedBy", { when: fmtTime(a.admittedAt), name: roster.find((x) => x.id === a.admittedBy)?.name ?? "" })}</small>
            </span>
            {latest && <MewsBadge total={latest.mewsTotal} level={latest.mewsLevel as MewsLevel} />}
          </div>
          <div className="action-row">
            <a className="btn btn-quiet" href={`#/patient/${a.patientId}/vitals`}>
              {t("vitals.record")}
            </a>
            <button className="btn btn-quiet" onClick={() => (setBedWard({ ward: a.ward, bed: a.bed ?? "" }), setMoving(true))}>
              {t("stay.moveBed")}
            </button>
            {isDoctor && (
              <a className="btn btn-primary" href={`#/stay/${a.id}/discharge`}>
                {t("stay.discharge")}
              </a>
            )}
          </div>
          {moving && (
            <form
              className="grid-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!bedWard.ward.trim()) return;
                await moveBed(session, a.id, bedWard.ward, bedWard.bed);
                setMoving(false);
                changed();
              }}
            >
              <Field label={t("patients.ward")}>
                <input value={bedWard.ward} onChange={(e) => setBedWard({ ...bedWard, ward: e.target.value })} maxLength={60} />
              </Field>
              <Field label={t("patients.bed")}>
                <input value={bedWard.bed} onChange={(e) => setBedWard({ ...bedWard, bed: e.target.value })} maxLength={20} />
              </Field>
              <BedWarning ward={bedWard.ward} bed={bedWard.bed} except={a.id} />
              <button className="btn btn-primary">{t("common.save")}</button>
            </form>
          )}
        </section>
        <MedChart admission={a} />
        {isDoctor && (
          <section className="panel">
            <h2>{t("round.title")}</h2>
            <RoundForm admission={a} onSaved={() => undefined} />
          </section>
        )}
        <section className="panel">
          <h2>{t("round.notes")}</h2>
          <NotesList notes={notes.filter((n) => n.kind === "progress" || n.kind === "consultation")} />
        </section>
        <section className="panel">
          <h2>{t("nursing.title")}</h2>
          {WARD_ROLES.has(session.staff.role) && <NursingForm patientId={a.patientId} visitId={a.visitId ?? null} />}
          <NotesList notes={notes.filter((n) => n.kind === "nursing")} />
        </section>
        <PatientLab patientId={a.patientId} />
      </main>
    </>
  );
}

/** Discharge home, referral, or leaving against advice. */
export function DischargeScreen({ admissionId }: { admissionId: string }) {
  const { t, changed } = useApp();
  const session = useSession();
  const [a, setA] = useState<AdmissionRow | null>(null);
  const patient = usePatient(a?.patientId);
  const [f, setF] = useState<DischargeInput>({ status: "discharged", condition: "improved", referUrgency: "routine" });
  const [followDate, setFollowDate] = useState("");
  const [followTime, setFollowTime] = useState("09:00");
  useEffect(() => {
    void getAdmission(admissionId).then(async (x) => {
      setA(x);
      if (!x) return;
      const [dx, rx] = await Promise.all([diagnosesFor(x.patientId), prescriptionsFor(x.patientId)]);
      setF((cur) => ({
        ...cur,
        dischargeDiagnosis: cur.dischargeDiagnosis ?? dx.active.map((d) => d.label).join(", "),
        dischargeMeds: cur.dischargeMeds ?? rx.filter((p) => p.state !== "cancelled" && Date.parse(p.createdAt) >= Date.parse(x.admittedAt) - 6 * 3_600_000).map((p) => `${p.drug}: ${rxSummary(t, p)}`).join("\n"),
      }));
    });
  }, [admissionId, t]);
  if (!a) return null;
  if (!ADMIT_ROLES.has(session.staff.role)) return <Empty>{t("stay.doctorsOnly")}</Empty>;
  const set = (c: Partial<DischargeInput>) => setF({ ...f, ...c });
  const ok = f.status !== "referred" || !!f.referTo?.trim();
  return (
    <>
      <TopBar title={t("stay.discharge")} sub={who(patient)} backTo={`/stay/${a.id}`} />
      <main className="content narrow">
        <form
          className="stack panel"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!ok) return;
            const followUpAt = followDate ? new Date(`${followDate}T${followTime || "09:00"}`).toISOString() : null;
            const done = await dischargeAdmission(session, a.id, { ...f, followUpAt });
            if (!done) return;
            changed();
            go(`/stay/${a.id}/print`);
          }}
        >
          <Segmented
            name={t("stay.outcome")}
            value={f.status}
            onChange={(status) => set({ status })}
            options={(["discharged", "referred", "left"] as const).map((s) => ({ value: s, label: t(`stay.status.${s}` as MessageKey) }))}
          />
          {f.status !== "left" && (
            <Segmented
              name={t("stay.condition")}
              value={f.condition ?? null}
              onChange={(condition) => set({ condition })}
              options={(["improved", "unchanged", "worse"] as const).map((s) => ({ value: s, label: t(`stay.cond.${s}` as MessageKey) }))}
            />
          )}
          {f.status === "referred" && (
            <>
              <Field label={t("refer.to")}>
                <input value={f.referTo ?? ""} onChange={(e) => set({ referTo: e.target.value })} maxLength={200} required />
              </Field>
              <Field label={t("refer.reason")}>
                <textarea rows={2} value={f.referReason ?? ""} onChange={(e) => set({ referReason: e.target.value })} maxLength={1000} />
              </Field>
              <Segmented
                name={t("refer.urgency")}
                value={f.referUrgency ?? "routine"}
                onChange={(referUrgency) => set({ referUrgency })}
                options={(["routine", "urgent", "emergency"] as const).map((s) => ({ value: s, label: t(`refer.urg.${s}` as MessageKey) }))}
              />
            </>
          )}
          <Field label={t("stay.dischargeDx")}>
            <input value={f.dischargeDiagnosis ?? ""} onChange={(e) => set({ dischargeDiagnosis: e.target.value })} maxLength={500} />
          </Field>
          <Field label={t("stay.summary")}>
            <textarea rows={4} value={f.summary ?? ""} onChange={(e) => set({ summary: e.target.value })} maxLength={5000} />
          </Field>
          <Field label={t("stay.meds")}>
            <textarea rows={3} value={f.dischargeMeds ?? ""} onChange={(e) => set({ dischargeMeds: e.target.value })} maxLength={2000} />
          </Field>
          <Field label={t("stay.instructions")} hint={t("common.optional")}>
            <textarea rows={2} value={f.instructions ?? ""} onChange={(e) => set({ instructions: e.target.value })} maxLength={2000} />
          </Field>
          {f.status === "discharged" && (
            <div className="grid-2">
              <Field label={t("stay.followUp")} hint={t("common.optional")}>
                <input type="date" value={followDate} min={localDay(new Date())} onChange={(e) => setFollowDate(e.target.value)} />
              </Field>
              <Field label={t("stay.followUpTime")}>
                <input type="time" value={followTime} onChange={(e) => setFollowTime(e.target.value)} />
              </Field>
            </div>
          )}
          <button className="btn btn-primary btn-lg" disabled={!ok}>
            {t(f.status === "referred" ? "refer.save" : "stay.dischargeSave")}
          </button>
        </form>
      </main>
    </>
  );
}

/** Discharge summary, or referral letter with its QR code; counter-referral when it comes back. */
export function StayPrint({ admissionId }: { admissionId: string }) {
  const { t, device, fmtTime, roster, dataVersion, changed } = useApp();
  const session = useSession();
  const [a, setA] = useState<AdmissionRow | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [counter, setCounter] = useState("");
  const [labs, setLabs] = useState<Awaited<ReturnType<typeof labFor>>>([]);
  const patient = usePatient(a?.patientId);
  useEffect(() => void getAdmission(admissionId).then(setA), [admissionId, dataVersion]);
  useEffect(() => {
    if (!a) return;
    void labFor(a.patientId).then((l) => setLabs(l.filter((o) => o.result && Date.parse(o.createdAt) >= Date.parse(a.admittedAt) - 6 * 3_600_000)));
    if (a.status === "referred") void QRCode.toDataURL(`SWEN|REF|${device?.facility.name ?? ""}|${patient?.number ?? ""}|${a.id}`, { margin: 1, width: 160 }).then(setQr);
  }, [a, device, patient]);
  if (!a) return null;
  const name = (id?: string | null) => (id ? (roster.find((s) => s.id === id)?.name ?? "") : "");
  const referral = a.status === "referred";
  const age = patient ? ageInYears(patient.birthYear) : null;
  return (
    <>
      <TopBar
        title={t(referral ? "refer.letter" : "stay.summaryTitle")}
        backTo={`/patient/${a.patientId}`}
        actions={
          <button className="btn btn-primary" onClick={() => window.print()}>
            {t("receipt.print")}
          </button>
        }
      />
      <main className="content narrow">
        <article className="receipt stay-print">
          <header>
            <strong>{device?.facility.name}</strong>
            <span>{t(referral ? "refer.letter" : "stay.summaryTitle")}</span>
            {referral && a.referUrgency && a.referUrgency !== "routine" && <strong className="text-danger">{t(`refer.urg.${a.referUrgency}` as MessageKey)}</strong>}
          </header>
          {referral && (
            <div className="refer-head">
              <p>
                <strong>{t("refer.to")}:</strong> {a.referTo}
              </p>
              {qr && <img src={qr} alt={t("refer.qr")} width={120} height={120} />}
            </div>
          )}
          <p>
            <strong>{who(patient)}</strong>
            <br />
            {[patient?.number, age != null ? t("patients.age", { n: age }) : null, patient ? t(`patients.sex.${patient.sex}` as MessageKey) : null].filter(Boolean).join(" · ")}
          </p>
          <dl className="facts">
            <dt>{t("stay.admitted")}</dt>
            <dd>
              {fmtTime(a.admittedAt)} · {a.ward}
            </dd>
            <dt>{t("stay.reason")}</dt>
            <dd>{a.reason}</dd>
            {a.dischargedAt && (
              <>
                <dt>{t(`stay.status.${a.status}` as MessageKey)}</dt>
                <dd>
                  {fmtTime(a.dischargedAt)}
                  {a.condition ? ` · ${t(`stay.cond.${a.condition}` as MessageKey)}` : ""}
                </dd>
              </>
            )}
            {a.dischargeDiagnosis && (
              <>
                <dt>{t("stay.dischargeDx")}</dt>
                <dd>{a.dischargeDiagnosis}</dd>
              </>
            )}
            {referral && a.referReason && (
              <>
                <dt>{t("refer.reason")}</dt>
                <dd className="pre">{a.referReason}</dd>
              </>
            )}
            {a.summary && (
              <>
                <dt>{t("stay.summary")}</dt>
                <dd className="pre">{a.summary}</dd>
              </>
            )}
            {labs.length > 0 && (
              <>
                <dt>{t("lab.results")}</dt>
                <dd>{labs.map((l) => `${l.label}: ${l.result!.value}${l.result!.unit ? ` ${l.result!.unit}` : ""}${isCritical(l.result!.flag) ? " (!)" : ""}`).join(" · ")}</dd>
              </>
            )}
            {a.dischargeMeds && (
              <>
                <dt>{t("stay.meds")}</dt>
                <dd className="pre">{a.dischargeMeds}</dd>
              </>
            )}
            {a.instructions && (
              <>
                <dt>{t("stay.instructions")}</dt>
                <dd className="pre">{a.instructions}</dd>
              </>
            )}
            {a.followUpAt && (
              <>
                <dt>{t("stay.followUp")}</dt>
                <dd>{fmtTime(a.followUpAt)}</dd>
              </>
            )}
          </dl>
          <footer>
            {name(a.dischargedBy)}
            <br />
            ____________________
          </footer>
          {referral && (
            <section className="counter-slip">
              <h3>{t("refer.counterTitle")}</h3>
              <p className="small">{t("refer.counterAsk")}</p>
              <div className="lines" />
            </section>
          )}
        </article>
        {referral && (
          <section className="panel no-print">
            <h2>{t("refer.counterTitle")}</h2>
            {a.counterReferral ? (
              <>
                <p className="pre">{a.counterReferral}</p>
                <small className="muted">{a.counterReferralAt ? fmtTime(a.counterReferralAt) : ""}</small>
              </>
            ) : WARD_ROLES.has(session.staff.role) ? (
              <form
                className="stack"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!counter.trim()) return;
                  await recordCounterReferral(session, a.id, counter);
                  setCounter("");
                  changed();
                }}
              >
                <Field label={t("refer.counterText")}>
                  <textarea rows={3} value={counter} onChange={(e) => setCounter(e.target.value)} maxLength={3000} />
                </Field>
                <button className="btn btn-primary" disabled={!counter.trim()}>
                  {t("common.save")}
                </button>
              </form>
            ) : (
              <p className="muted">{t("stay.counterWaiting")}</p>
            )}
          </section>
        )}
      </main>
    </>
  );
}

/** Shift handover for a ward: each admitted patient, what to watch, what is late. */
export function Handover({ ward }: { ward: string | null }) {
  const { t, dataVersion, device } = useApp();
  const session = useSession();
  const [rows, setRows] = useState<
    { p: LocalPatient | null; s: Awaited<ReturnType<typeof inpatients>>[number]; mews: { total: number | null; level: string | null } | null; lastNursing: ClinicalNote | null }[] | null
  >(null);
  useEffect(() => {
    void (async () => {
      const list = (await inpatients()).filter((s) => !ward || s.admission.ward === ward);
      const out = await Promise.all(
        list.map(async (s) => {
          const [p, obs, notes] = await Promise.all([getPatient(session, s.admission.patientId), observationsFor(s.admission.patientId), notesFor(session, s.admission.patientId)]);
          const o = obs.filter((x) => !x.supersedesId)[0];
          return { p, s, mews: o ? { total: o.mewsTotal ?? null, level: o.mewsLevel ?? null } : null, lastNursing: notes.find((n) => n.kind === "nursing") ?? null };
        }),
      );
      setRows(out.sort((x, y) => (x.s.admission.bed ?? "").localeCompare(y.s.admission.bed ?? "", undefined, { numeric: true })));
    })();
  }, [ward, session, dataVersion]);
  return (
    <>
      <TopBar
        title={t("handover.title")}
        sub={[device?.facility.name, ward || t("ward.all")].filter(Boolean).join(" · ")}
        backTo="/ward"
        actions={
          <button className="btn btn-primary" onClick={() => window.print()}>
            {t("receipt.print")}
          </button>
        }
      />
      <main className="content">
        {rows === null ? null : rows.length === 0 ? (
          <Empty>{t("handover.none")}</Empty>
        ) : (
          <table className="handover">
            <thead>
              <tr>
                <th>{t("patients.bed")}</th>
                <th>{t("handover.patient")}</th>
                <th>{t("stay.reason")}</th>
                <th>MEWS</th>
                <th>{t("handover.watch")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ p, s, mews, lastNursing }) => (
                <tr key={s.admission.id}>
                  <td>{s.admission.bed ?? "—"}</td>
                  <td>
                    <a href={`#/stay/${s.admission.id}`}>{who(p)}</a>
                    <small className="block muted">
                      {[p && ageInYears(p.birthYear) != null ? t("patients.age", { n: ageInYears(p.birthYear)! }) : null, t("stay.day", { n: s.day })].filter(Boolean).join(" · ")}
                    </small>
                  </td>
                  <td>{s.admission.reason}</td>
                  <td>{mews ? <MewsBadge total={mews.total} level={mews.level as MewsLevel} /> : "—"}</td>
                  <td>
                    {s.lateDoses > 0 && <span className="tag tag-danger">{t("handover.lateDoses", { n: s.lateDoses })}</span>}
                    {s.pendingLabs > 0 && <span className="tag">{t("lab.tagPending", { n: s.pendingLabs })}</span>}
                    {lastNursing?.assessment && <small className="block">{lastNursing.assessment}</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </main>
    </>
  );
}

/** Appointments today on the queue screen: mark the patient as arrived. */
export function AppointmentsToday() {
  const { t, dataVersion, changed } = useApp();
  const session = useSession();
  const [rows, setRows] = useState<{ v: Awaited<ReturnType<typeof bookedOn>>[number]; p: LocalPatient | null }[]>([]);
  useEffect(() => {
    void bookedOn(localDay(new Date())).then(async (vs) => setRows(await Promise.all(vs.map(async (v) => ({ v, p: await getPatient(session, v.patientId) })))));
  }, [session, dataVersion]);
  if (!rows.length) return null;
  return (
    <section className="queue-group">
      <h2 className="row-between">
        <span>
          {t("appt.today")} <span className="muted">({rows.length})</span>
        </span>
        <a className="link-button" href="#/appointments">
          {t("appt.all")}
        </a>
      </h2>
      <ul className="queue-list">
        {rows.map(({ v, p }) => (
          <li key={v.id} className="queue-row">
            <a href={`#/patient/${v.patientId}`} className="queue-main">
              <span className="tri-chip tri-none">{fmtHour(v.scheduledFor!)}</span>
              <span>
                <strong>{who(p)}</strong>
                <small>{[v.service, v.note].filter(Boolean).join(" · ")}</small>
              </span>
            </a>
            <div className="queue-actions">
              <button
                className="btn btn-primary small"
                onClick={async () => {
                  await arrive(session, v);
                  changed();
                }}
              >
                {t("appt.arrived")}
              </button>
              {Date.parse(v.scheduledFor!) < Date.now() - 60 * 60_000 && (
                <button
                  className="btn btn-quiet small"
                  onClick={async () => {
                    await markMissed(session, v.id);
                    changed();
                  }}
                >
                  {t("appt.missed")}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "Bed 4 already has a patient" — a warning, not a block (beds are sometimes shared). */
function BedWarning({ ward, bed, except }: { ward: string; bed: string; except?: string }) {
  const { t } = useApp();
  const session = useSession();
  const [who, setWho] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      void bedTaken(ward, bed, except).then(async (a) => setWho(a ? ((p) => (p ? `${p.givenName} ${p.familyName}` : "?"))(await getPatient(session, a.patientId)) : null));
    }, 200);
    return () => clearTimeout(timer);
  }, [ward, bed, except, session]);
  return who ? <Banner tone="warn">{t("stay.bedTaken", { bed, name: who })}</Banner> : null;
}
