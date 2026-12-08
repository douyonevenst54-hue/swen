import { certificateNumber, needsClearance, type MessageKey } from "@swen/core";
import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Section, Stat } from "@/components/ui";
import { db } from "@/lib/db";
import { currentFacility } from "@/lib/facility";
import { legalOverview } from "@/lib/legal";
import { getI18n } from "@/lib/locale";

/** For the director: deaths and causes, bodies in the facility, medico-legal cases, patients in custody. */
export default async function LegalPage() {
  const { t, fmtDateTime } = await getI18n();
  const { facility } = await currentFacility();
  if (!facility) return null;
  const now = new Date();
  const o = await legalOverview(db(), facility.id, now);
  const ids = [...new Set([...o.deaths.map((x) => x.death.patientId), ...o.custody.map((x) => x.c.patientId), ...o.medicoLegal.map((c) => c.patientId)])];
  const people = new Map((await db().patient.findMany({ where: { facilityId: facility.id, id: { in: ids } }, select: { id: true, givenName: true, familyName: true, number: true } })).map((p) => [p.id, p]));
  const person = (id: string) => {
    const p = people.get(id);
    return <Link href={`/patients/${id}`}>{p ? `${p.givenName} ${p.familyName}` : "—"}</Link>;
  };
  const last30 = o.deaths.filter((x) => Date.parse(x.death.diedAt) >= now.getTime() - 30 * 86_400_000);
  const here = o.deaths.filter((x) => x.body.place !== "released");
  return (
    <>
      <AutoRefresh seconds={60} />
      <div className="page-head">
        <h1>{t("dash.legal.title")}</h1>
      </div>
      <div className="stats">
        <Stat label={t("dash.legal.deaths30")} value={last30.length} />
        <Stat label={t("dash.legal.bodies")} value={here.length} tone={here.some((x) => x.body.unclaimed) ? "high" : "ok"} />
        <Stat label={t("dash.legal.mlOpen")} value={o.medicoLegal.length} />
        <Stat label={t("dash.legal.custodyNow")} value={o.custody.length} tone={o.custody.some((x) => x.state.checkOverdueMin != null) ? "high" : "ok"} />
      </div>
      <Section title={`${t("dash.legal.bodies")} (${here.length})`}>
        {here.length === 0 ? (
          <p className="muted">{t("mortuary.empty")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <tbody>
                {here.map(({ death, body }) => (
                  <tr key={death.id} className={body.unclaimed ? "row-alert" : undefined}>
                    <td>{person(death.patientId)}</td>
                    <td>{fmtDateTime(new Date(death.diedAt))}</td>
                    <td>
                      {t(`mortuary.at.${body.place}` as MessageKey)}
                      {body.mortuarySpot ? ` · ${body.mortuarySpot}` : ""}
                    </td>
                    <td>
                      {body.unclaimed && <span className="danger">{t("mortuary.unclaimedTag")} </span>}
                      {body.familyLate && <span className="warn">{t("mortuary.familyTag")} </span>}
                      {needsClearance(death.manner) && !body.clearedAt && <span className="warn">{t("death.holdTag")}</span>}
                    </td>
                    <td className="num">{t("mortuary.hours", { n: body.hoursSinceDeath })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <Section title={t("dash.legal.deaths30")}>
        {last30.length === 0 ? (
          <p className="muted">{t("common.none")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("death.when")}</th>
                  <th>{t("handover.patient")}</th>
                  <th>{t("dash.legal.cause")}</th>
                  <th>{t("death.manner")}</th>
                  <th>N°</th>
                </tr>
              </thead>
              <tbody>
                {last30.map(({ death }) => (
                  <tr key={death.id}>
                    <td>{fmtDateTime(new Date(death.diedAt))}</td>
                    <td>{person(death.patientId)}</td>
                    <td>
                      {death.causeImmediate} {death.causeImmediateCode && <small className="muted">({death.causeImmediateCode})</small>}
                      {death.causeUnderlying && <small className="block muted">← {death.causeUnderlying}</small>}
                    </td>
                    <td>{t(`death.manner.${death.manner}` as MessageKey)}</td>
                    <td>{certificateNumber(death)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <Section title={`${t("dash.legal.custodyNow")} (${o.custody.length})`}>
        {o.custody.length === 0 ? (
          <p className="muted">{t("common.none")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <tbody>
                {o.custody.map(({ c, state }) => (
                  <tr key={c.id} className={state.checkOverdueMin != null ? "row-alert" : undefined}>
                    <td>{person(c.patientId)}</td>
                    <td>
                      {c.authority} {c.escortName && <small className="muted">· {c.escortName}</small>}
                    </td>
                    <td>{c.restrictions.map((r) => t(`custody.r.${r}` as MessageKey)).join(", ")}</td>
                    <td>{state.checkOverdueMin != null ? <span className="danger">{t("custody.checkDueLong", { n: state.checkOverdueMin })}</span> : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <Section title={`${t("dash.legal.mlOpen")} (${o.medicoLegal.length})`}>
        {o.medicoLegal.length === 0 ? (
          <p className="muted">{t("common.none")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <tbody>
                {o.medicoLegal.map((c) => (
                  <tr key={c.id}>
                    <td>{person(c.patientId)}</td>
                    <td>{c.kind ? t(`ml.kind.${c.kind}` as MessageKey) : ""}</td>
                    <td>{fmtDateTime(new Date(c.openedAt))}</td>
                    <td>{[c.authority, c.reference].filter(Boolean).join(" · ")}</td>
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
