import { dayOfStay, type MessageKey } from "@swen/core";
import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Section, Stat } from "@/components/ui";
import { db } from "@/lib/db";
import { currentFacility } from "@/lib/facility";
import { getI18n } from "@/lib/locale";
import { staffNames } from "@/lib/queries";

/** Who is in which bed now, and the week's movements. */
export default async function BedsPage() {
  const { t, fmtDateTime } = await getI18n();
  const { facility } = await currentFacility();
  if (!facility) return null;
  const now = new Date();
  const week = new Date(now.getTime() - 7 * 86_400_000);
  const month = new Date(now.getTime() - 30 * 86_400_000);
  const [current, admitted7, out30, referrals, names] = await Promise.all([
    db().admission.findMany({ where: { facilityId: facility.id, status: "admitted" }, orderBy: [{ ward: "asc" }, { bed: "asc" }] }),
    db().admission.count({ where: { facilityId: facility.id, admittedAt: { gte: week } } }),
    db().admission.findMany({ where: { facilityId: facility.id, status: { not: "admitted" }, dischargedAt: { gte: month } }, select: { admittedAt: true, dischargedAt: true } }),
    db().admission.findMany({ where: { facilityId: facility.id, status: "referred", counterReferral: null }, orderBy: { dischargedAt: "desc" }, take: 50 }),
    staffNames(db(), facility.id),
  ]);
  const ids = [...new Set([...current, ...referrals].map((a) => a.patientId))];
  const people = new Map((await db().patient.findMany({ where: { facilityId: facility.id, id: { in: ids } }, select: { id: true, givenName: true, familyName: true, number: true } })).map((p) => [p.id, p]));
  const out7 = out30.filter((a) => a.dischargedAt! >= week).length;
  const alos = out30.length ? out30.reduce((s, a) => s + (a.dischargedAt!.getTime() - a.admittedAt.getTime()) / 86_400_000, 0) / out30.length : null;
  const byWard = new Map<string, typeof current>();
  for (const a of current) byWard.set(a.ward, [...(byWard.get(a.ward) ?? []), a]);
  const person = (id: string) => {
    const p = people.get(id);
    return (
      <Link href={`/patients/${id}`}>
        {p ? `${p.givenName} ${p.familyName}` : "—"}
        {p?.number ? <small className="muted"> · {p.number}</small> : null}
      </Link>
    );
  };
  return (
    <>
      <AutoRefresh seconds={60} />
      <div className="page-head">
        <h1>{t("dash.beds.title")}</h1>
      </div>
      <div className="stats">
        <Stat label={t("dash.beds.admitted")} value={current.length} />
        <Stat label={t("dash.beds.in7")} value={admitted7} />
        <Stat label={t("dash.beds.out7")} value={out7} />
        <Stat label={t("dash.beds.alos")} value={alos == null ? "—" : t("dash.beds.days", { n: alos.toFixed(1) })} />
      </div>
      {current.length === 0 && <p className="muted">{t("handover.none")}</p>}
      {[...byWard.entries()].map(([ward, list]) => (
        <Section key={ward} title={`${ward} (${list.length})`}>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("patients.bed")}</th>
                  <th>{t("handover.patient")}</th>
                  <th>{t("stay.reason")}</th>
                  <th className="num">{t("stay.day", { n: "" }).trim()}</th>
                  <th>{t("stay.admitted")}</th>
                </tr>
              </thead>
              <tbody>
                {[...list]
                  .sort((a, b) => (a.bed ?? "").localeCompare(b.bed ?? "", undefined, { numeric: true }))
                  .map((a) => (
                    <tr key={a.id}>
                      <td>{a.bed ?? "—"}</td>
                      <td>{person(a.patientId)}</td>
                      <td>{a.reason}</td>
                      <td className="num">{dayOfStay({ admittedAt: a.admittedAt.toISOString() }, now)}</td>
                      <td>
                        {fmtDateTime(a.admittedAt)}
                        <br />
                        <small className="muted">{names.get(a.admittedBy) ?? ""}</small>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </Section>
      ))}
      <Section title={`${t("dash.beds.referralsOpen")} (${referrals.length})`}>
        {referrals.length === 0 ? (
          <p className="muted">{t("common.none")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <tbody>
                {referrals.map((a) => (
                  <tr key={a.id}>
                    <td>{person(a.patientId)}</td>
                    <td>{a.referTo}</td>
                    <td>{a.referUrgency ? t(`refer.urg.${a.referUrgency}` as MessageKey) : ""}</td>
                    <td>{a.dischargedAt ? fmtDateTime(a.dischargedAt) : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}
