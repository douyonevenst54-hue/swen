import { ageInYears, DASHBOARD_ACTOR_ID, effectiveObservations, type MessageKey, type MewsLevel } from "@swen/core";
import { useEffect, useMemo, useState } from "react";
import { Banner, Empty, MewsBadge, MewsPanel, TopBar } from "../app/components";
import { go } from "../app/router";
import { useApp, useSession } from "../app/store";
import type { EscalationRow, ObservationRow } from "../lib/db";
import type { VisitRow } from "../lib/db";
import { billFor, canHandleMoney } from "../lib/billing";
import { allergiesFor, CLINICAL_ROLES, diagnosesFor, DOCTOR_ROLES } from "../lib/clinical";
import { AllergyPanel, PreviousConsultations } from "./Consult";
import { PatientMedicines } from "./PatientMedicines";
import { PatientCases } from "./Surveillance";
import { PatientLab } from "./Lab";
import { PastStays, StayLink } from "./Inpatient";
import { LegalPanel } from "./Legal";
import { PatientAppointments } from "./Appointments";
import { InsurancePanel } from "./Insurance";
import { isRestricted, LEGAL_ROLES } from "../lib/legal";
import type { Allergy, Diagnosis } from "@swen/core";
import { formatHtg } from "@swen/core";
import { escalationsFor, getPatient, listEquipment, observationsFor, openVisitFor, scoreFor, type LocalPatient } from "../lib/repo";

const v = (n: number | null | undefined, digits = 0) => (n == null ? "—" : n.toFixed(digits));

