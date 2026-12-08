import { ageInYears, compareQueue, localDay, minutesPastTarget, minutesSince, type MessageKey, type Visit, type VisitStatus } from "@swen/core";
import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Section, Stat } from "@/components/ui";
import { db } from "@/lib/db";
import { currentFacility } from "@/lib/facility";
import { getI18n } from "@/lib/locale";
import { toVisit } from "@/lib/sync";

const GROUPS: { status: VisitStatus[]; title: MessageKey }[] = [
  { status: ["waiting"], title: "queue.waiting" },
  { status: ["triaged"], title: "queue.triaged" },
  { status: ["consulting"], title: "queue.consulting" },
  { status: ["done", "left"], title: "queue.done" },
];

/** Today's waiting queue, as the tablets see it, refreshed every 30 seconds. */
export default async function QueuePage() {
  const { t, fmtDateTime } = await getI18n();
  const { facility } = await currentFacility();
  if (!facility) return null;
  const tz = facility.timeZone ?? undefined;
  const today = localDay(new Date(), tz);
  const rows = await db().visit.findMany({
    where: { facilityId: facility.id, arrivedAt: { gte: new Date(Date.now() - 36 * 3_600_000) } },
    include: { patient: { select: { id: true, givenName: true, familyName: true, number: true, birthYear: true, sex: true } } },
  });
  const visits = rows.filter((r) => r.arrivedAt && localDay(r.arrivedAt, tz) === today).map((r) => ({ v: toVisit(r), p: r.patient }));
  const now = Date.now();
  const late = visits.filter(({ v }) => minutesPastTarget(v, now) != null).length;
  const waiting = visits.filter(({ v }) => v.status === "waiting" || v.status === "triaged").length;
  const seen = visits.filter(({ v }) => v.status === "done").length;

  return (
    <>
      <AutoRefresh seconds={30} />
      <div className="page-head">
        <h1>{t("queue.title")}</h1>
        <span className="muted small">{fmtDateTime(new Date())}</span>
      </div>
      <div className="stats">
        <Stat label={t("dash.queue.arrived")} value={visits.length} />
        <Stat label={t("dash.queue.waiting")} value={waiting} tone={waiting ? "medium" : "ok"} />
        <Stat label={t("dash.queue.late")} value={late} tone={late ? "high" : "ok"} />
        <Stat label={t("queue.done")} value={seen} />
      </div>
      {visits.length === 0 ? (
        <p className="muted">{t("queue.empty")}</p>
      ) : (
        GROUPS.map((g) => {
          const list = visits.filter(({ v }) => g.status.includes(v.status)).sort((a, b) => compareQueue(a.v as Visit, b.v as Visit));
          if (!list.length) return null;
          return (
            <Section key={g.title} title={`${t(g.title)} (${list.length})`}>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{t("triage.color")}</th>
                      <th>{t("dash.name")}</th>
                      <th>{t("visit.service")}</th>
                      <th>{t("visit.complaint")}</th>
                      <th className="num">{t("dash.queue.waited")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map(({ v, p }) => {
                      const waited = minutesSince(v.arrivedAt, now);
                      const pastTarget = minutesPastTarget(v, now);
                      const age = ageInYears(p.birthYear);
                      return (
                        <tr key={v.id}>
                          <td>
                            <span className={`tri tri-${v.triageColor ?? "none"}`}>{v.triageColor ? t(`triage.short.${v.triageColor}` as MessageKey) : "—"}</span>
                            {v.kind === "emergency" && <span className="pill pill-high"> {t("visit.kind.emergency")}</span>}
                          </td>
                          <td>
                            <Link href={`/patients/${p.id}`}>
                              {p.givenName} {p.familyName}
                            </Link>
                            <small className="muted"> {[p.number, age != null ? t("patients.age", { n: age }) : null].filter(Boolean).join(" · ")}</small>
                          </td>
                          <td>{v.service}</td>
                          <td>{v.chiefComplaint ?? "—"}</td>
                          <td className="num">
                            {v.status === "done" || v.status === "left"
                              ? v.status === "left"
                                ? t("visit.status.left")
                                : "—"
                              : waited != null
                                ? t("common.minutes", { n: waited })
                                : "—"}
                            {pastTarget != null && <span className="pill pill-high"> {t("queue.late", { time: t("common.minutes", { n: pastTarget }) })}</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Section>
          );
        })
      )}
    </>
  );
}
