import {
  ageInYears,
  bodyState,
  certificateNumber,
  custodyState,
  DeathManner,
  evidenceChain,
  InjuryKind,
  InjuryRegion,
  MedicoLegalKind,
  needsClearance,
  searchIcd,
  type Death,
  type Injury,
  type LegalCase,
  type LegalEvent,
  type LegalEventKind,
  type MessageKey,
} from "@swen/core";
import QRCode from "qrcode";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Banner, Empty, Field, Segmented, TopBar } from "../app/components";
import { go } from "../app/router";
import { useApp, useSession } from "../app/store";
import type { DeathRow, LegalCaseRow } from "../lib/db";
import {
  addLegalEvent,
  bodiesHere,
  BODY_ROLES,
  confirmDeath,
  DEATH_ROLES,
  deathFor,
  eventsFor,
  getDeath,
  getLegalCase,
  LEGAL_ROLES,
  legalAlerts,
  legalCasesFor,
  mayRecord,
  openLegalCase,
  updateLegalCase,
  type EventInput,
  type LegalAlerts,
} from "../lib/legal";
import { getPatient, type LocalPatient } from "../lib/repo";

type T = ReturnType<typeof useApp>["t"];
const name = (p: LocalPatient | null) => (p ? `${p.givenName} ${p.familyName}` : "…");

function usePatient(id: string | null | undefined) {
  const session = useSession();
  const { dataVersion } = useApp();
  const [p, setP] = useState<LocalPatient | null>(null);
  useEffect(() => void (id ? getPatient(session, id).then(setP) : setP(null)), [id, session, dataVersion]);
  return p;
}

/** Banners and actions on the patient page: deceased, medico-legal, custody. */
export function LegalPanel({ patient }: { patient: LocalPatient }) {
  const { t, dataVersion, fmtTime } = useApp();
  const session = useSession();
  const [death, setDeath] = useState<DeathRow | null>(null);
  const [cases, setCases] = useState<LegalCaseRow[]>([]);
  const [overdue, setOverdue] = useState<Set<string>>(new Set());
  useEffect(() => {
    void deathFor(patient.id).then(setDeath);
    void legalCasesFor(patient.id).then(setCases);
    void legalAlerts().then((a) => setOverdue(new Set(a.restraintOverdue.map((x) => x.caseId))));
  }, [patient.id, dataVersion]);
  const role = session.staff.role;
  const legal = LEGAL_ROLES.has(role);
  const open = cases.filter((c) => !c.closedAt);
  const ml = open.find((c) => c.type === "medico_legal");
  const custody = open.find((c) => c.type === "custody");
  return (
    <>
      {death && (
        <a className="banner banner-dead" href={BODY_ROLES.has(role) ? `#/death/${death.id}` : undefined}>
          {t("death.banner", { when: fmtTime(death.diedAt) })}
        </a>
      )}
      {ml && (
        <a className="banner banner-legal" href={legal ? `#/legal/${ml.id}` : undefined}>
          {t("ml.banner")} {legal && ml.kind ? `· ${t(`ml.kind.${ml.kind}` as MessageKey)}` : ""}
        </a>
      )}
      {custody && (
        <a className={`banner banner-custody ${overdue.has(custody.id) ? "overdue" : ""}`} href={legal ? `#/legal/${custody.id}` : undefined}>
          {t("custody.banner", { authority: custody.authority ?? "—" })}
          {custody.restrictions.length > 0 && ` · ${custody.restrictions.map((r) => t(`custody.r.${r}` as MessageKey)).join(", ")}`}
          {overdue.has(custody.id) && <strong> · {t("custody.checkDue")}</strong>}
        </a>
      )}
      {!death && (legal || DEATH_ROLES.has(role)) && (
        <div className="action-row legal-actions">
          {DEATH_ROLES.has(role) && (
            <a className="btn btn-quiet" href={`#/patient/${patient.id}/death`}>
              {t("death.declare")}
            </a>
          )}
          {legal && !ml && (
            <button className="btn btn-quiet" onClick={async () => go(`/legal/${(await openLegalCase(session, patient.id, "medico_legal"))!.id}`)}>
              {t("ml.open")}
            </button>
          )}
          {legal && !custody && (
            <button className="btn btn-quiet" onClick={async () => go(`/legal/${(await openLegalCase(session, patient.id, "custody", { restrictions: ["guard_present"] }))!.id}`)}>
              {t("custody.open")}
            </button>
          )}
        </div>
      )}
    </>
  );
}

