import { formatHtg, type MessageKey } from "@swen/core";
import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { Section, Stat } from "@/components/ui";
import { createInsurer, prepareClaim, updateInsurer } from "@/app/insurance-actions";
import { unclaimedLines } from "@/lib/claims";
import { db } from "@/lib/db";
import { currentFacility } from "@/lib/facility";
import { getI18n } from "@/lib/locale";

const lastMonth = () => {
  const d = new Date(Date.now() - 5 * 3_600_000);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

/** Insurers, and claims to send them month by month. */
export default async function InsurancePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { t, fmtDateTime } = await getI18n();
  const { facility } = await currentFacility();
  if (!facility) return null;
  const q = (await searchParams).month;
  const month = q && /^\d{4}-\d{2}$/.test(q) ? q : lastMonth();
  const [insurers, claims, coverageCounts] = await Promise.all([
    db().insurer.findMany({ where: { facilityId: facility.id }, orderBy: { name: "asc" } }),
    db().claim.findMany({ where: { facilityId: facility.id }, orderBy: { createdAt: "desc" }, take: 50 }),
    db().coverage.groupBy({ by: ["insurerId"], where: { facilityId: facility.id, active: true }, _count: true }),
  ]);
  const insured = new Map(coverageCounts.map((c) => [c.insurerId, c._count]));
  const name = new Map(insurers.map((i) => [i.id, i.name]));
  const pending = await Promise.all(insurers.filter((i) => i.active).map(async (i) => ({ i, found: await unclaimedLines(db(), facility.id, i.id, month) })));
  const owed = claims.filter((c) => c.status === "submitted" || c.status === "partly_paid").reduce((s, c) => s + c.claimed - (c.paidAmount ?? 0), 0);
  return (
    <>
      <div className="page-head">
        <h1>{t("dash.ins.title")}</h1>
      </div>
      <div className="stats">
        <Stat label={t("dash.ins.insurers")} value={insurers.filter((i) => i.active).length} />
        <Stat label={t("dash.ins.coverage")} value={[...insured.values()].reduce((a, b) => a + b, 0)} />
        <Stat label={t("dash.ins.toClaim")} value={formatHtg(pending.reduce((s, p) => s + (p.found?.lines.reduce((x, l) => x + l.insurerShare, 0) ?? 0), 0))} />
        <Stat label={t("dash.ins.claimed")} value={formatHtg(owed)} tone={owed > 0 ? "medium" : "ok"} />
      </div>

      <Section title={t("dash.ins.claims")}>
        <form className="row-tight">
          <label>
            {t("dash.ins.period")} <input type="month" name="month" defaultValue={month} />
          </label>
          <button className="btn btn-secondary">{t("report.show")}</button>
        </form>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t("dash.ins.insurers")}</th>
                <th className="num">{t("dash.ins.lines")}</th>
                <th className="num">{t("dash.ins.toClaim")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {pending.map(({ i, found }) => (
                <tr key={i.id}>
                  <td>{i.name}</td>
                  <td className="num">{found?.lines.length ?? 0}</td>
                  <td className="num">{formatHtg(found?.lines.reduce((s, l) => s + l.insurerShare, 0) ?? 0)}</td>
                  <td>
                    {!!found?.lines.length && (
                      <form action={prepareClaim}>
                        <input type="hidden" name="insurerId" value={i.id} />
                        <input type="hidden" name="month" value={month} />
                        <button className="btn btn-primary btn-sm">{t("dash.ins.newClaim")}</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {claims.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("dash.ins.period")}</th>
                  <th>{t("dash.ins.insurers")}</th>
                  <th className="num">{t("dash.ins.claimed")}</th>
                  <th className="num">{t("dash.ins.paid")}</th>
                  <th>{t("dash.ins.status")}</th>
                </tr>
              </thead>
              <tbody>
                {claims.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link href={`/insurance/claims/${c.id}`}>{c.period}</Link>
                      <small className="block muted">{fmtDateTime(c.createdAt)}</small>
                    </td>
                    <td>{name.get(c.insurerId) ?? "—"}</td>
                    <td className="num">{formatHtg(c.claimed)}</td>
                    <td className="num">{c.paidAmount != null ? formatHtg(c.paidAmount) : ""}</td>
                    <td>{t(`dash.ins.status.${c.status}` as MessageKey)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">{t("dash.ins.note")}</p>
      </Section>

      <Section title={t("dash.ins.insurers")}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t("dash.ins.code")}</th>
                <th>{t("dash.ins.name")}</th>
                <th>{t("dash.ins.percent")}</th>
                <th className="num">{t("dash.ins.coverage")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {insurers.map((i) => (
                <tr key={i.id} className={i.active ? undefined : "muted"}>
                  <td>{i.code}</td>
                  <td>{i.name}</td>
                  <td>
                    <form action={updateInsurer} className="inline-form">
                      <input type="hidden" name="insurerId" value={i.id} />
                      <input name="coveragePercent" type="number" min={0} max={100} defaultValue={i.coveragePercent} aria-label={t("dash.ins.percent")} />
                      <button className="btn btn-secondary btn-sm">{t("common.save")}</button>
                    </form>
                  </td>
                  <td className="num">{insured.get(i.id) ?? 0}</td>
                  <td>
                    <form action={updateInsurer}>
                      <input type="hidden" name="insurerId" value={i.id} />
                      <input type="hidden" name="active" value={i.active ? "0" : "1"} />
                      <button className="btn btn-secondary btn-sm">{i.active ? t("dash.deactivate") : t("dash.activate")}</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ActionForm action={createInsurer} submitLabel={t("dash.ins.add")} className="inline-form">
          <input name="code" placeholder={t("dash.ins.code")} aria-label={t("dash.ins.code")} required maxLength={30} />
          <input name="name" placeholder={t("dash.ins.name")} aria-label={t("dash.ins.name")} required maxLength={120} />
          <input name="coveragePercent" type="number" min={0} max={100} defaultValue={80} aria-label={t("dash.ins.percent")} />
        </ActionForm>
      </Section>
    </>
  );
}
