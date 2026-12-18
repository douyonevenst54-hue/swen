import { CoverageRelation, localDay, type Insurer, type MessageKey } from "@swen/core";
import { useEffect, useState } from "react";
import { Banner, Field } from "../app/components";
import { useApp, useSession } from "../app/store";
import { COVERAGE_ROLES, currentCoverage, endCoverage, listInsurers, saveCoverage } from "../lib/insurance";

type Current = Awaited<ReturnType<typeof currentCoverage>>;

/** On the bill: the patient's insurance and the share it pays. */
export function CoverageBanner({ patientId }: { patientId: string }) {
  const { t, dataVersion } = useApp();
  const [cur, setCur] = useState<Current>(null);
  useEffect(() => void currentCoverage(patientId).then(setCur), [patientId, dataVersion]);
  if (!cur) return null;
  return <Banner tone="info">{t("ins.banner", { insurer: cur.insurer?.name ?? "?", member: cur.coverage.memberNumber, percent: cur.percent })}</Banner>;
}

/** On the patient page: the insurance in force, and recording or ending it (front desk, cash desk). */
export function InsurancePanel({ patientId }: { patientId: string }) {
  const { t, dataVersion, changed } = useApp();
  const session = useSession();
  const [cur, setCur] = useState<Current>(null);
  const [insurers, setInsurers] = useState<Insurer[]>([]);
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState({ insurerId: "", memberNumber: "", holderName: "", relation: "self" as (typeof CoverageRelation.options)[number], percent: "", validUntil: "" });
  useEffect(() => {
    void currentCoverage(patientId).then(setCur);
    void listInsurers().then((list) => {
      setInsurers(list);
      setF((x) => ({ ...x, insurerId: x.insurerId || list[0]?.id || "" }));
    });
  }, [patientId, dataVersion]);
  const canEdit = COVERAGE_ROLES.has(session.staff.role);
  if (!cur && (!canEdit || insurers.length === 0)) return null;
  return (
    <section className="panel ins-panel">
      <div className="row-between">
        <h2>{t("ins.title")}</h2>
        {canEdit && !editing && (
          <button className="link-button" onClick={() => setEditing(true)}>
            {cur ? t("ins.change") : t("ins.add")}
          </button>
        )}
      </div>
      {cur ? (
        <dl className="facts">
          <dt>{t("ins.insurer")}</dt>
          <dd>
            {cur.insurer?.name ?? "?"} · {cur.percent} %
          </dd>
          <dt>{t("ins.member")}</dt>
          <dd>{cur.coverage.memberNumber}</dd>
          {cur.coverage.holderName && (
            <>
              <dt>{t("ins.holder")}</dt>
              <dd>
                {cur.coverage.holderName} · {t(`ins.rel.${cur.coverage.relation}` as MessageKey)}
              </dd>
            </>
          )}
          {cur.coverage.validUntil && (
            <>
              <dt>{t("ins.validUntil")}</dt>
              <dd>{cur.coverage.validUntil}</dd>
            </>
          )}
        </dl>
      ) : (
        !editing && <p className="muted small">{t("ins.none")}</p>
      )}
      {editing && (
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!f.insurerId || !f.memberNumber.trim()) return;
            await saveCoverage(session, patientId, {
              insurerId: f.insurerId, memberNumber: f.memberNumber, holderName: f.holderName, relation: f.relation,
              coveragePercent: f.percent === "" ? null : Math.max(0, Math.min(100, Math.trunc(Number(f.percent)))), validUntil: f.validUntil || null,
            });
            setEditing(false);
            changed();
          }}
        >
          <Field label={t("ins.insurer")}>
            <select value={f.insurerId} onChange={(e) => setF({ ...f, insurerId: e.target.value })}>
              {insurers.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.coveragePercent} %)
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("ins.member")}>
            <input value={f.memberNumber} onChange={(e) => setF({ ...f, memberNumber: e.target.value })} maxLength={60} required />
          </Field>
          <div className="grid-2">
            <Field label={t("ins.holder")} hint={t("ins.holderHint")}>
              <input value={f.holderName} onChange={(e) => setF({ ...f, holderName: e.target.value })} maxLength={120} />
            </Field>
            <Field label={t("ins.relation")}>
              <select value={f.relation} onChange={(e) => setF({ ...f, relation: e.target.value as typeof f.relation })}>
                {CoverageRelation.options.map((r) => (
                  <option key={r} value={r}>
                    {t(`ins.rel.${r}` as MessageKey)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("ins.percent")} hint={t("ins.percentHint")}>
              <input type="number" inputMode="numeric" min={0} max={100} value={f.percent} onChange={(e) => setF({ ...f, percent: e.target.value })} />
            </Field>
            <Field label={t("ins.validUntil")} hint={t("common.optional")}>
              <input type="date" value={f.validUntil} min={localDay(new Date())} onChange={(e) => setF({ ...f, validUntil: e.target.value })} />
            </Field>
          </div>
          <button className="btn btn-primary" disabled={!f.memberNumber.trim() || !f.insurerId}>
            {t("common.save")}
          </button>
          {cur && (
            <button
              type="button"
              className="btn btn-quiet"
              onClick={async () => {
                await endCoverage(session, cur.coverage.id);
                setEditing(false);
                changed();
              }}
            >
              {t("ins.end")}
            </button>
          )}
          <button type="button" className="btn btn-quiet" onClick={() => setEditing(false)}>
            {t("common.back")}
          </button>
        </form>
      )}
    </section>
  );
}
