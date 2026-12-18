import { localDay, noShowRate, scheduleSummary, type MessageKey, type VisitStatus } from "@swen/core";
import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Section, Stat } from "@/components/ui";
import { db } from "@/lib/db";
import { currentFacility } from "@/lib/facility";
import { getI18n } from "@/lib/locale";

const hour = (d: Date) => new Intl.DateTimeFormat("fr-HT", { timeZone: "America/Port-au-Prince", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);

/** The schedule: next two weeks, one day's list, and how many patients did not come. */
export default async function AppointmentsPage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const { t } = await getI18n();
  const { facility } = await currentFacility();
  if (!facility) return null;
  const now = new Date();
  const today = localDay(now);
  const q = (await searchParams).day;
  const day = q && /^\d{4}-\d{2}-\d{2}$/.test(q) ? q : today;
  const visits = await db().visit.findMany({
    where: { facilityId: facility.id, scheduledFor: { gte: new Date(now.getTime() - 31 * 86_400_000), lt: new Date(now.getTime() + 60 * 86_400_000) } },
    orderBy: { scheduledFor: "asc" },
    select: { id: true, patientId: true, status: true, scheduledFor: true, service: true, note: true },
  });
  const asCore = visits.map((v) => ({ ...v, status: v.status as VisitStatus, scheduledFor: v.scheduledFor!.toISOString() }));
  const past30 = asCore.filter((v) => Date.parse(v.scheduledFor) >= now.getTime() - 30 * 86_400_000);
  const rate = noShowRate(past30, now);
  const days = Array.from({ length: 14 }, (_, i) => localDay(new Date(now.getTime() + i * 86_400_000)));
  const byDay = new Map<string, typeof asCore>();
  for (const v of asCore) byDay.set(localDay(v.scheduledFor), [...(byDay.get(localDay(v.scheduledFor)) ?? []), v]);
  const list = byDay.get(day) ?? [];
  const people = new Map(
    (await db().patient.findMany({ where: { facilityId: facility.id, id: { in: [...new Set(list.map((v) => v.patientId))] } }, select: { id: true, givenName: true, familyName: true, number: true, phone: true } })).map((p) => [p.id, p]),
  );
  const todaySum = scheduleSummary(byDay.get(today) ?? []);
  return (
    <>
      <AutoRefresh seconds={120} />
      <div className="page-head">
        <h1>{t("dash.appt.title")}</h1>
      </div>
      <div className="stats">
        <Stat label={t("dash.appt.today")} value={todaySum.booked + todaySum.arrived} />
        <Stat label={t("appt.missed")} value={todaySum.missed} />
        <Stat label={t("dash.appt.next14")} value={days.reduce((n, d) => n + (byDay.get(d) ?? []).filter((v) => v.status === "booked").length, 0)} />
        <Stat label={t("dash.appt.noShow30")} value={rate == null ? "—" : `${Math.round(rate * 100)} %`} tone={rate != null && rate > 0.25 ? "medium" : "ok"} />
      </div>
      <Section title={t("dash.appt.next14")}>
        <div className="day-strip">
          {days.map((d) => {
            const n = (byDay.get(d) ?? []).filter((v) => v.status !== "cancelled").length;
            return (
              <Link key={d} href={`/appointments?day=${d}`} className={`day-cell ${d === day ? "on" : ""}`}>
                <small>{new Intl.DateTimeFormat("fr-HT", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`))}</small>
                <strong>{n}</strong>
              </Link>
            );
          })}
        </div>
      </Section>
      <Section title={`${day} (${list.length})`}>
        {list.length === 0 ? (
          <p className="muted">{t("appt.none")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <tbody>
                {list.map((v) => {
                  const p = people.get(v.patientId);
                  return (
                    <tr key={v.id} className={v.status === "missed" ? "row-alert" : undefined}>
                      <td>{hour(new Date(v.scheduledFor))}</td>
                      <td>
                        <Link href={`/patients/${v.patientId}`}>{p ? `${p.givenName} ${p.familyName}` : "—"}</Link>
                        {p?.number && <small className="muted"> · {p.number}</small>}
                      </td>
                      <td>{p?.phone ?? ""}</td>
                      <td>
                        {v.service}
                        {v.note && v.note !== "arrived_as_walk_in" && <small className="block muted">{v.note}</small>}
                      </td>
                      <td>{t(`visit.status.${v.status}` as MessageKey)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}
