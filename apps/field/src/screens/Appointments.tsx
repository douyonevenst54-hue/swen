import { localDay, scheduleSummary, type MessageKey, type ServicePrice } from "@swen/core";
import { useEffect, useMemo, useState } from "react";
import { Banner, BottomNav, Empty, Field, TopBar } from "../app/components";
import { go } from "../app/router";
import { useApp, useSession } from "../app/store";
import { arrive, book, BOOKING_ROLES, cancelAppointment, markMissed } from "../lib/appointments";
import { consultationServices } from "../lib/billing";
import type { VisitRow } from "../lib/db";
import { appointmentsOn, getPatient, upcomingFor, type LocalPatient } from "../lib/repo";

const hour = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return localDay(d);
};

/** Book an appointment for a patient: day, time, service. */
export function BookScreen({ patientId }: { patientId: string }) {
  const { t, changed, fmtTime } = useApp();
  const session = useSession();
  const [patient, setPatient] = useState<LocalPatient | null>(null);
  const [services, setServices] = useState<ServicePrice[]>([]);
  const [day, setDay] = useState(() => addDays(localDay(new Date()), 1));
  const [time, setTime] = useState("08:00");
  // Start on the service last used at the front desk (same memory as check-in).
  const [service, setService] = useState(() => {
    try {
      return localStorage.getItem("swen.service") || t("visit.defaultService");
    } catch {
      return t("visit.defaultService");
    }
  });
  const [note, setNote] = useState("");
  const [taken, setTaken] = useState<VisitRow[]>([]);
  const [existing, setExisting] = useState<string | null>(null);
  useEffect(() => {
    void getPatient(session, patientId).then(setPatient);
    void consultationServices().then((s) => {
      setServices(s);
      // Keep the default when it is one of the services; otherwise start on the first one.
      setService((cur) => (s.length && !s.some((x) => x.name === cur) ? s[0]!.name : cur));
    });
  }, [patientId, session, t]);
  // How busy the chosen day already is.
  useEffect(() => void appointmentsOn(day).then((v) => setTaken(v.filter((x) => x.status === "booked"))), [day]);
  if (!BOOKING_ROLES.has(session.staff.role)) return <Empty>{t("appt.notAllowed")}</Empty>;
  const sameSlot = taken.filter((v) => hour(v.scheduledFor!) === time).length;
  return (
    <>
      <TopBar title={t("appt.book")} sub={patient ? `${patient.givenName} ${patient.familyName}` : undefined} backTo={`/patient/${patientId}`} />
      <main className="content narrow">
        {existing && <Banner tone="warn">{t("appt.already", { when: existing })}</Banner>}
        <form
          className="stack panel"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!service.trim() || !day || !time) return;
            const r = await book(session, patientId, { scheduledFor: new Date(`${day}T${time}`).toISOString(), service, note });
            if (r.existing) {
              setExisting(fmtTime(r.visit.scheduledFor!));
              return;
            }
            changed();
            go(`/appointments?day=${day}`);
          }}
        >
          <div className="grid-2">
            <Field label={t("appt.day")}>
              <input type="date" value={day} min={localDay(new Date())} onChange={(e) => setDay(e.target.value)} required />
            </Field>
            <Field label={t("appt.time")}>
              <input type="time" value={time} step={900} onChange={(e) => setTime(e.target.value)} required />
            </Field>
          </div>
          <p className="small muted">
            {t("appt.dayLoad", { n: taken.length })}
            {sameSlot > 0 && ` · ${t("appt.slotLoad", { n: sameSlot })}`}
          </p>
          <Field label={t("visit.service")}>
            {services.length ? (
              <select value={service} onChange={(e) => setService(e.target.value)}>
                {services.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            ) : (
              <input value={service} onChange={(e) => setService(e.target.value)} maxLength={80} required />
            )}
          </Field>
          <Field label={t("appt.note")} hint={t("common.optional")}>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
          </Field>
          <button className="btn btn-primary btn-lg">{t("appt.bookSave")}</button>
        </form>
      </main>
    </>
  );
}

