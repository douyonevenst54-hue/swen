import { DASHBOARD_ACTOR_ID, SYNDROME_KEYS, type MessageKey, type SurveillanceCase, type SurveillanceOutcome, type SyndromeKey } from "@swen/core";
import { useEffect, useState } from "react";
import { Banner, BottomNav, Empty, Field, TopBar } from "../app/components";
import { go } from "../app/router";
import { useApp, useSession } from "../app/store";
import { getPatient, getVisit, listPatients, type LocalPatient } from "../lib/repo";
import { actionList, addCaseStep, allCases, casesFor, declareCase, getCase, REPORT_ROLES, SURVEILLANCE_ROLES, type Declaration } from "../lib/surveillance";

/** Warning signs (WHO syndromes) the doctor ticks in the consultation. */
export function SignsPicker({ signs, setSigns }: { signs: SyndromeKey[]; setSigns: (s: SyndromeKey[]) => void }) {
  const { t } = useApp();
  return (
    <fieldset className="subgroup">
      <legend>{t("syn.title")}</legend>
      <p className="small muted">{t("syn.hint")}</p>
      <div className="check-list">
        {SYNDROME_KEYS.map((k) => (
          <label key={k} className="check">
            <input type="checkbox" checked={signs.includes(k)} onChange={(e) => setSigns(e.target.checked ? [...signs, k] : signs.filter((x) => x !== k))} />
            <span>{t(`syn.${k}` as MessageKey)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function CaseHead({ c }: { c: SurveillanceCase }) {
  const { t } = useApp();
  return (
    <div className="row-between">
      <strong>{caseLabel(t, c)}</strong>
      <span className={`tag ${c.priority === "immediate" ? "tag-danger" : ""}`}>{t(`surv.priority.${c.priority}` as MessageKey)}</span>
    </div>
  );
}

export function caseLabel(t: ReturnType<typeof useApp>["t"], c: Pick<SurveillanceCase, "trigger" | "label">): string {
  return c.trigger.startsWith("syn:") ? t(`syn.${c.trigger.slice(4)}` as MessageKey) : `${c.label} (${c.trigger})`;
}

/** The declaration form: what to do now for this disease, and what was done. */
function DeclareForm({ c, onDone, submitLabel }: { c: SurveillanceCase; onDone: () => void; submitLabel?: string }) {
  const { t, changed } = useApp();
  const session = useSession();
  const [d, setD] = useState<Declaration>({ isolated: false, sample: false, focalInformed: false, note: "" });
  const [busy, setBusy] = useState(false);
  return (
    <div className="stack">
      <Banner tone={c.priority === "immediate" ? "danger" : "warn"}>
        <strong>{t(`surv.iso.${c.isolation}` as MessageKey)}</strong>
        {c.priority === "immediate" && <div>{t("surv.immediateHint")}</div>}
      </Banner>
      <div className="check-list">
        {c.isolation !== "standard" && c.isolation !== "vector" && (
          <label className="check">
            <input type="checkbox" checked={d.isolated} onChange={(e) => setD({ ...d, isolated: e.target.checked })} />
            <span>{t("surv.kind.isolated")}</span>
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={d.sample} onChange={(e) => setD({ ...d, sample: e.target.checked })} />
          <span>{t("surv.kind.sample")}</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={d.focalInformed} onChange={(e) => setD({ ...d, focalInformed: e.target.checked })} />
          <span>{t("surv.kind.focal_informed")}</span>
        </label>
      </div>
      <Field label={t("surv.note")} hint={t("common.optional")}>
        <input value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} maxLength={500} />
      </Field>
      <button
        className="btn btn-primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await declareCase(session, c, d);
          changed();
          setBusy(false);
          onDone();
        }}
      >
        {submitLabel ?? t("surv.declare")}
      </button>
    </div>
  );
}

/** Right after the consultation: declare each new case (or leave it on the alert ladder). */
export function Protocol({ visitId, next }: { visitId: string; next: string | null }) {
  const { t, dataVersion } = useApp();
  const [cases, setCases] = useState<SurveillanceCase[] | null>(null);
  const [patientId, setPatientId] = useState<string | null>(null);
  const session = useSession();
  useEffect(() => {
    void (async () => {
      const v = await getVisit(visitId);
      if (!v) return setCases([]);
      setPatientId(v.patientId);
      setCases((await casesFor(v.patientId)).filter((c) => !c.declaredAt && !c.closedAt));
    })();
  }, [visitId, dataVersion, session]);
  const leave = () => go(next ?? (patientId ? `/patient/${patientId}` : "/queue"));
  useEffect(() => {
    if (cases && cases.length === 0) leave();
  });
  return (
    <>
      <TopBar title={t("surv.protocolTitle")} />
      <main className="content narrow">
        <Banner tone="danger">{t("surv.protocolIntro")}</Banner>
        {(cases ?? []).map((c) => (
          <section key={c.caseId} className="panel stack">
            <CaseHead c={c} />
            <DeclareForm c={c} onDone={() => undefined} />
          </section>
        ))}
        <button className="btn btn-quiet" onClick={leave}>
          {t("surv.later")}
        </button>
      </main>
    </>
  );
}

const LEVEL_TONE = { doctor: "", focal: "tag-warn", director: "tag-danger" } as const;

/** Cases to act on, then recent cases. Home screen of the focal point. */
export function SurveillanceList() {
  const { t, dataVersion, fmtRelative } = useApp();
  const session = useSession();
  const [todo, setTodo] = useState<SurveillanceCase[] | null>(null);
  const [recent, setRecent] = useState<SurveillanceCase[]>([]);
  const [people, setPeople] = useState<Map<string, LocalPatient>>(new Map());
  useEffect(() => {
    void Promise.all([actionList(), allCases(), listPatients(session, { includeDischarged: true })]).then(([a, all, ps]) => {
      const ids = new Set(a.map((c) => c.caseId));
      const since = Date.now() - 30 * 86_400_000;
      setTodo(a);
      setRecent(all.filter((c) => !ids.has(c.caseId) && Date.parse(c.openedAt) >= since).slice(0, 30));
      setPeople(new Map(ps.map((p) => [p.id, p])));
    });
  }, [session, dataVersion]);
  const row = (c: SurveillanceCase) => {
    const p = people.get(c.patientId);
    return (
      <li key={c.caseId} className="queue-row">
        <a href={`#/surveillance/${c.caseId}`} className="queue-main money-row">
          <span>
            <strong>{caseLabel(t, c)}</strong>
            <small>{[p ? `${p.givenName} ${p.familyName}` : null, p?.number, fmtRelative(c.openedAt)].filter(Boolean).join(" · ")}</small>
          </span>
          <span className="stack-tight end">
            {c.level && <span className={`tag ${LEVEL_TONE[c.level]}`}>{t(`surv.level.${c.level}` as MessageKey)}</span>}
            {c.msppDue && <span className="tag tag-danger">{t("surv.msppDue")}</span>}
            {!c.level && !c.msppDue && <span className="tag">{t(c.closedAt ? `surv.outcome.${c.outcome ?? "other"}` as MessageKey : "surv.declared")}</span>}
          </span>
        </a>
      </li>
    );
  };
  return (
    <>
      <TopBar title={t("surv.title")} />
      <main className="content">
        {todo === null ? (
          <p className="muted pad">{t("common.loading")}</p>
        ) : (
          <>
            <h2 className="pad-x">{t("surv.toAct")}</h2>
            {todo.length === 0 ? <Empty>{t("surv.nothingToDo")}</Empty> : <ul className="queue-list">{todo.map(row)}</ul>}
            {recent.length > 0 && (
              <>
                <h2 className="pad-x">{t("surv.recent")}</h2>
                <ul className="queue-list">{recent.map(row)}</ul>
              </>
            )}
          </>
        )}
      </main>
      <BottomNav current="surveillance" />
    </>
  );
}

/** One case: its steps, and the next actions allowed for this role. */
export function CaseView({ caseId }: { caseId: string }) {
  const { t, dataVersion, changed, fmtTime, roster } = useApp();
  const session = useSession();
  const [c, setC] = useState<SurveillanceCase | null | undefined>(undefined);
  const [patient, setPatient] = useState<LocalPatient | null>(null);
  const [mode, setMode] = useState<"mspp" | "close" | null>(null);
  const [note, setNote] = useState("");
  const [outcome, setOutcome] = useState<SurveillanceOutcome>("confirmed");
  useEffect(() => {
    void getCase(caseId).then(async (x) => {
      setC(x);
      if (x) setPatient(await getPatient(session, x.patientId));
    });
  }, [caseId, dataVersion, session]);
  if (c === undefined) return null;
  if (c === null)
    return (
      <>
        <TopBar title={t("surv.title")} backTo="/surveillance" />
        <Empty>{t("surv.notFound")}</Empty>
      </>
    );
  const canReport = REPORT_ROLES.has(session.staff.role);
  const who = (id: string) => (id === DASHBOARD_ACTOR_ID ? "Admin" : (roster.find((s) => s.id === id)?.name ?? ""));
  const step = async (kind: "mspp_notified" | "closed") => {
    await addCaseStep(session, c, kind, { note, outcome });
    setMode(null);
    setNote("");
    changed();
  };
  return (
    <>
      <TopBar title={caseLabel(t, c)} sub={patient ? `${patient.givenName} ${patient.familyName} · ${patient.number ?? ""}` : undefined} backTo="/surveillance" />
      <main className="content narrow">
        {c.level && <Banner tone={c.level === "doctor" ? "warn" : "danger"}>{t("surv.ladderBanner", { level: t(`surv.level.${c.level}` as MessageKey) })}</Banner>}
        {c.msppDue && <Banner tone="danger">{t("surv.msppDueLong")}</Banner>}
        <section className="panel stack">
          <CaseHead c={c} />
          <a className="link-button" href={`#/patient/${c.patientId}`}>
            {t("surv.openPatient")}
          </a>
          <ol className="timeline">
            {c.events.map((e) => (
              <li key={e.id}>
                <strong>{t(`surv.kind.${e.kind}` as MessageKey)}</strong>
                {e.kind === "closed" && ` — ${t(`surv.outcome.${e.outcome ?? "other"}` as MessageKey)}`}
                <small className="block muted">
                  {fmtTime(e.createdAt)} · {who(e.createdBy)}
                </small>
                {e.note && <small className="block">{e.note}</small>}
              </li>
            ))}
          </ol>
        </section>
        {!c.declaredAt && !c.closedAt && (
          <section className="panel">
            <h2>{t("surv.declare")}</h2>
            <DeclareForm c={c} onDone={() => undefined} />
          </section>
        )}
        {canReport && !c.closedAt && (
          <section className="panel stack">
            {mode === null && (
              <>
                {!c.msppNotifiedAt && (
                  <button className={`btn ${c.msppDue ? "btn-primary" : "btn-quiet"}`} onClick={() => setMode("mspp")}>
                    {t("surv.kind.mspp_notified")}
                  </button>
                )}
                <button className="btn btn-quiet" onClick={() => setMode("close")}>
                  {t("surv.close")}
                </button>
              </>
            )}
            {mode === "mspp" && (
              <>
                <Field label={t("surv.msppHow")}>
                  <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
                </Field>
                <button className="btn btn-primary" disabled={!note.trim()} onClick={() => void step("mspp_notified")}>
                  {t("common.save")}
                </button>
              </>
            )}
            {mode === "close" && (
              <>
                <div className="segmented" role="radiogroup" aria-label={t("surv.outcomeLabel")}>
                  {(["confirmed", "ruled_out", "other"] as const).map((o) => (
                    <button key={o} role="radio" aria-checked={outcome === o} aria-label={t(`surv.outcome.${o}` as MessageKey)} className={outcome === o ? "on" : ""} onClick={() => setOutcome(o)}>
                      {t(`surv.outcome.${o}` as MessageKey)}
                    </button>
                  ))}
                </div>
                <Field label={t("surv.note")} hint={t("common.optional")}>
                  <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
                </Field>
                <button className="btn btn-primary" onClick={() => void step("closed")}>
                  {t("surv.close")}
                </button>
              </>
            )}
            {mode && (
              <button className="btn btn-quiet" onClick={() => setMode(null)}>
                {t("common.back")}
              </button>
            )}
          </section>
        )}
      </main>
    </>
  );
}

/** A red strip on clinical home screens while cases wait for someone. */
export function SurveillanceBanner() {
  const { t, dataVersion } = useApp();
  const session = useSession();
  const [cases, setCases] = useState<SurveillanceCase[]>([]);
  useEffect(() => {
    if (!SURVEILLANCE_ROLES.has(session.staff.role)) return;
    void actionList().then(setCases);
    // The ladder climbs with time, even without new data.
    const timer = setInterval(() => void actionList().then(setCases), 60_000);
    return () => clearInterval(timer);
  }, [session, dataVersion]);
  if (!cases.length) return null;
  const top = cases[0]!;
  return (
    <a className="surv-banner" href="#/surveillance">
      <strong>{t("surv.banner", { n: cases.length })}</strong>
      <span>{top.level ? t(`surv.level.${top.level}` as MessageKey) : t("surv.msppDue")}</span>
    </a>
  );
}

/** The patient's surveillance cases, on the patient page. */
export function PatientCases({ patientId }: { patientId: string }) {
  const { t, dataVersion, fmtTime } = useApp();
  const [cases, setCases] = useState<SurveillanceCase[]>([]);
  useEffect(() => void casesFor(patientId).then(setCases), [patientId, dataVersion]);
  if (!cases.length) return null;
  return (
    <section className="panel surv-panel">
      <h2>{t("surv.title")}</h2>
      <ul className="plain-list">
        {cases.map((c) => (
          <li key={c.caseId}>
            <a href={`#/surveillance/${c.caseId}`} className="row-between">
              <span>
                <strong>{caseLabel(t, c)}</strong>
                <small className="block muted">{fmtTime(c.openedAt)}</small>
              </span>
              <span className="stack-tight end">
                {c.level && <span className={`tag ${LEVEL_TONE[c.level]}`}>{t(`surv.level.${c.level}` as MessageKey)}</span>}
                {c.msppDue && <span className="tag tag-danger">{t("surv.msppDue")}</span>}
                {!c.level && !c.msppDue && <span className="tag">{t(c.closedAt ? (`surv.outcome.${c.outcome ?? "other"}` as MessageKey) : "surv.declared")}</span>}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