/** A strip on the ward screen: unclaimed bodies, family not told, restraint checks overdue. */
export function LegalAlertStrip() {
  const { t, dataVersion } = useApp();
  const session = useSession();
  const [a, setA] = useState<LegalAlerts | null>(null);
  useEffect(() => {
    if (!BODY_ROLES.has(session.staff.role)) return;
    const load = () => void legalAlerts().then(setA);
    load();
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [session, dataVersion]);
  if (!a) return null;
  return (
    <>
      {a.restraintOverdue.map((r) => (
        <a key={r.caseId} className="surv-banner" href={`#/legal/${r.caseId}`}>
          <strong>{t("custody.checkDueLong", { n: r.minutes })}</strong>
        </a>
      ))}
      {(a.unclaimed > 0 || a.familyLate > 0) && (
        <a className="surv-banner" href="#/mortuary">
          <strong>{[a.unclaimed ? t("mortuary.unclaimed", { n: a.unclaimed }) : null, a.familyLate ? t("mortuary.familyLate", { n: a.familyLate }) : null].filter(Boolean).join(" · ")}</strong>
        </a>
      )}
    </>
  );
}

function IcdInput({ label, value, code, onChange }: { label: string; value: string; code: string | null; onChange: (text: string, code: string | null) => void }) {
  const { locale } = useApp();
  const matches = useMemo(() => (value.trim().length >= 3 && !code ? searchIcd(value, 6) : []), [value, code]);
  const lang = locale === "en" ? "en" : locale === "fr" ? "fr" : "ht";
  return (
    <Field label={label} hint={code ? `CIM-10 ${code}` : undefined}>
      <input value={value} onChange={(e) => onChange(e.target.value, null)} maxLength={300} />
      {matches.length > 0 && (
        <div className="chips wrap">
          {matches.map((m) => (
            <button type="button" key={m.code} onClick={() => onChange(m[lang], m.code)}>
              {m.code} · {m[lang]}
            </button>
          ))}
        </div>
      )}
    </Field>
  );
}

const nowLocal = () => {
  const d = new Date();
  d.setSeconds(0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/** Confirming a death: time, place, the cause chain, manner of death. */
export function DeathForm({ patientId }: { patientId: string }) {
  const { t, changed } = useApp();
  const session = useSession();
  const patient = usePatient(patientId);
  const [when, setWhen] = useState(nowLocal);
  const [place, setPlace] = useState<Death["place"]>("ward");
  const [imm, setImm] = useState({ text: "", code: null as string | null });
  const [dueTo, setDueTo] = useState("");
  const [under, setUnder] = useState({ text: "", code: null as string | null });
  const [other, setOther] = useState("");
  const [manner, setManner] = useState<Death["manner"]>("natural");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  if (!DEATH_ROLES.has(session.staff.role)) return <Empty>{t("stay.doctorsOnly")}</Empty>;
  return (
    <>
      <TopBar title={t("death.declare")} sub={name(patient)} backTo={`/patient/${patientId}`} />
      <main className="content narrow">
        <form
          className="stack panel"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!imm.text.trim()) return;
            setBusy(true);
            const d = await confirmDeath(session, patientId, {
              diedAt: new Date(when).toISOString(), place, causeImmediate: imm.text, causeImmediateCode: imm.code, causeDueTo: dueTo,
              causeUnderlying: under.text, causeUnderlyingCode: under.code, otherConditions: other, manner, note,
            });
            changed();
            if (d) go(`/death/${d.id}`);
          }}
        >
          <Field label={t("death.when")}>
            <input type="datetime-local" value={when} max={nowLocal()} onChange={(e) => setWhen(e.target.value)} required />
          </Field>
          <Segmented name={t("death.place")} value={place} onChange={setPlace} options={(["ward", "emergency", "outpatient", "arrived_dead"] as const).map((p) => ({ value: p, label: t(`death.place.${p}` as MessageKey) }))} />
          <IcdInput label={t("death.causeA")} value={imm.text} code={imm.code} onChange={(text, code) => setImm({ text, code })} />
          <Field label={t("death.causeB")} hint={t("common.optional")}>
            <input value={dueTo} onChange={(e) => setDueTo(e.target.value)} maxLength={300} />
          </Field>
          <IcdInput label={t("death.causeC")} value={under.text} code={under.code} onChange={(text, code) => setUnder({ text, code })} />
          <Field label={t("death.other")} hint={t("common.optional")}>
            <input value={other} onChange={(e) => setOther(e.target.value)} maxLength={500} />
          </Field>
          <Field label={t("death.manner")}>
            <select value={manner} onChange={(e) => setManner(e.target.value as Death["manner"])}>
              {DeathManner.options.map((m) => (
                <option key={m} value={m}>
                  {t(`death.manner.${m}` as MessageKey)}
                </option>
              ))}
            </select>
          </Field>
          {needsClearance(manner) && <Banner tone="warn">{t("death.clearanceNeeded")}</Banner>}
          <Field label={t("death.note")} hint={t("common.optional")}>
            <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
          </Field>
          <button className="btn btn-danger btn-lg" disabled={busy || !imm.text.trim()}>
            {t("death.confirm")}
          </button>
        </form>
      </main>
    </>
  );
}