export function PatientView({ id }: { id: string }) {
  const { t, fmtTime, fmtRelative, mews, dataVersion, roster, changed } = useApp();
  const session = useSession();
  const [patient, setPatient] = useState<LocalPatient | null | undefined>(undefined);
  const [obs, setObs] = useState<ObservationRow[]>([]);
  const [esc, setEsc] = useState<EscalationRow[]>([]);
  const [equipment, setEquipment] = useState<Map<string, { code: string }>>(new Map());
  const [visit, setVisit] = useState<VisitRow | undefined>(undefined);
  const money = canHandleMoney(session.staff.role);
  // A restricted medico-legal file: only doctors, nurses and supervisors see clinical details.
  const [restricted, setRestricted] = useState(false);
  useEffect(() => void isRestricted(id).then(setRestricted), [id, dataVersion]);
  const hidden = restricted && !LEGAL_ROLES.has(session.staff.role);
  const clinical = CLINICAL_ROLES.has(session.staff.role) && !hidden;
  const [allergies, setAllergies] = useState<Allergy[]>([]);
  const [problems, setProblems] = useState<Diagnosis[]>([]);
  useEffect(() => {
    if (!clinical) return;
    void Promise.all([allergiesFor(id), diagnosesFor(id)]).then(([a, d]) => {
      setAllergies(a);
      setProblems(d.problems);
    });
  }, [id, clinical, dataVersion]);
  const [balance, setBalance] = useState<number | null>(null);
  useEffect(() => {
    // Amounts are shown only to the cash desk; clinicians never see money.
    if (money) void billFor(id).then((b) => setBalance(b.summary.balance));
  }, [id, money, dataVersion]);

  useEffect(() => {
    void Promise.all([getPatient(session, id), observationsFor(id), escalationsFor(id), listEquipment(), openVisitFor(id)]).then(([p, o, e, eq, v]) => {
      setPatient(p);
      setObs(o);
      setEsc(e);
      setEquipment(new Map(eq.map((x) => [x.id, x])));
      setVisit(v);
    });
  }, [id, session, dataVersion]);

  const effective = useMemo(() => effectiveObservations(obs), [obs]);
  const superseded = useMemo(() => new Set(obs.map((o) => o.supersedesId).filter(Boolean)), [obs]);
  const latest = effective[0];
  const latestResult = patient && latest ? scoreFor(patient, latest, mews, new Date(latest.recordedAt)) : null;
  const latestAcked = latest ? esc.some((e) => e.observationId === latest.id) : false;
  const who = (by: string) => (by === DASHBOARD_ACTOR_ID ? "Admin" : (roster.find((s) => s.id === by)?.name ?? "—"));

  if (patient === undefined) return <TopBar title="…" backTo="/" />;
  if (patient === null)
    return (
      <>
        <TopBar title={t("patients.title")} backTo="/" />
        <Empty>{t("patients.notFound")}</Empty>
      </>
    );

  const age = ageInYears(patient.birthYear);
  const sub = [patient.number, patient.ward || null, patient.bed ? `${t("patients.bed")} ${patient.bed}` : null, age != null ? t("patients.age", { n: age }) : null, t(`patients.sex.${patient.sex}` as MessageKey), patient.isPregnant ? t("patients.pregnant") : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <TopBar
        title={`${patient.givenName} ${patient.familyName}`}
        sub={sub}
        backTo="/"
        actions={
          <button className="btn btn-quiet" onClick={() => go(`/patient/${id}/edit`)}>
            {t("common.edit")}
          </button>
        }
      />
      <main className="content">
        <LegalPanel patient={patient} />
        {hidden && <Banner tone="warn">{t("ml.hiddenForRole")}</Banner>}
        {patient.dischargedAt && <Banner tone="info">{t("patients.discharged")} · {fmtTime(patient.dischargedAt)}</Banner>}
        {clinical && <AllergyPanel patientId={patient.id} allergies={allergies} onChange={changed} />}
        {clinical && problems.length > 0 && (
          <Banner tone="info">
            {t("problems.title")}: {problems.map((d) => d.label).join(", ")}
          </Banner>
        )}
        {visit ? (
          <Banner
            tone="info"
            action={
              visit.status === "waiting" ? (
                <button className="btn btn-primary" onClick={() => go(`/visit/${visit.id}/triage`)}>
                  {t("queue.triage")}
                </button>
              ) : DOCTOR_ROLES.has(session.staff.role) && (visit.status === "triaged" || visit.status === "consulting") ? (
                <button className="btn btn-primary" onClick={() => go(`/visit/${visit.id}/consult`)}>
                  {t("consult.open")}
                </button>
              ) : undefined
            }
          >
            {t(`visit.status.${visit.status}` as MessageKey)} · {visit.service}
            {visit.chiefComplaint ? ` · ${visit.chiefComplaint}` : ""}
          </Banner>
        ) : (
          !patient.ward && (
            <button className="btn btn-quiet" onClick={() => go(`/queue?checkin=${patient.id}`)}>
              {t("checkin.title")}
            </button>
          )
        )}
        {money && (
          <a className="btn btn-quiet" href={`#/patient/${patient.id}/bill`}>
            {t("bill.open")}
            {balance ? ` · ${formatHtg(balance)}` : ""}
          </a>
        )}
        <IdentityPanel p={patient} />

        {latestResult && latest ? (
          <>
            <MewsPanel result={latestResult} cfg={mews} />
            <p className="muted small pad-x">
              {fmtRelative(latest.recordedAt)} · {t("vitals.by", { name: who(latest.recordedBy) })}
            </p>
            {latestResult.level !== "low" && !latestAcked && (
              <Banner tone="danger" action={<button className="btn btn-danger" onClick={() => go(`/escalate/${latest.id}`)}>{t("escalation.record")}</button>}>
                {t("escalation.pending")}
              </Banner>
            )}
          </>
        ) : (
          <Banner tone="warn">{t("patients.noVitals")}</Banner>
        )}

        <div className="action-row">
          <button className="btn btn-primary btn-lg" onClick={() => go(`/patient/${id}/vitals`)}>
            {t("vitals.record")}
          </button>
          <StayLink patient={patient} />
        </div>

        {effective.length >= 2 && (
          <section className="panel">
            <h2>{t("vitals.trend")}</h2>
            <Trend points={[...effective].reverse().map((o) => ({ t: Date.parse(o.recordedAt), v: o.mewsTotal ?? 0, level: (o.mewsLevel ?? "low") as MewsLevel }))} medium={mews.levels.medium} high={mews.levels.high} />
          </section>
        )}

        {patient.notes && (
          <section className="panel">
            <h2>{t("patients.notes")}</h2>
            <p className="prewrap">{patient.notes}</p>
          </section>
        )}

        {!hidden && <PatientLab patientId={patient.id} />}
        {!hidden && <PastStays patientId={patient.id} />}
        <PatientAppointments patientId={patient.id} />
        <InsurancePanel patientId={patient.id} />
        {clinical && <PatientCases patientId={patient.id} />}
        {clinical && <PatientMedicines patientId={patient.id} />}
        {clinical && <PreviousConsultations patientId={patient.id} fmtTime={fmtTime} />}

        <section className="panel">
          <h2>{t("vitals.history")}</h2>
          {obs.length === 0 ? (
            <p className="muted">{t("patients.noVitals")}</p>
          ) : (
            <ul className="obs-list">
              {obs.map((o) => {
                const isOld = superseded.has(o.id);
                const actions = esc.filter((e) => e.observationId === o.id);
                return (
                  <li key={o.id} className={isOld ? "superseded" : ""}>
                    <div className="obs-head">
                      <MewsBadge total={o.mewsTotal} level={o.mewsLevel as MewsLevel} />
                      <span>
                        <strong>{fmtTime(o.recordedAt)}</strong>
                        <small>
                          {t("vitals.by", { name: who(o.recordedBy) })}
                          {o.supersedesId ? ` · ${t("vitals.corrected")}` : ""}
                          {o.dirty === 1 ? " · ↻" : ""}
                        </small>
                      </span>
                      {!isOld && (
                        <button className="btn btn-quiet small" onClick={() => go(`/patient/${id}/vitals?correct=${o.id}`)}>
                          {t("vitals.correct")}
                        </button>
                      )}
                    </div>
                    <dl className="vitals-grid">
                      <div><dt>{t("vitals.rr")}</dt><dd>{v(o.rr)}</dd></div>
                      <div><dt>{t("vitals.hr")}</dt><dd>{v(o.hr)}{o.sources?.hr === "ble" ? " ᛒ" : ""}</dd></div>
                      <div><dt>{t("vitals.bp.unit")}</dt><dd>{v(o.sbp)}/{v(o.dbp)}</dd></div>
                      <div><dt>{t("vitals.tempC")}</dt><dd>{v(o.tempC, 1)}</dd></div>
                      <div><dt>SpO₂</dt><dd>{v(o.spo2)}</dd></div>
                      <div><dt>AVPU</dt><dd>{o.avpu ?? "—"}</dd></div>
                    </dl>
                    <p className="small muted trace-line">
                      {o.patientScanned ? `✓ ${t("dash.scanned")}` : t("dash.notScanned")}
                      {Object.keys(o.equipment ?? {}).length > 0 && ` · ${[...new Set(Object.values(o.equipment ?? {}))].map((id) => equipment.get(id)?.code ?? "?").join(", ")}`}
                    </p>
                    {o.note && <p className="small prewrap">{o.note}</p>}
                    {actions.map((a) => (
                      <p key={a.id} className="small esc-line">
                        ✓ {t(`escalation.action.${a.action}` as MessageKey)} — {who(a.by)}, {fmtTime(a.at)}
                        {a.note ? ` — ${a.note}` : ""}
                      </p>
                    ))}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>
    </>
  );
}

function IdentityPanel({ p }: { p: LocalPatient }) {
  const { t } = useApp();
  const rows: [MessageKey, string | null | undefined][] = [
    ["patients.otherNames", p.otherNames],
    ["patients.phone", p.phone],
    ["patients.commune", [p.commune, p.address].filter(Boolean).join(" · ")],
    ["patients.motherName", p.motherName],
    ["patients.nationalId", p.nationalId],
    ["patients.emergency", [p.emergencyName, p.emergencyRelation, p.emergencyPhone].filter(Boolean).join(" · ")],
  ];
  const shown = rows.filter(([, v]) => v);
  if (!shown.length) return null;
  return (
    <section className="panel">
      <dl className="identity-grid">
        {shown.map(([k, v]) => (
          <div key={k}>
            <dt>{t(k)}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Trend({ points, medium, high }: { points: { t: number; v: number; level: MewsLevel }[]; medium: number; high: number }) {
  const W = 600;
  const H = 140;
  const pad = 18;
  const maxV = Math.max(high + 2, ...points.map((p) => p.v));
  const t0 = points[0]!.t;
  const t1 = points[points.length - 1]!.t;
  const x = (t: number) => pad + ((t - t0) / Math.max(1, t1 - t0)) * (W - 2 * pad);
  const y = (val: number) => H - pad - (val / maxV) * (H - 2 * pad);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="trend" role="img" aria-label="MEWS">
      <rect x={pad} y={y(maxV)} width={W - 2 * pad} height={y(high - 0.5) - y(maxV)} className="band-high" />
      <rect x={pad} y={y(high - 0.5)} width={W - 2 * pad} height={y(medium - 0.5) - y(high - 0.5)} className="band-medium" />
      <polyline points={points.map((p) => `${x(p.t)},${y(p.v)}`).join(" ")} className="trend-line" />
      {points.map((p, i) => (
        <circle key={i} cx={x(p.t)} cy={y(p.v)} r={5} className={`trend-dot dot-${p.level}`} />
      ))}
    </svg>
  );
}