/** A day's appointments: arrived, missed, cancelled; move between days. */
export function AppointmentsDay({ day: initial }: { day: string | null }) {
  const { t, dataVersion, changed } = useApp();
  const session = useSession();
  const today = localDay(new Date());
  const [day, setDay] = useState(initial && /^\d{4}-\d{2}-\d{2}$/.test(initial) ? initial : today);
  const [rows, setRows] = useState<{ v: VisitRow; p: LocalPatient | null }[] | null>(null);
  useEffect(() => {
    void appointmentsOn(day).then(async (vs) => setRows(await Promise.all(vs.map(async (v) => ({ v, p: await getPatient(session, v.patientId) })))));
  }, [day, session, dataVersion]);
  const summary = useMemo(() => scheduleSummary((rows ?? []).map((r) => r.v)), [rows]);
  const canAct = BOOKING_ROLES.has(session.staff.role);
  const past = day < today;
  return (
    <>
      <TopBar title={t("appt.title")} />
      <main className="content">
        <div className="day-nav">
          <button className="btn btn-quiet" onClick={() => setDay(addDays(day, -1))} aria-label={t("mar.prevDay")}>
            ‹
          </button>
          <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label={t("appt.day")} />
          <button className="btn btn-quiet" onClick={() => setDay(addDays(day, 1))} aria-label={t("mar.nextDay")}>
            ›
          </button>
          {day !== today && (
            <button className="link-button" onClick={() => setDay(today)}>
              {t("mar.today")}
            </button>
          )}
        </div>
        <p className="small muted pad-x">{t("appt.summary", { booked: summary.booked, arrived: summary.arrived, missed: summary.missed, cancelled: summary.cancelled })}</p>
        {rows === null ? null : rows.length === 0 ? (
          <Empty>{t("appt.none")}</Empty>
        ) : (
          <ul className="queue-list">
            {rows.map(({ v, p }) => (
              <li key={v.id} className={`queue-row ${v.status === "missed" || v.status === "cancelled" ? "muted" : ""}`}>
                <a href={`#/patient/${v.patientId}`} className="queue-main">
                  <span className="tri-chip tri-none">{hour(v.scheduledFor!)}</span>
                  <span>
                    <strong>{p ? `${p.givenName} ${p.familyName}` : "…"}</strong>
                    <small>{[p?.number, v.service, v.note && v.note !== "arrived_as_walk_in" ? v.note : null, p?.phone].filter(Boolean).join(" · ")}</small>
                  </span>
                  <span className="tag">{t(`visit.status.${v.status}` as MessageKey)}</span>
                </a>
                {canAct && v.status === "booked" && (
                  <div className="queue-actions">
                    {!(day > today) && (
                      <button className="btn btn-primary small" onClick={async () => (await arrive(session, v), changed())}>
                        {t("appt.arrived")}
                      </button>
                    )}
                    {(past || (day === today && Date.parse(v.scheduledFor!) < Date.now())) && (
                      <button className="btn btn-quiet small" onClick={async () => (await markMissed(session, v.id), changed())}>
                        {t("appt.missed")}
                      </button>
                    )}
                    <button className="btn btn-quiet small" onClick={async () => (await cancelAppointment(session, v.id), changed())}>
                      {t("appt.cancel")}
                    </button>
                  </div>
                )}
                {canAct && v.status === "missed" && (
                  <div className="queue-actions">
                    <a className="btn btn-quiet small" href={`#/patient/${v.patientId}/book`}>
                      {t("appt.rebook")}
                    </a>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </main>
      <BottomNav current="appointments" />
    </>
  );
}

/** On the patient page: next appointments and a button to book one. */
export function PatientAppointments({ patientId }: { patientId: string }) {
  const { t, dataVersion, fmtTime } = useApp();
  const session = useSession();
  const [rows, setRows] = useState<VisitRow[]>([]);
  useEffect(() => void upcomingFor(patientId).then(setRows), [patientId, dataVersion]);
  const canBook = BOOKING_ROLES.has(session.staff.role);
  if (!rows.length && !canBook) return null;
  return (
    <section className="panel appt-panel">
      <div className="row-between">
        <h2>{t("appt.upcoming")}</h2>
        {canBook && (
          <a className="link-button" href={`#/patient/${patientId}/book`}>
            {t("appt.book")}
          </a>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="muted small">{t("appt.noneUpcoming")}</p>
      ) : (
        <ul className="plain-list">
          {rows.map((v) => (
            <li key={v.id} className="row-between">
              <span>
                <strong>{fmtTime(v.scheduledFor!)}</strong> · {v.service}
                {v.note && <small className="block muted">{v.note}</small>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
