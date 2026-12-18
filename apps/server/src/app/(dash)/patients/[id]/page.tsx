import { ageInYears, DASHBOARD_ACTOR_ID, dispensedByPrescription, isCritical, labTest, latestResults, prescriptionState, effectiveObservations, formatHtg, summarizeBill, voidedIds, type MessageKey, type MewsLevel, type PaymentMethod } from "@swen/core";
import { notFound } from "next/navigation";
import { MewsBadge, MewsTrend, Section, Stat } from "@/components/ui";
import { db } from "@/lib/db";
import { currentFacility } from "@/lib/facility";
import { getI18n } from "@/lib/locale";
import { staffNames } from "@/lib/queries";
import { resolveMewsConfig } from "@swen/core";

const fmt = (v: number | null, digits = 0) => (v == null ? "—" : v.toFixed(digits));

export default async function PatientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { t, fmtDateTime, locale } = await getI18n();
  const { facility } = await currentFacility();
  if (!facility || !/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const patient = await db().patient.findFirst({ where: { id, facilityId: facility.id } });
  if (!patient) notFound();
  const [observations, escalations, names, equipment, devices, visits, charges, payments, prescriptions, rxMovements, labOrders, labResults, stays, deathRow, legalRows, coverages] = await Promise.all([
    db().observation.findMany({ where: { patientId: id }, orderBy: { recordedAt: "desc" }, take: 200 }),
    db().escalation.findMany({ where: { patientId: id }, orderBy: { at: "desc" } }),
    staffNames(db(), facility.id),
    db().equipment.findMany({ where: { facilityId: facility.id }, select: { id: true, code: true } }),
    db().device.findMany({ where: { facilityId: facility.id }, select: { id: true, name: true } }),
    db().visit.findMany({ where: { patientId: id, facilityId: facility.id }, orderBy: { createdAt: "desc" }, take: 100 }),
    db().charge.findMany({ where: { patientId: id, facilityId: facility.id }, orderBy: { createdAt: "asc" } }),
    db().payment.findMany({ where: { patientId: id, facilityId: facility.id }, orderBy: { createdAt: "asc" } }),
    db().prescription.findMany({ where: { patientId: id, facilityId: facility.id }, orderBy: { createdAt: "desc" }, take: 100 }),
    db().stockMovement.findMany({ where: { patientId: id, facilityId: facility.id, prescriptionId: { not: null } }, select: { type: true, quantity: true, prescriptionId: true } }),
    db().labOrder.findMany({ where: { patientId: id, facilityId: facility.id }, orderBy: { createdAt: "desc" }, take: 100 }),
    db().labResult.findMany({ where: { patientId: id, facilityId: facility.id } }),
    db().admission.findMany({ where: { patientId: id, facilityId: facility.id }, orderBy: { admittedAt: "desc" } }),
    db().death.findFirst({ where: { patientId: id, facilityId: facility.id } }),
    db().legalCase.findMany({ where: { patientId: id, facilityId: facility.id }, orderBy: { openedAt: "desc" } }),
    db().coverage.findMany({ where: { patientId: id, facilityId: facility.id }, orderBy: { updatedAt: "desc" } }),
  ]);
  const insurerNames = new Map((await db().insurer.findMany({ where: { facilityId: facility.id, id: { in: coverages.map((c) => c.insurerId) } } })).map((i) => [i.id, i]));
  const labLatest = latestResults(labResults.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })));
  const labShow = (code: string, value: string, unit: string | null) => {
    const test = labTest(code);
    const c = test?.kind === "choice" ? test.choices.find((x) => x.value === value) : null;
    return c ? c[locale === "en" ? "en" : locale === "fr" ? "fr" : "ht"] : [value, unit].filter(Boolean).join(" ");
  };
  const given = dispensedByPrescription(rxMovements);
  const bill = summarizeBill(charges, payments.map((p) => ({ amount: p.amount, method: p.method as PaymentMethod })));
  const cancelledLines = voidedIds(charges);
  const identity: [MessageKey, string | null][] = [
    ["patients.number", patient.number],
    ["patients.otherNames", patient.otherNames],
    ["patients.birth", patient.birthDate ?? (patient.birthYear ? `${patient.birthYear}${patient.birthDatePrecision === "estimated" ? " (~)" : ""}` : null)],
    ["patients.phone", patient.phone],
    ["patients.commune", [patient.commune, patient.address].filter(Boolean).join(" · ") || null],
    ["patients.motherName", patient.motherName],
    ["patients.nationalId", patient.nationalId],
    ["patients.emergency", [patient.emergencyName, patient.emergencyRelation, patient.emergencyPhone].filter(Boolean).join(" · ") || null],
  ];
  const eqCode = new Map(equipment.map((e) => [e.id, e.code]));
  const devName = new Map(devices.map((d) => [d.id, d.name]));
  const cfg = resolveMewsConfig(facility.mewsConfig);
  const effective = effectiveObservations(observations);
  const supersededIds = new Set(observations.map((o) => o.supersedesId).filter(Boolean));
  const escByObs = new Map<string, typeof escalations>();
  for (const e of escalations) escByObs.set(e.observationId, [...(escByObs.get(e.observationId) ?? []), e]);
  const who = (by: string) => (by === DASHBOARD_ACTOR_ID ? "Admin" : (names.get(by) ?? "—"));
  const age = ageInYears(patient.birthYear);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>
            {patient.givenName} {patient.familyName}
          </h1>
          <p className="muted">
            {patient.ward || t("dash.outpatient")}
            {patient.bed ? ` · ${t("patients.bed")} ${patient.bed}` : ""}
            {patient.mrn ? ` · ${patient.mrn}` : ""}
            {age != null ? ` · ${t("patients.age", { n: age })}` : ""} · {t(`patients.sex.${patient.sex}` as MessageKey)}
            {patient.isPregnant ? ` · ${t("patients.pregnant")}` : ""}
            {patient.dischargedAt ? ` · ${t("patients.discharged")} ${fmtDateTime(patient.dischargedAt)}` : ""}
          </p>
        </div>
        <a className="btn btn-secondary" href={`/labels?type=cards&patient=${patient.id}`}>
          {t("dash.printCard")}
        </a>
        <a className="btn btn-secondary" href={`/api/export/fhir?patient=${patient.id}`}>
          {t("fhir.download")}
        </a>
      </div>

      <Section title={t("patients.section.identity")}>
        <dl className="facts">
          {identity
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k}>
                <dt>{t(k)}</dt>
                <dd>{v}</dd>
              </div>
            ))}
        </dl>
      </Section>

      <Section title={t("dash.visits")}>
        {visits.length === 0 ? (
          <p className="muted">{t("common.none")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("dash.when")}</th>
                  <th>{t("visit.kind")}</th>
                  <th>{t("visit.service")}</th>
                  <th>{t("visit.complaint")}</th>
                  <th>{t("triage.color")}</th>
                  <th>{t("dash.status")}</th>
                </tr>
              </thead>
              <tbody>
                {visits.map((v) => (
                  <tr key={v.id}>
                    <td>{fmtDateTime(v.arrivedAt ?? v.scheduledFor ?? v.createdAt)}</td>
                    <td>{t(`visit.kind.${v.kind}` as MessageKey)}</td>
                    <td>{v.service}</td>
                    <td>{v.chiefComplaint ?? "—"}</td>
                    <td>{v.triageColor ? <span className={`tri tri-${v.triageColor}`}>{t(`triage.short.${v.triageColor}` as MessageKey)}</span> : "—"}</td>
                    <td>{t(`visit.status.${v.status}` as MessageKey)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {deathRow && (
        <Section title={t("death.certificate")}>
          <dl className="facts">
            <dt>{t("death.when")}</dt>
            <dd>{fmtDateTime(deathRow.diedAt)}</dd>
            <dt>{t("death.causeA")}</dt>
            <dd>
              {deathRow.causeImmediate} {deathRow.causeImmediateCode ? `(${deathRow.causeImmediateCode})` : ""}
            </dd>
            {deathRow.causeUnderlying && (
              <>
                <dt>{t("death.causeC")}</dt>
                <dd>{deathRow.causeUnderlying}</dd>
              </>
            )}
            <dt>{t("death.manner")}</dt>
            <dd>{t(`death.manner.${deathRow.manner}` as MessageKey)}</dd>
          </dl>
        </Section>
      )}
      {legalRows.length > 0 && (
        <Section title={t("dash.legal.title")}>
          <ul>
            {legalRows.map((c) => (
              <li key={c.id}>
                {t(c.type === "custody" ? "custody.title" : "ml.title")}
                {c.kind ? ` · ${t(`ml.kind.${c.kind}` as MessageKey)}` : ""} · {fmtDateTime(c.openedAt)}
                {c.closedAt ? ` → ${fmtDateTime(c.closedAt)}` : ""}
                {c.authority ? ` · ${c.authority}` : ""}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={t("dash.beds.stays")}>
        {stays.length === 0 ? (
          <p className="muted">{t("common.none")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("stay.admitted")}</th>
                  <th>{t("stay.reason")}</th>
                  <th>{t("stay.outcome")}</th>
                  <th>{t("stay.summary")}</th>
                </tr>
              </thead>
              <tbody>
                {stays.map((a) => (
                  <tr key={a.id}>
                    <td>
                      {fmtDateTime(a.admittedAt)}
                      <br />
                      <small className="muted">
                        {a.ward}
                        {a.bed ? ` · ${a.bed}` : ""}
                      </small>
                    </td>
                    <td>{a.reason}</td>
                    <td>
                      {t(`stay.status.${a.status}` as MessageKey)}
                      {a.dischargedAt && <small className="muted block">{fmtDateTime(a.dischargedAt)}</small>}
                      {a.referTo && <small className="block">→ {a.referTo}</small>}
                      {a.followUpAt && (
                        <small className="block">
                          {t("stay.followUp")}: {fmtDateTime(a.followUpAt)}
                        </small>
                      )}
                    </td>
                    <td>
                      {a.dischargeDiagnosis && <strong className="block">{a.dischargeDiagnosis}</strong>}
                      {a.summary && <small className="pre">{a.summary}</small>}
                      {a.counterReferral && (
                        <small className="block">
                          <strong>{t("refer.counterTitle")}:</strong> {a.counterReferral}
                        </small>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title={t("lab.title")}>
        {labOrders.length === 0 ? (
          <p className="muted">{t("common.none")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("dash.when")}</th>
                  <th>{t("dash.lab.test")}</th>
                  <th>{t("dash.lab.result")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {labOrders.map((o) => {
                  const r = labLatest.get(o.id);
                  return (
                    <tr key={o.id} className={r && isCritical(r.flag as never) ? "row-alert" : undefined}>
                      <td>{fmtDateTime(o.createdAt)}</td>
                      <td>
                        {o.label}
                        {o.urgent && <small className="danger"> · {t("lab.urgent")}</small>}
                      </td>
                      <td>
                        {r ? <strong>{labShow(o.testCode, r.value, r.unit)}</strong> : t(o.cancelledAt ? "lab.state.cancelled" : o.collectedAt ? "lab.state.collected" : "lab.state.ordered")}
                        {r?.note && <small className="muted"> · {r.note}</small>}
                      </td>
                      <td>{r?.flag && r.flag !== "normal" ? t(`lab.flag.${r.flag}` as MessageKey) : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title={t("rx.prescriptions")}>
        {prescriptions.length === 0 ? (
          <p className="muted">{t("common.none")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("dash.when")}</th>
                  <th>{t("rx.title")}</th>
                  <th>{t("rx.quantity")}</th>
                  <th>{t("dash.status")}</th>
                </tr>
              </thead>
              <tbody>
                {prescriptions.map((p) => {
                  const g = given.get(p.id) ?? 0;
                  return (
                    <tr key={p.id}>
                      <td>
                        {fmtDateTime(p.createdAt)}
                        <br />
                        <small className="muted">{who(p.createdBy)}</small>
                      </td>
                      <td>
                        <strong>{p.drug}</strong>
                        <br />
                        <small>
                          {[p.dose, t(`rx.route.${p.route}` as MessageKey), t(`rx.freq.${p.frequency}` as MessageKey), p.durationDays ? t("rx.forDays", { n: p.durationDays }) : null, p.instructions].filter(Boolean).join(" · ")}
                        </small>
                        {p.allergyOverride && (
                          <>
                            <br />
                            <small className="danger">⚠ {p.allergyOverride}</small>
                          </>
                        )}
                      </td>
                      <td>{p.itemId ? `${g} / ${p.quantity}` : "—"}</td>
                      <td>
                        {t(`rx.state.${prescriptionState(p, g)}` as MessageKey)}
                        {p.cancelReason && (
                          <>
                            <br />
                            <small className="muted">{p.cancelReason}</small>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {coverages.length > 0 && (
        <Section title={t("ins.title")}>
          <ul>
            {coverages.map((c) => (
              <li key={c.id} className={c.active ? undefined : "muted"}>
                {insurerNames.get(c.insurerId)?.name ?? "?"} · {c.memberNumber} · {c.coveragePercent ?? insurerNames.get(c.insurerId)?.coveragePercent ?? 0} %
                {c.validUntil ? ` · ${t("ins.validUntil")} ${c.validUntil}` : ""}
                {!c.active && ` · ${t("dash.deactivate")}`}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={t("bill.title")}>
        {charges.length === 0 && payments.length === 0 ? (
          <p className="muted">{t("bill.empty")}</p>
        ) : (
          <>
            <div className="stats">
              <Stat label={t("bill.charged")} value={formatHtg(bill.charged)} />
              <Stat label={t("bill.paid")} value={formatHtg(bill.paid)} />
              {bill.waived !== 0 && <Stat label={t("bill.waived")} value={formatHtg(bill.waived)} />}
              <Stat label={t("bill.balance")} value={formatHtg(bill.balance)} tone={bill.balance > 0 ? "medium" : "ok"} />
            </div>
            <div className="table-wrap">
              <table>
                <tbody>
                  {charges
                    .filter((c) => !c.voidsId)
                    .map((c) => (
                      <tr key={c.id} className={cancelledLines.has(c.id) ? "muted" : ""} style={cancelledLines.has(c.id) ? { textDecoration: "line-through" } : undefined}>
                        <td>{fmtDateTime(c.createdAt)}</td>
                        <td>
                          {c.description}
                          {c.quantity > 1 ? ` × ${c.quantity}` : ""}
                        </td>
                        <td className="muted small">{who(c.createdBy)}</td>
                        <td className="num">{formatHtg(c.amount)}</td>
                      </tr>
                    ))}
                  {payments.map((p) => (
                    <tr key={p.id}>
                      <td>{fmtDateTime(p.createdAt)}</td>
                      <td>
                        {t(`method.${p.method}` as MessageKey)}
                        {p.reference ? ` · ${p.reference}` : ""} · {p.receiptNo}
                        {p.reason ? <small className="muted"> — {p.reason}</small> : null}
                      </td>
                      <td className="muted small">{who(p.createdBy)}</td>
                      <td className="num">−{formatHtg(p.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Section>

      <Section title={t("vitals.trend")}>
        <MewsTrend
          label={t("vitals.trend")}
          medium={cfg.levels.medium}
          high={cfg.levels.high}
          points={[...effective].reverse().map((o) => ({ t: o.recordedAt.getTime(), v: o.mewsTotal }))}
        />
        {effective.length < 2 && <p className="muted">{effective.length ? "" : t("patients.noVitals")}</p>}
      </Section>

      <Section title={t("vitals.history")}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t("dash.when")}</th>
                <th>{t("vitals.score")}</th>
                <th className="num">RR</th>
                <th className="num">HR</th>
                <th className="num">TA</th>
                <th className="num">T °C</th>
                <th className="num">SpO₂</th>
                <th>AVPU</th>
                <th>{t("dash.recordedBy")}</th>
                <th>{t("dash.device")}</th>
                <th>{t("dash.instrument")}</th>
                <th>{t("dash.scanned")}</th>
                <th>{t("escalation.title")}</th>
              </tr>
            </thead>
            <tbody>
              {observations.map((o) => {
                const superseded = supersededIds.has(o.id);
                const esc = escByObs.get(o.id) ?? [];
                return (
                  <tr key={o.id} className={superseded ? "muted" : `row-${o.mewsLevel}`} style={superseded ? { textDecoration: "line-through" } : undefined}>
                    <td>
                      {fmtDateTime(o.recordedAt)}
                      {o.supersedesId && <span className="pill"> {t("vitals.corrected")}</span>}
                    </td>
                    <td>
                      <MewsBadge total={o.mewsTotal} level={o.mewsLevel as MewsLevel} complete={o.mewsComplete} />
                    </td>
                    <td className="num">{fmt(o.rr)}</td>
                    <td className="num">{fmt(o.hr)}</td>
                    <td className="num">
                      {fmt(o.sbp)}/{fmt(o.dbp)}
                    </td>
                    <td className="num">{fmt(o.tempC, 1)}</td>
                    <td className="num">{fmt(o.spo2)}</td>
                    <td>{o.avpu ?? "—"}</td>
                    <td className="muted">{who(o.recordedBy)}</td>
                    <td className="muted small">{o.deviceId ? (devName.get(o.deviceId) ?? "—") : "—"}</td>
                    <td className="small">
                      {[...new Set(Object.values((o.equipment ?? {}) as Record<string, string>))].map((id) => eqCode.get(id) ?? "?").join(", ") || "—"}
                    </td>
                    <td>{o.patientScanned ? <span className="pill pill-ok">✓</span> : <span className="muted small">—</span>}</td>
                    <td className="small">
                      {esc.length
                        ? esc.map((e) => (
                            <div key={e.id}>
                              {t(`escalation.action.${e.action}` as MessageKey)} — {who(e.by)}, {fmtDateTime(e.at)}
                            </div>
                          ))
                        : o.mewsLevel !== "low" && !superseded
                          ? <span className="pill pill-high">{t("dash.unacknowledged")}</span>
                          : ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}