/** A small form for one log step. */
function StepForm({ title, fields, submit, onSave, disabled, children }: { title: string; fields: { key: keyof EventInput; label: string; required?: boolean }[]; submit: string; onSave: (v: EventInput) => Promise<unknown>; disabled?: boolean; children?: ReactNode }) {
  const [v, setV] = useState<EventInput>({});
  const ok = fields.every((f) => !f.required || String(v[f.key] ?? "").trim());
  return (
    <details className="panel step-form">
      <summary>{title}</summary>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!ok || disabled) return;
          await onSave(v);
          setV({});
        }}
      >
        {children}
        {fields.map((f) => (
          <Field key={f.key} label={f.label}>
            <input value={String(v[f.key] ?? "")} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} maxLength={200} required={f.required} />
          </Field>
        ))}
        <button className="btn btn-primary" disabled={!ok || disabled}>
          {submit}
        </button>
      </form>
    </details>
  );
}

function Timeline({ events }: { events: LegalEvent[] }) {
  const { t, fmtTime, roster } = useApp();
  if (!events.length) return null;
  return (
    <ol className="timeline">
      {events.map((e) => (
        <li key={e.id}>
          <strong>{t(`legal.ev.${e.kind}` as MessageKey)}</strong>
          {[e.item, e.sealNumber && `#${e.sealNumber}`, e.personName, e.personRole, e.personId, e.personPhone, e.reference, e.ok === false ? t("custody.problem") : null]
            .filter(Boolean)
            .map((x, i) => (
              <span key={i}> · {x}</span>
            ))}
          <small className="block muted">
            {fmtTime(e.createdAt)} · {roster.find((s) => s.id === e.createdBy)?.name ?? ""}
          </small>
          {e.note && <small className="block">{e.note}</small>}
        </li>
      ))}
    </ol>
  );
}

/** The death and the body: family told, mortuary, clearance, release; certificate and body tag. */
export function DeathView({ deathId }: { deathId: string }) {
  const { t, dataVersion, changed, fmtTime, roster } = useApp();
  const session = useSession();
  const [d, setD] = useState<DeathRow | null | undefined>(undefined);
  const [events, setEvents] = useState<LegalEvent[]>([]);
  const patient = usePatient(d?.patientId);
  useEffect(() => {
    void getDeath(deathId).then(setD);
    void eventsFor(deathId).then(setEvents);
  }, [deathId, dataVersion]);
  if (d === undefined) return null;
  if (d === null) return <Empty>{t("death.notFound")}</Empty>;
  const s = bodyState(d, events);
  const role = session.staff.role;
  const step = (kind: LegalEventKind) => async (v: EventInput) => {
    await addLegalEvent(session, d.id, d.patientId, kind, v);
    changed();
  };
  return (
    <>
      <TopBar
        title={name(patient)}
        sub={`${t("death.died")} ${fmtTime(d.diedAt)} · ${certificateNumber(d)}`}
        backTo={`/patient/${d.patientId}`}
        actions={
          <span className="row-tight">
            <a className="btn btn-quiet" href={`#/death/${d.id}/tag`}>
              {t("death.tag")}
            </a>
            <a className="btn btn-primary" href={`#/death/${d.id}/certificate`}>
              {t("death.certificate")}
            </a>
          </span>
        }
      />
      <main className="content narrow">
        {s.unclaimed && <Banner tone="danger">{t("mortuary.unclaimedOne", { h: s.hoursSinceDeath })}</Banner>}
        {s.familyLate && <Banner tone="warn">{t("mortuary.familyLateOne")}</Banner>}
        {needsClearance(d.manner) && !s.clearedAt && s.place !== "released" && <Banner tone="warn">{t("death.held")}</Banner>}
        <section className="panel">
          <dl className="facts">
            <dt>{t("death.causeA")}</dt>
            <dd>
              {d.causeImmediate} {d.causeImmediateCode && <small className="muted">({d.causeImmediateCode})</small>}
            </dd>
            {d.causeDueTo && (
              <>
                <dt>{t("death.causeB")}</dt>
                <dd>{d.causeDueTo}</dd>
              </>
            )}
            {d.causeUnderlying && (
              <>
                <dt>{t("death.causeC")}</dt>
                <dd>
                  {d.causeUnderlying} {d.causeUnderlyingCode && <small className="muted">({d.causeUnderlyingCode})</small>}
                </dd>
              </>
            )}
            <dt>{t("death.manner")}</dt>
            <dd>{t(`death.manner.${d.manner}` as MessageKey)}</dd>
            <dt>{t("death.confirmedBy")}</dt>
            <dd>{roster.find((x) => x.id === d.confirmedBy)?.name ?? ""}</dd>
            <dt>{t("mortuary.place")}</dt>
            <dd>
              {t(`mortuary.at.${s.place}` as MessageKey)}
              {s.mortuarySpot ? ` · ${s.mortuarySpot}` : ""}
            </dd>
          </dl>
        </section>
        {s.place !== "released" && (
          <>
            {mayRecord(role, "family_notified") && !s.familyNotifiedAt && (
              <StepForm
                title={t("legal.ev.family_notified")}
                submit={t("common.save")}
                onSave={step("family_notified")}
                fields={[
                  { key: "personName", label: t("legal.personName"), required: true },
                  { key: "personRole", label: t("legal.relation") },
                  { key: "personPhone", label: t("legal.phone") },
                ]}
              />
            )}
            {mayRecord(role, "body_to_mortuary") && s.place === "ward" && (
              <StepForm title={t("legal.ev.body_to_mortuary")} submit={t("common.save")} onSave={step("body_to_mortuary")} fields={[{ key: "item", label: t("mortuary.spot"), required: true }]} />
            )}
            {mayRecord(role, "authority_clearance") && needsClearance(d.manner) && !s.clearedAt && (
              <StepForm
                title={t("legal.ev.authority_clearance")}
                submit={t("common.save")}
                onSave={step("authority_clearance")}
                fields={[
                  { key: "personName", label: t("legal.authority"), required: true },
                  { key: "reference", label: t("legal.reference"), required: true },
                ]}
              />
            )}
            {mayRecord(role, "body_released") && (
              <StepForm
                title={t("legal.ev.body_released")}
                submit={t("mortuary.release")}
                disabled={!s.releasable}
                onSave={step("body_released")}
                fields={[
                  { key: "personName", label: t("legal.personName"), required: true },
                  { key: "personRole", label: t("legal.relation"), required: true },
                  { key: "personId", label: t("legal.idNumber"), required: true },
                  { key: "personPhone", label: t("legal.phone") },
                ]}
              >
                {!s.releasable && <Banner tone="warn">{t("death.held")}</Banner>}
              </StepForm>
            )}
          </>
        )}
        <section className="panel">
          <h2>{t("legal.log")}</h2>
          {events.length ? <Timeline events={events} /> : <p className="muted">{t("common.none")}</p>}
        </section>
      </main>
    </>
  );
}

