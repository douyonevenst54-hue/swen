import { formatHtg, type MessageKey } from "@swen/core";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/PrintButton";
import { Section, Stat } from "@/components/ui";
import { recordClaimPayment, rejectClaimLine, submitClaim } from "@/app/insurance-actions";
import { db } from "@/lib/db";
import { currentFacility } from "@/lib/facility";
import { getI18n } from "@/lib/locale";

/** One claim: the frozen lines, what the insurer refused, sending it, and its payment. */
export default async function ClaimPage({ params }: { params: Promise<{ id: string }> }) {
  const { t, fmtDateTime } = await getI18n();
  const { facility } = await currentFacility();
  if (!facility) return null;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const claim = await db().claim.findFirst({ where: { id, facilityId: facility.id }, include: { lines: { orderBy: { date: "asc" } } } });
  if (!claim) notFound();
  const insurer = await db().insurer.findUnique({ where: { id: claim.insurerId } });
  const people = new Map(
    (await db().patient.findMany({ where: { facilityId: facility.id, id: { in: [...new Set(claim.lines.map((l) => l.patientId))] } }, select: { id: true, givenName: true, familyName: true, number: true } })).map((p) => [p.id, p]),
  );
  const outstanding = claim.claimed - (claim.paidAmount ?? 0);
  return (
    <>
      <div className="page-head no-print">
        <h1>
          <Link href="/insurance">{t("dash.ins.claims")}</Link> · {insurer?.name} · {claim.period}
        </h1>
        <span className="row-tight">
          <a className="btn btn-secondary" href={`/api/export/claim?id=${claim.id}`}>
            CSV
          </a>
          <PrintButton label={t("report.print")} />
        </span>
      </div>
      <div className="print-head">
        <strong>{facility.name}</strong> — {insurer?.name} ({insurer?.code}) — {claim.period} {claim.reference ? `— ${claim.reference}` : ""}
      </div>
      <div className="stats">
        <Stat label={t("dash.ins.total")} value={formatHtg(claim.total)} />
        <Stat label={t("dash.ins.claimed")} value={formatHtg(claim.claimed)} />
        <Stat label={t("dash.ins.paid")} value={formatHtg(claim.paidAmount ?? 0)} tone={outstanding > 0 && claim.status !== "draft" ? "medium" : "ok"} />
        <Stat label={t("dash.ins.status")} value={t(`dash.ins.status.${claim.status}` as MessageKey)} />
      </div>
      <Section title={`${t("dash.ins.lines")} (${claim.lines.length})`}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t("dash.when")}</th>
                <th>{t("dash.ins.patient")}</th>
                <th>{t("ins.member")}</th>
                <th>{t("dash.billing.code")}</th>
                <th className="num">{t("dash.ins.total")}</th>
                <th className="num">{t("dash.ins.claimed")}</th>
                <th className="no-print" />
              </tr>
            </thead>
            <tbody>
              {claim.lines.map((l) => {
                const p = people.get(l.patientId);
                return (
                  <tr key={l.id} className={l.rejected ? "muted" : undefined}>
                    <td>{fmtDateTime(l.date)}</td>
                    <td>
                      {p ? `${p.givenName} ${p.familyName}` : "—"}
                      {p?.number && <small className="muted"> · {p.number}</small>}
                    </td>
                    <td>{l.memberNumber}</td>
                    <td>
                      {l.code} · {l.description}
                      {l.quantity > 1 && <small> × {l.quantity}</small>}
                      {l.rejected && <small className="block danger">{t("dash.ins.reject")}{l.rejectReason ? `: ${l.rejectReason}` : ""}</small>}
                    </td>
                    <td className="num">{formatHtg(l.amount)}</td>
                    <td className="num">{l.rejected ? <s>{formatHtg(l.insurerShare)}</s> : formatHtg(l.insurerShare)}</td>
                    <td className="no-print">
                      <form action={rejectClaimLine} className="inline-form">
                        <input type="hidden" name="lineId" value={l.id} />
                        <input type="hidden" name="rejected" value={l.rejected ? "0" : "1"} />
                        {!l.rejected && <input name="reason" placeholder={t("dash.ins.rejectReason")} aria-label={t("dash.ins.rejectReason")} />}
                        <button className="btn btn-secondary btn-sm">{l.rejected ? t("common.back") : t("dash.ins.reject")}</button>
                      </form>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>
      <Section title={t("dash.ins.status")}>
        <div className="no-print stack">
          {claim.status === "draft" && (
            <form action={submitClaim} className="inline-form">
              <input type="hidden" name="claimId" value={claim.id} />
              <input name="reference" placeholder={t("dash.ins.reference")} aria-label={t("dash.ins.reference")} />
              <button className="btn btn-primary">{t("dash.ins.submit")}</button>
            </form>
          )}
          {(claim.status === "submitted" || claim.status === "partly_paid") && (
            <form action={recordClaimPayment} className="inline-form">
              <input type="hidden" name="claimId" value={claim.id} />
              <input name="amount" inputMode="decimal" placeholder="HTG" aria-label={t("dash.ins.paid")} defaultValue={(outstanding / 100).toFixed(2)} />
              <input name="reference" placeholder={t("dash.ins.reference")} aria-label={t("dash.ins.reference")} />
              <button className="btn btn-primary">{t("dash.ins.recordPayment")}</button>
            </form>
          )}
          <p className="small muted">
            {claim.submittedAt && `${t("dash.ins.status.submitted")}: ${fmtDateTime(claim.submittedAt)}`}
            {claim.paidAt && ` · ${t("dash.ins.paid")}: ${fmtDateTime(claim.paidAt)}`}
            {claim.note && ` · ${claim.note}`}
          </p>
        </div>
      </Section>
    </>
  );
}
