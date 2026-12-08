import { Fragment } from "react";
import { AGE_GROUPS, type MessageKey } from "@swen/core";
import { Section, Stat } from "@/components/ui";
import { db } from "@/lib/db";
import { currentFacility } from "@/lib/facility";
import { getI18n } from "@/lib/locale";
import { loadMonthReport } from "@/lib/mspp";
import { PrintButton } from "@/components/PrintButton";

const thisMonth = () => {
  const d = new Date(Date.now() - 5 * 3_600_000); // Haiti time
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

/** The monthly report for MSPP: counts only, printable, downloadable as CSV. */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { t } = await getI18n();
  const { facility } = await currentFacility();
  if (!facility) return null;
  const month = /^\d{4}-\d{2}$/.test((await searchParams).month ?? "") ? (await searchParams).month! : thisMonth();
  const r = await loadMonthReport(db(), facility.id, month);
  if (!r) return null;
  const g = r.consultations.grid;
  const sum = (sex: "F" | "M" | "U") => AGE_GROUPS.reduce((s, a) => s + g[a][sex], 0);
  return (
    <>
      <div className="page-head no-print">
        <h1>{t("report.title")}</h1>
        <form className="row-tight">
          <input type="month" name="month" defaultValue={month} aria-label={t("report.month")} />
          <button className="btn btn-secondary">{t("report.show")}</button>
          <a className="btn btn-secondary" href={`/api/export/mspp?month=${month}`}>
            CSV
          </a>
          <PrintButton label={t("report.print")} />
        </form>
      </div>
      <div className="print-head">
        <strong>{facility.name}</strong> — {t("report.title")} — {month}
      </div>
      <div className="stats">
        <Stat label={t("report.visits")} value={r.consultations.total} />
        <Stat label={t("report.newPatients")} value={r.consultations.newPatients} />
        <Stat label={t("report.admissions")} value={r.hospital.admissions} />
        <Stat label={t("report.deaths")} value={r.deaths.total} tone={r.deaths.total ? "medium" : "ok"} />
      </div>

      <Section title={t("report.consultations")}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th />
                {AGE_GROUPS.map((a) => (
                  <th key={a} className="num">
                    {t(`report.age.${a}` as MessageKey)}
                  </th>
                ))}
                <th className="num">{t("report.total")}</th>
              </tr>
            </thead>
            <tbody>
              {(["F", "M", "U"] as const).map((s) => (
                <tr key={s}>
                  <td>{t(`patients.sex.${s}` as MessageKey)}</td>
                  {AGE_GROUPS.map((a) => (
                    <td key={a} className="num">
                      {g[a][s]}
                    </td>
                  ))}
                  <td className="num">
                    <strong>{sum(s)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title={t("report.topDx")}>
        {r.topDiagnoses.length === 0 ? (
          <p className="muted">{t("common.none")}</p>
        ) : (
          <table>
            <tbody>
              {r.topDiagnoses.map((d) => (
                <tr key={d.code ?? d.label}>
                  <td>
                    {d.code && <strong>{d.code} </strong>}
                    {d.label}
                    {d.notifiable && <span className="warn"> · {t("report.notifiable")}</span>}
                  </td>
                  <td className="num">{d.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title={t("report.notifiableTitle")}>
        {r.notifiable.length === 0 ? (
          <p className="muted">{t("common.none")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("dash.surv.disease")}</th>
                  {AGE_GROUPS.map((a) => (
                    <th key={a} className="num">
                      {t(`report.age.${a}` as MessageKey)}
                    </th>
                  ))}
                  <th className="num">{t("report.cases")}</th>
                  <th className="num">{t("surv.outcome.ruled_out")}</th>
                </tr>
              </thead>
              <tbody>
                {r.notifiable.map((n) => (
                  <tr key={n.trigger}>
                    <td>{n.trigger.startsWith("syn:") ? t(`syn.${n.trigger.slice(4)}` as MessageKey) : `${n.trigger} ${n.label}`}</td>
                    {AGE_GROUPS.map((a) => (
                      <td key={a} className="num">
                        {n.byAge[a] || ""}
                      </td>
                    ))}
                    <td className="num">
                      <strong>{n.cases}</strong>
                    </td>
                    <td className="num">{n.ruledOut || ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title={t("report.hospital")}>
        <dl className="facts">
          <dt>{t("report.admissions")}</dt>
          <dd>{r.hospital.admissions}</dd>
          <dt>{t("stay.status.discharged")}</dt>
          <dd>{r.hospital.discharged}</dd>
          <dt>{t("stay.status.referred")}</dt>
          <dd>{r.hospital.referred}</dd>
          <dt>{t("stay.status.left")}</dt>
          <dd>{r.hospital.left}</dd>
          <dt>{t("stay.status.died")}</dt>
          <dd>{r.hospital.died}</dd>
          <dt>{t("report.bedDays")}</dt>
          <dd>{r.hospital.bedDays}</dd>
          <dt>{t("dash.beds.alos")}</dt>
          <dd>{r.hospital.averageStay == null ? "—" : t("dash.beds.days", { n: r.hospital.averageStay })}</dd>
        </dl>
      </Section>

      <Section title={t("report.deaths")}>
        <dl className="facts">
          <dt>{t("report.total")}</dt>
          <dd>{r.deaths.total}</dd>
          <dt>{t("report.deathsLt48")}</dt>
          <dd>{r.deaths.within48h}</dd>
          <dt>{t("report.deathsGt48")}</dt>
          <dd>{r.deaths.after48h}</dd>
          <dt>{t("report.deathsOutside")}</dt>
          <dd>{r.deaths.outsideStay}</dd>
          {Object.entries(r.deaths.byManner).map(([m, n]) => (
            <Fragment key={m}>
              <dt>{t(`death.manner.${m}` as MessageKey)}</dt>
              <dd>{n}</dd>
            </Fragment>
          ))}
        </dl>
        {r.deaths.topCauses.length > 0 && (
          <table>
            <tbody>
              {r.deaths.topCauses.map((c) => (
                <tr key={c.cause}>
                  <td>{c.cause}</td>
                  <td className="num">{c.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title={t("report.lab")}>
        {r.lab.length === 0 ? (
          <p className="muted">{t("common.none")}</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>{t("dash.lab.test")}</th>
                <th className="num">{t("report.done")}</th>
                <th className="num">{t("report.positive")}</th>
              </tr>
            </thead>
            <tbody>
              {r.lab.map((l) => (
                <tr key={l.test}>
                  <td>{l.label}</td>
                  <td className="num">{l.done}</td>
                  <td className="num">{l.positive == null ? "" : `${l.positive} (${Math.round((l.positive / l.done) * 100)}%)`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title={t("report.referrals")}>
        {r.referrals.total === 0 ? (
          <p className="muted">{t("common.none")}</p>
        ) : (
          <table>
            <tbody>
              {r.referrals.byDestination.map((d) => (
                <tr key={d.to}>
                  <td>{d.to}</td>
                  <td className="num">{d.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      <p className="muted small">{t("report.note")}</p>
    </>
  );
}