/** The death certificate to print (facility copy and family copy). */
export function DeathCertificate({ deathId }: { deathId: string }) {
  const { t, device, fmtTime, roster } = useApp();
  const [d, setD] = useState<DeathRow | null>(null);
  const patient = usePatient(d?.patientId);
  useEffect(() => void getDeath(deathId).then(setD), [deathId]);
  if (!d) return null;
  const age = patient ? ageInYears(patient.birthYear) : null;
  return (
    <>
      <TopBar title={t("death.certificate")} backTo={`/death/${d.id}`} actions={<button className="btn btn-primary" onClick={() => window.print()}>{t("receipt.print")}</button>} />
      <main className="content narrow">
        <article className="receipt stay-print">
          <header>
            <strong>{device?.facility.name}</strong>
            <span>{t("death.certificateTitle")}</span>
            <span>N° {certificateNumber(d)}</span>
          </header>
          <dl className="facts">
            <dt>{t("handover.patient")}</dt>
            <dd>
              <strong>{name(patient)}</strong> · {[patient?.number, age != null ? t("patients.age", { n: age }) : null, patient ? t(`patients.sex.${patient.sex}` as MessageKey) : null].filter(Boolean).join(" · ")}
            </dd>
            <dt>{t("death.when")}</dt>
            <dd>{fmtTime(d.diedAt)}</dd>
            <dt>{t("death.place")}</dt>
            <dd>
              {device?.facility.name} · {t(`death.place.${d.place}` as MessageKey)}
            </dd>
            <dt>{t("death.causeA")}</dt>
            <dd>
              {d.causeImmediate} {d.causeImmediateCode ? `(${d.causeImmediateCode})` : ""}
            </dd>
            <dt>{t("death.causeB")}</dt>
            <dd>{d.causeDueTo || "—"}</dd>
            <dt>{t("death.causeC")}</dt>
            <dd>
              {d.causeUnderlying || "—"} {d.causeUnderlyingCode ? `(${d.causeUnderlyingCode})` : ""}
            </dd>
            <dt>{t("death.other")}</dt>
            <dd>{d.otherConditions || "—"}</dd>
            <dt>{t("death.manner")}</dt>
            <dd>{t(`death.manner.${d.manner}` as MessageKey)}</dd>
          </dl>
          <footer>
            {t("death.confirmedBy")}: {roster.find((x) => x.id === d.confirmedBy)?.name ?? ""} · {fmtTime(d.confirmedAt)}
            <br />
            <br />
            ____________________
          </footer>
        </article>
      </main>
    </>
  );
}

