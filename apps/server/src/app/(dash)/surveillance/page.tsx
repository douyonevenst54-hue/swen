import { DASHBOARD_ACTOR_ID, findClusters, lastEpiWeeks, needsAction, weeklyCounts, type MessageKey, type SurveillanceCase } from "@swen/core";
import Link from "next/link";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Section, Stat } from "@/components/ui";
import { recordCaseStep } from "@/app/surveillance-actions";
import { db } from "@/lib/db";
import { currentFacility } from "@/lib/facility";
import { getI18n } from "@/lib/locale";
import { staffNames } from "@/lib/queries";
import { loadCases } from "@/lib/surveillance";

/** Disease surveillance for the director: cases waiting, possible outbreaks, weekly counts. */
export default async function SurveillancePage() {
  const { t, fmtDateTime } = await getI18n();
  const { facility } = await currentFacility();
  if (!facility) return null;
  const now = new Date();
  const cases = await loadCases(db(), facility.id, 60, now);
  const [names, patients] = await Promise.all([
    staffNames(db(), facility.id),
    db().patient.findMany({ where: { facilityId: facility.id, id: { in: [...new Set(cases.map((c) => c.patientId))] } }, select: { id: true, givenName: true, familyName: true, number: true } }),
  ]);
  const person = new Map(patients.map((p) => [p.id, p]));
  const who = (id: string) => (id === DASHBOARD_ACTOR_ID ? "Admin" : (names.get(id) ?? "—"));
  const label = (c: Pick<SurveillanceCase, "trigger" | "label">) => (c.trigger.startsWith("syn:") ? t(`syn.${c.trigger.slice(4)}` as MessageKey) : `${c.label} (${c.trigger})`);
  const todo = cases.filter(needsAction);
  const clusters = findClusters(cases, now);
  const weeks = lastEpiWeeks(8, now);
  const weekly = weeklyCounts(cases, weeks);
  const state = (c: SurveillanceCase) =>
    [
      c.level ? t(`surv.level.${c.level}` as MessageKey) : null,
      c.msppDue ? t("surv.msppDue") : null,
      c.closedAt ? `${t("surv.kind.closed")}: ${t(`surv.outcome.${c.outcome ?? "other"}` as MessageKey)}` : c.declaredAt ? t("surv.declared") : null,
    ]
      .filter(Boolean)
      .join(" · ");
  const patientCell = (c: SurveillanceCase) => {
    const p = person.get(c.patientId);
    return (
      <Link href={`/patients/${c.patientId}`}>
        {p ? `${p.givenName} ${p.familyName}` : "—"}
        {p?.number ? <small className="muted"> · {p.number}</small> : null}
      </Link>
    );
  };

  return (
    <>
      <AutoRefresh seconds={60} />
      <div className="page-head">
        <h1>{t("dash.surv.title")}</h1>
        <span className="muted small">{fmtDateTime(now)}</span>
      </div>
      <div className="stats">
        <Stat label={t("dash.surv.open")} value={todo.length} tone={todo.some((c) => c.level === "director" || c.msppDue) ? "high" : todo.length ? "medium" : "ok"} />
        <Stat label={t("surv.msppDue")} value={cases.filter((c) => c.msppDue).length} tone={cases.some((c) => c.msppDue) ? "high" : "ok"} />
        <Stat label={t("dash.surv.clusters")} value={clusters.length} tone={clusters.length ? "high" : "ok"} />
      </div>

      {clusters.length > 0 && (
        <Section title={t("dash.surv.clusters")}>
          <ul className="alert-list">
            {clusters.map((k) => (
              <li key={k.trigger}>{t("dash.surv.clusterLine", { label: label(k), n: k.count, since: fmtDateTime(new Date(k.since)) })}</li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={`${t("dash.surv.open")} (${todo.length})`}>
        {todo.length === 0 ? (
          <p className="muted">{t("surv.nothingToDo")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("dash.surv.disease")}</th>
                  <th>{t("dash.surv.patient")}</th>
                  <th>{t("dash.surv.opened")}</th>
                  <th>{t("dash.surv.state")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {todo.map((c) => (
                  <tr key={c.caseId} className={c.level === "director" || c.msppDue ? "row-alert" : undefined}>
                    <td>
                      <strong>{label(c)}</strong>
                      <br />
                      <small>{t(`surv.priority.${c.priority}` as MessageKey)}</small>
                    </td>
                    <td>{patientCell(c)}</td>
                    <td>
                      {fmtDateTime(new Date(c.openedAt))}
                      <br />
                      <small className="muted">{who(c.openedBy)}</small>
                    </td>
                    <td>{state(c)}</td>
                    <td>
                      {c.msppDue && (
                        <form action={recordCaseStep} className="inline-form">
                          <input type="hidden" name="caseId" value={c.caseId} />
                          <input type="hidden" name="kind" value="mspp_notified" />
                          <input name="note" required maxLength={500} placeholder={t("surv.msppHow")} aria-label={t("surv.msppHow")} />
                          <button className="btn btn-secondary" type="submit">
                            {t("dash.surv.recordMspp")}
                          </button>
                        </form>
                      )}
                      <form action={recordCaseStep} className="inline-form">
                        <input type="hidden" name="caseId" value={c.caseId} />
                        <input type="hidden" name="kind" value="closed" />
                        <select name="outcome" aria-label={t("surv.outcomeLabel")} defaultValue="confirmed">
                          {(["confirmed", "ruled_out", "other"] as const).map((o) => (
                            <option key={o} value={o}>
                              {t(`surv.outcome.${o}` as MessageKey)}
                            </option>
                          ))}
                        </select>
                        <button className="btn btn-secondary" type="submit">
                          {t("surv.close")}
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title={t("dash.surv.weekly")}>
        {weekly.length === 0 ? (
          <p className="muted">{t("dash.surv.none")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("dash.surv.disease")}</th>
                  {weeks.map((w) => (
                    <th key={w} className="num">
                      {w.slice(5)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {weekly.map((r) => (
                  <tr key={r.trigger}>
                    <td>{label(r)}</td>
                    {r.counts.map((n, i) => (
                      <td key={weeks[i]} className="num">
                        {n || ""}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title={t("dash.surv.all")}>
        {cases.length === 0 ? (
          <p className="muted">{t("dash.surv.none")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("dash.surv.disease")}</th>
                  <th>{t("dash.surv.patient")}</th>
                  <th>{t("dash.surv.opened")}</th>
                  <th>{t("dash.surv.state")}</th>
                </tr>
              </thead>
              <tbody>
                {cases.map((c) => (
                  <tr key={c.caseId}>
                    <td>{label(c)}</td>
                    <td>{patientCell(c)}</td>
                    <td>{fmtDateTime(new Date(c.openedAt))}</td>
                    <td>
                      {state(c)}
                      {c.events
                        .filter((e) => e.note)
                        .map((e) => (
                          <div key={e.id}>
                            <small className="muted">
                              {t(`surv.kind.${e.kind}` as MessageKey)}: {e.note} — {who(e.createdBy)}
                            </small>
                          </div>
                        ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <p className="muted small">{t("dash.surv.rulesNote")}</p>
    </>
  );
}
