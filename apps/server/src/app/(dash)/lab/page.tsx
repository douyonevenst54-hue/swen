import { isCritical, labTest, latestResults, turnaroundMinutes, type LabFlag, type MessageKey } from "@swen/core";
import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Section, Stat } from "@/components/ui";
import { db } from "@/lib/db";
import { currentFacility } from "@/lib/facility";
import { getI18n } from "@/lib/locale";
import { toLabResult } from "@/lib/sync";

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
};

/** Lab overview: what is waiting, critical results, turnaround. */
export default async function LabPage() {
  const { t, fmtDateTime, locale } = await getI18n();
  const { facility } = await currentFacility();
  if (!facility) return null;
  const since = new Date(Date.now() - 7 * 86_400_000);
  const orders = await db().labOrder.findMany({
    where: { facilityId: facility.id, OR: [{ createdAt: { gte: since } }, { cancelledAt: null }] },
    orderBy: { createdAt: "desc" },
    take: 1000,
  });
  const results = orders.length ? await db().labResult.findMany({ where: { orderId: { in: orders.map((o) => o.id) } } }) : [];
  const latest = latestResults(results.map(toLabResult));
  const patients = await db().patient.findMany({ where: { facilityId: facility.id, id: { in: [...new Set(orders.map((o) => o.patientId))] } }, select: { id: true, givenName: true, familyName: true, number: true } });
  const person = new Map(patients.map((p) => [p.id, p]));
  const waiting = orders.filter((o) => !o.cancelledAt && !latest.has(o.id)).sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.createdAt.getTime() - b.createdAt.getTime());
  const done = orders.filter((o) => latest.has(o.id) && Date.parse(latest.get(o.id)!.createdAt) >= since.getTime());
  const today = new Date().toDateString();
  const todayCount = done.filter((o) => new Date(latest.get(o.id)!.createdAt).toDateString() === today).length;
  const critical = done.filter((o) => isCritical(latest.get(o.id)!.flag)).length;
  const tat = median(done.map((o) => turnaroundMinutes(o.createdAt.toISOString(), latest.get(o.id)!.createdAt)));
  const lang = locale === "en" ? "en" : locale === "fr" ? "fr" : "ht";
  const show = (code: string, value: string, unit: string | null | undefined) => {
    const test = labTest(code);
    const c = test?.kind === "choice" ? test.choices.find((x) => x.value === value) : null;
    return c ? c[lang] : [value, unit].filter(Boolean).join(" ");
  };
  const flagCell = (f: string | null | undefined) =>
    f && f !== "normal" ? <span className={isCritical(f as LabFlag) ? "danger" : "warn"}>{t(`lab.flag.${f}` as MessageKey)}</span> : null;
  const who = (pid: string) => {
    const p = person.get(pid);
    return <Link href={`/patients/${pid}`}>{p ? `${p.givenName} ${p.familyName}` : "—"}</Link>;
  };

  return (
    <>
      <AutoRefresh seconds={60} />
      <div className="page-head">
        <h1>{t("dash.lab.title")}</h1>
      </div>
      <div className="stats">
        <Stat label={t("dash.lab.waiting")} value={waiting.length} tone={waiting.some((o) => o.urgent) ? "medium" : "ok"} />
        <Stat label={t("dash.lab.today")} value={todayCount} />
        <Stat label={t("dash.lab.critical")} value={critical} tone={critical ? "high" : "ok"} />
        <Stat label={t("dash.lab.tat")} value={tat == null ? "—" : t("common.minutes", { n: tat })} />
      </div>
      <Section title={`${t("dash.lab.waiting")} (${waiting.length})`}>
        {waiting.length === 0 ? (
          <p className="muted">{t("lab.empty")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("dash.lab.test")}</th>
                  <th>{t("dash.surv.patient")}</th>
                  <th>{t("dash.lab.ordered")}</th>
                  <th>{t("dash.status")}</th>
                </tr>
              </thead>
              <tbody>
                {waiting.map((o) => (
                  <tr key={o.id} className={o.urgent ? "row-alert" : undefined}>
                    <td>
                      {o.label} {o.urgent && <strong className="danger">· {t("lab.urgent")}</strong>}
                    </td>
                    <td>{who(o.patientId)}</td>
                    <td>{fmtDateTime(o.createdAt)}</td>
                    <td>{t(o.collectedAt ? "lab.state.collected" : "lab.state.ordered")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <Section title={t("dash.lab.recent")}>
        {done.length === 0 ? (
          <p className="muted">{t("common.none")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("dash.lab.test")}</th>
                  <th>{t("dash.surv.patient")}</th>
                  <th>{t("dash.lab.result")}</th>
                  <th />
                  <th>{t("dash.when")}</th>
                  <th className="num">{t("dash.lab.tat")}</th>
                </tr>
              </thead>
              <tbody>
                {done.map((o) => {
                  const r = latest.get(o.id)!;
                  return (
                    <tr key={o.id} className={isCritical(r.flag) ? "row-alert" : undefined}>
                      <td>{o.label}</td>
                      <td>{who(o.patientId)}</td>
                      <td>
                        <strong>{show(o.testCode, r.value, r.unit)}</strong>
                        {r.note && <small className="muted"> · {r.note}</small>}
                      </td>
                      <td>{flagCell(r.flag)}</td>
                      <td>{fmtDateTime(new Date(r.createdAt))}</td>
                      <td className="num">{t("common.minutes", { n: turnaroundMinutes(o.createdAt.toISOString(), r.createdAt) })}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <p className="muted small">{t("dash.lab.rangesNote")}</p>
    </>
  );
}