/** The tag that stays with the body: name, number, date, QR code. */
export function BodyTag({ deathId }: { deathId: string }) {
  const { t, device, fmtTime } = useApp();
  const [d, setD] = useState<DeathRow | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const patient = usePatient(d?.patientId);
  useEffect(() => void getDeath(deathId).then(setD), [deathId]);
  useEffect(() => {
    if (d) void QRCode.toDataURL(`SWEN|BODY|${device?.facility.name ?? ""}|${patient?.number ?? ""}|${d.id}`, { margin: 1, width: 200 }).then(setQr);
  }, [d, device, patient]);
  if (!d) return null;
  return (
    <>
      <TopBar title={t("death.tag")} backTo={`/death/${d.id}`} actions={<button className="btn btn-primary" onClick={() => window.print()}>{t("receipt.print")}</button>} />
      <main className="content narrow">
        <article className="body-tag">
          <div>
            <strong className="tag-name">{name(patient)}</strong>
            <div>{patient?.number}</div>
            <div>
              {t("death.died")} {fmtTime(d.diedAt)}
            </div>
            <div>{certificateNumber(d)}</div>
            {needsClearance(d.manner) && <strong className="text-danger">{t("death.tagHold")}</strong>}
          </div>
          {qr && <img src={qr} alt={certificateNumber(d)} width={140} height={140} />}
        </article>
      </main>
    </>
  );
}

/** Bodies in the facility, oldest first. */
export function Mortuary() {
  const { t, dataVersion, fmtTime } = useApp();
  const session = useSession();
  const [rows, setRows] = useState<{ b: Awaited<ReturnType<typeof bodiesHere>>[number]; p: LocalPatient | null }[] | null>(null);
  useEffect(() => {
    void bodiesHere().then(async (bs) => setRows(await Promise.all(bs.map(async (b) => ({ b, p: await getPatient(session, b.death.patientId) })))));
  }, [session, dataVersion]);
  return (
    <>
      <TopBar title={t("mortuary.title")} backTo="/ward" />
      <main className="content">
        {rows === null ? null : rows.length === 0 ? (
          <Empty>{t("mortuary.empty")}</Empty>
        ) : (
          <ul className="queue-list">
            {rows.map(({ b, p }) => (
              <li key={b.death.id} className={`queue-row ${b.state.unclaimed ? "is-emergency" : ""}`}>
                <a href={`#/death/${b.death.id}`} className="queue-main money-row">
                  <span>
                    <strong>{name(p)}</strong>
                    <small>{[p?.number, fmtTime(b.death.diedAt), t(`mortuary.at.${b.state.place}` as MessageKey), b.state.mortuarySpot].filter(Boolean).join(" · ")}</small>
                  </span>
                  <span className="stack-tight end">
                    {b.state.unclaimed && <span className="tag tag-danger">{t("mortuary.unclaimedTag")}</span>}
                    {b.state.familyLate && <span className="tag tag-warn">{t("mortuary.familyTag")}</span>}
                    {needsClearance(b.death.manner) && !b.state.clearedAt && <span className="tag tag-warn">{t("death.holdTag")}</span>}
                    <span className="tag">{t("mortuary.hours", { n: b.state.hoursSinceDeath })}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </main>
    </>
  );
}

/** Where each region sits on the outline (front view, 0–100). */
const REGION_XY: Record<Injury["region"], [number, number]> = {
  head: [50, 7], face: [50, 11], neck: [50, 18], chest: [50, 28], abdomen: [50, 40], back: [50, 33], pelvis: [50, 50],
  left_arm: [70, 34], right_arm: [30, 34], left_hand: [77, 52], right_hand: [23, 52], left_leg: [57, 70], right_leg: [43, 70], left_foot: [58, 94], right_foot: [42, 94],
};

/** A simple body outline with numbered marks for each injury. */
export function BodyMap({ injuries }: { injuries: Injury[] }) {
  const { t } = useApp();
  return (
    <svg viewBox="0 0 100 100" className="body-map" role="img" aria-label={t("ml.bodyMap")}>
      <g fill="none" stroke="currentColor" strokeWidth="1" opacity="0.5">
        <circle cx="50" cy="9" r="6" />
        <path d="M44 16 L56 16 L66 24 L78 52 L74 53 L63 32 L62 56 L60 96 L53 96 L51 60 L49 60 L47 96 L40 96 L38 56 L37 32 L26 53 L22 52 L34 24 Z" />
      </g>
      {injuries.map((inj, i) => {
        const [x, y] = REGION_XY[inj.region];
        const dx = ((i % 3) - 1) * 4;
        return (
          <g key={i}>
            <circle cx={x + dx} cy={y} r="3.2" fill="#b42318" />
            <text x={x + dx} y={y + 1.2} fontSize="3.6" textAnchor="middle" fill="#fff">
              {i + 1}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** A medico-legal case, or a patient in custody. */
export function LegalCaseView({ caseId }: { caseId: string }) {
  const { t, dataVersion, changed } = useApp();
  const session = useSession();
  const [c, setC] = useState<LegalCaseRow | null | undefined>(undefined);
  const [events, setEvents] = useState<LegalEvent[]>([]);
  const patient = usePatient(c?.patientId);
  useEffect(() => {
    void getLegalCase(caseId).then(setC);
    void eventsFor(caseId).then(setEvents);
  }, [caseId, dataVersion]);
  if (c === undefined) return null;
  if (c === null || !LEGAL_ROLES.has(session.staff.role)) return <Empty>{t("ml.restricted")}</Empty>;
  const save = async (change: Partial<LegalCase>) => {
    await updateLegalCase(session, c.id, change);
    changed();
  };
  const step = (kind: LegalEventKind) => async (v: EventInput) => {
    await addLegalEvent(session, c.id, c.patientId, kind, v);
    changed();
  };
  const custody = c.type === "custody";
  return (
    <>
      <TopBar
        title={t(custody ? "custody.title" : "ml.title")}
        sub={name(patient)}
        backTo={`/patient/${c.patientId}`}
        actions={
          !custody ? (
            <a className="btn btn-primary" href={`#/legal/${c.id}/certificate`}>
              {t("ml.certificate")}
            </a>
          ) : undefined
        }
      />
      <main className="content narrow">
        {c.closedAt && <Banner tone="info">{t("legal.closed")}</Banner>}
        {custody ? <CustodyPanel c={c} events={events} save={save} step={step} t={t} /> : <MedicoLegalPanel c={c} events={events} save={save} step={step} t={t} />}
        <section className="panel">
          <h2>{t("legal.log")}</h2>
          {events.length ? <Timeline events={events} /> : <p className="muted">{t("common.none")}</p>}
        </section>
        {!c.closedAt && (
          <button className="btn btn-quiet" onClick={() => void save({ closedAt: new Date().toISOString() })}>
            {t(custody ? "custody.end" : "legal.close")}
          </button>
        )}
      </main>
    </>
  );
}

type PanelProps = { c: LegalCaseRow; events: LegalEvent[]; save: (x: Partial<LegalCase>) => Promise<void>; step: (k: LegalEventKind) => (v: EventInput) => Promise<void>; t: T };

function MedicoLegalPanel({ c, events, save, step, t }: PanelProps) {
  const [form, setForm] = useState({ kind: c.kind ?? "other", circumstances: c.circumstances ?? "", incapacityDays: c.incapacityDays?.toString() ?? "", authority: c.authority ?? "", reference: c.reference ?? "" });
  const [inj, setInj] = useState<Injury>({ region: "head", kind: "bruise", sizeCm: null, note: "" });
  const chain = evidenceChain(events);
  return (
    <>
      <section className="panel stack">
        <Banner tone="info">{t("ml.restrictedNote")}</Banner>
        <Field label={t("ml.kindLabel")}>
          <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as typeof form.kind })}>
            {MedicoLegalKind.options.map((k) => (
              <option key={k} value={k}>
                {t(`ml.kind.${k}` as MessageKey)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("ml.circumstances")} hint={t("ml.circumstancesHint")}>
          <textarea rows={3} value={form.circumstances} onChange={(e) => setForm({ ...form, circumstances: e.target.value })} maxLength={3000} />
        </Field>
        <div className="grid-2">
          <Field label={t("legal.authority")} hint={t("common.optional")}>
            <input value={form.authority} onChange={(e) => setForm({ ...form, authority: e.target.value })} maxLength={200} />
          </Field>
          <Field label={t("legal.reference")} hint={t("common.optional")}>
            <input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} maxLength={100} />
          </Field>
        </div>
        <Field label={t("ml.itt")} hint={t("ml.ittHint")}>
          <input type="number" inputMode="numeric" min={0} max={365} value={form.incapacityDays} onChange={(e) => setForm({ ...form, incapacityDays: e.target.value })} />
        </Field>
        <button
          className="btn btn-primary"
          onClick={() =>
            void save({ kind: form.kind, circumstances: form.circumstances, authority: form.authority, reference: form.reference, incapacityDays: form.incapacityDays === "" ? null : Number(form.incapacityDays) })
          }
        >
          {t("common.save")}
        </button>
      </section>
      <section className="panel stack">
        <h2>{t("ml.injuries")}</h2>
        <div className="injury-layout">
          <BodyMap injuries={c.injuries} />
          <ol className="injury-list">
            {c.injuries.map((x, i) => (
              <li key={i}>
                {t(`ml.region.${x.region}` as MessageKey)} — {t(`ml.injury.${x.kind}` as MessageKey)}
                {x.sizeCm ? ` · ${x.sizeCm} cm` : ""}
                {x.note ? ` · ${x.note}` : ""}{" "}
                <button className="link-button" onClick={() => void save({ injuries: c.injuries.filter((_, k) => k !== i) })}>
                  {t("consult.remove")}
                </button>
              </li>
            ))}
          </ol>
        </div>
        {!c.closedAt && (
          <div className="grid-2">
            <Field label={t("ml.region")}>
              <select value={inj.region} onChange={(e) => setInj({ ...inj, region: e.target.value as Injury["region"] })}>
                {InjuryRegion.options.map((r) => (
                  <option key={r} value={r}>
                    {t(`ml.region.${r}` as MessageKey)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("ml.injuryKind")}>
              <select value={inj.kind} onChange={(e) => setInj({ ...inj, kind: e.target.value as Injury["kind"] })}>
                {InjuryKind.options.map((k) => (
                  <option key={k} value={k}>
                    {t(`ml.injury.${k}` as MessageKey)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("ml.size")}>
              <input inputMode="decimal" value={inj.sizeCm ?? ""} onChange={(e) => setInj({ ...inj, sizeCm: e.target.value === "" ? null : Number(e.target.value.replace(",", ".")) || null })} />
            </Field>
            <Field label={t("ml.injuryNote")}>
              <input value={inj.note ?? ""} onChange={(e) => setInj({ ...inj, note: e.target.value })} maxLength={200} />
            </Field>
            <button className="btn btn-quiet" onClick={() => void save({ injuries: [...c.injuries, { ...inj, note: inj.note?.trim() || null }] }).then(() => setInj({ ...inj, note: "", sizeCm: null }))}>
              {t("ml.addInjury")}
            </button>
          </div>
        )}
      </section>
      <section className="panel">
        <h2>{t("ml.evidence")}</h2>
        {chain.length === 0 ? (
          <p className="muted">{t("common.none")}</p>
        ) : (
          <ul className="plain-list">
            {chain.map((x, i) => (
              <li key={i} className="row-between">
                <span>
                  {x.item} {x.sealNumber && <small className="muted">#{x.sealNumber}</small>}
                </span>
                <span className="tag">{x.heldBy ? t("ml.heldBy", { name: x.heldBy }) : t("ml.heldHere")}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {!c.closedAt && (
        <>
          <StepForm
            title={t("legal.ev.evidence_collected")}
            submit={t("common.save")}
            onSave={step("evidence_collected")}
            fields={[
              { key: "item", label: t("ml.item"), required: true },
              { key: "sealNumber", label: t("ml.seal"), required: true },
            ]}
          />
          <StepForm
            title={t("legal.ev.evidence_handed")}
            submit={t("common.save")}
            onSave={step("evidence_handed")}
            fields={[
              { key: "item", label: t("ml.item"), required: true },
              { key: "sealNumber", label: t("ml.seal") },
              { key: "personName", label: t("legal.personName"), required: true },
              { key: "personRole", label: t("legal.role") },
              { key: "personId", label: t("legal.idNumber"), required: true },
            ]}
          />
          <StepForm
            title={t("legal.ev.authority_notified")}
            submit={t("common.save")}
            onSave={step("authority_notified")}
            fields={[
              { key: "personRole", label: t("legal.authority"), required: true },
              { key: "personName", label: t("legal.officer") },
              { key: "reference", label: t("legal.reference") },
            ]}
          />
        </>
      )}
    </>
  );
}

function CustodyPanel({ c, events, save, step, t }: PanelProps) {
  const { fmtTime } = useApp();
  const [form, setForm] = useState({ authority: c.authority ?? "", reference: c.reference ?? "", escortName: c.escortName ?? "", escortBadge: c.escortBadge ?? "", escortPhone: c.escortPhone ?? "" });
  const [restr, setRestr] = useState(c.restrictions);
  const [checkOk, setCheckOk] = useState(true);
  const [checkNote, setCheckNote] = useState("");
  const s = custodyState(c, events);
  return (
    <>
      {s.checkOverdueMin != null && <Banner tone="danger">{t("custody.checkDueLong", { n: s.checkOverdueMin })}</Banner>}
      <section className="panel stack">
        <div className="grid-2">
          <Field label={t("legal.authority")}>
            <input value={form.authority} onChange={(e) => setForm({ ...form, authority: e.target.value })} maxLength={200} />
          </Field>
          <Field label={t("legal.reference")} hint={t("common.optional")}>
            <input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} maxLength={100} />
          </Field>
          <Field label={t("custody.escortName")}>
            <input value={form.escortName} onChange={(e) => setForm({ ...form, escortName: e.target.value })} maxLength={120} />
          </Field>
          <Field label={t("custody.badge")}>
            <input value={form.escortBadge} onChange={(e) => setForm({ ...form, escortBadge: e.target.value })} maxLength={60} />
          </Field>
          <Field label={t("legal.phone")}>
            <input value={form.escortPhone} onChange={(e) => setForm({ ...form, escortPhone: e.target.value })} maxLength={40} />
          </Field>
        </div>
        <fieldset className="subgroup">
          <legend>{t("custody.restrictions")}</legend>
          <div className="check-list">
            {(["guard_present", "no_visitors", "no_phone", "restrained"] as const).map((r) => (
              <label key={r} className="check">
                <input type="checkbox" checked={restr.includes(r)} onChange={(e) => setRestr(e.target.checked ? [...restr, r] : restr.filter((x) => x !== r))} />
                <span>{t(`custody.r.${r}` as MessageKey)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {restr.includes("restrained") && <Banner tone="warn">{t("custody.restraintRule")}</Banner>}
        <button className="btn btn-primary" onClick={() => void save({ ...form, restrictions: restr })}>
          {t("common.save")}
        </button>
      </section>
      {s.restrained && (
        <section className="panel stack">
          <h2>{t("legal.ev.restraint_check")}</h2>
          <p className="small muted">{s.lastCheckAt ? t("custody.lastCheck", { when: fmtTime(s.lastCheckAt) }) : t("custody.noCheck")}</p>
          <label className="check">
            <input type="checkbox" checked={checkOk} onChange={(e) => setCheckOk(e.target.checked)} />
            <span>{t("custody.checkOk")}</span>
          </label>
          <Field label={t("mar.note")} hint={checkOk ? t("common.optional") : t("mar.noteNeeded")}>
            <input value={checkNote} onChange={(e) => setCheckNote(e.target.value)} maxLength={300} />
          </Field>
          <button
            className="btn btn-primary"
            disabled={!checkOk && !checkNote.trim()}
            onClick={() => void step("restraint_check")({ ok: checkOk, note: checkNote }).then(() => (setCheckNote(""), setCheckOk(true)))}
          >
            {t("custody.recordCheck")}
          </button>
        </section>
      )}
      {!c.closedAt && (
        <StepForm
          title={t("legal.ev.escort_changed")}
          submit={t("common.save")}
          onSave={async (v) => {
            await step("escort_changed")(v);
            await save({ escortName: v.personName ?? null, escortBadge: v.personId ?? null });
          }}
          fields={[
            { key: "personName", label: t("custody.escortName"), required: true },
            { key: "personId", label: t("custody.badge") },
          ]}
        />
      )}
    </>
  );
}

/** Medico-legal certificate (injuries and days of incapacity); printing records it in the log. */
export function MedicoLegalCertificate({ caseId }: { caseId: string }) {
  const { t, device, fmtTime, changed } = useApp();
  const session = useSession();
  const [c, setC] = useState<LegalCaseRow | null>(null);
  const [to, setTo] = useState("");
  const patient = usePatient(c?.patientId);
  useEffect(() => void getLegalCase(caseId).then(setC), [caseId]);
  if (!c) return null;
  if (!LEGAL_ROLES.has(session.staff.role)) return <Empty>{t("ml.restricted")}</Empty>;
  const age = patient ? ageInYears(patient.birthYear) : null;
  return (
    <>
      <TopBar title={t("ml.certificate")} backTo={`/legal/${c.id}`} />
      <main className="content narrow">
        <form
          className="panel row-tight no-print"
          onSubmit={async (e) => {
            e.preventDefault();
            await addLegalEvent(session, c.id, c.patientId, "certificate_issued", { personName: to, item: t("ml.certificate") });
            changed();
            window.print();
          }}
        >
          <Field label={t("ml.certTo")}>
            <input value={to} onChange={(e) => setTo(e.target.value)} maxLength={120} required />
          </Field>
          <button className="btn btn-primary" disabled={!to.trim()}>
            {t("receipt.print")}
          </button>
        </form>
        <article className="receipt stay-print">
          <header>
            <strong>{device?.facility.name}</strong>
            <span>{t("ml.certificateTitle")}</span>
          </header>
          <p>
            {t("ml.certIntro", { name: name(patient), age: age != null ? t("patients.age", { n: age }) : "", when: fmtTime(c.openedAt) })}
          </p>
          <dl className="facts">
            <dt>{t("ml.kindLabel")}</dt>
            <dd>{c.kind ? t(`ml.kind.${c.kind}` as MessageKey) : "—"}</dd>
            <dt>{t("ml.circumstances")}</dt>
            <dd className="pre">{c.circumstances || "—"}</dd>
          </dl>
          <div className="injury-layout">
            <BodyMap injuries={c.injuries} />
            <ol className="injury-list">
              {c.injuries.map((x, i) => (
                <li key={i}>
                  {t(`ml.region.${x.region}` as MessageKey)} — {t(`ml.injury.${x.kind}` as MessageKey)}
                  {x.sizeCm ? ` · ${x.sizeCm} cm` : ""}
                  {x.note ? ` · ${x.note}` : ""}
                </li>
              ))}
            </ol>
          </div>
          <p>
            <strong>{t("ml.itt")}:</strong> {c.incapacityDays ?? "—"}
          </p>
          <footer>
            {session.staff.name}
            <br />
            ____________________
          </footer>
        </article>
      </main>
    </>
  );
}
