import { ageInYears, searchPeople, type BirthDatePrecision } from "@swen/core";
import Link from "next/link";
import { MewsBadge, Section } from "@/components/ui";
import { db } from "@/lib/db";
import { currentFacility } from "@/lib/facility";
import { getI18n } from "@/lib/locale";
import { wardBoard } from "@/lib/queries";

export default async function PatientsPage({ searchParams }: { searchParams: Promise<{ ward?: string; q?: string }> }) {
  const { t, fmtRelative } = await getI18n();
  const { facility } = await currentFacility();
  if (!facility) return null;
  const { ward, q } = await searchParams;
  const query = (q ?? "").trim().slice(0, 80);

  // Everyone registered, found the way the front desk finds them: sound-alike names, phone, ID, number.
  let found: { id: string; givenName: string; familyName: string; otherNames: string | null; number: string | null; birthYear: number | null; commune: string | null; ward: string; phone: string | null }[] | null = null;
  if (query.length >= 2) {
    const all = await db().patient.findMany({
      where: { facilityId: facility.id },
      select: { id: true, givenName: true, familyName: true, otherNames: true, sex: true, birthYear: true, birthDatePrecision: true, phone: true, motherName: true, commune: true, nationalId: true, number: true, ward: true },
    });
    const byNumber = all.filter((p) => p.number && p.number.toLowerCase() === query.toLowerCase());
    const matches = searchPeople(
      all.map((p) => ({ ...p, birthDatePrecision: p.birthDatePrecision as BirthDatePrecision | null })),
      { text: query },
      50,
    ).map((m) => m.person);
    found = [...byNumber, ...matches.filter((m) => !byNumber.some((b) => b.id === m.id))];
  }
  const { rows } = await wardBoard(db(), facility.id);
  const wards = [...new Set(rows.map((r) => r.patient.ward))].sort();
  const shown = ward ? rows.filter((r) => r.patient.ward === ward) : rows;

  return (
    <>
      <div className="page-head">
        <h1>{t("dash.patients")}</h1>
        <div className="inline">
        <a className="btn btn-secondary" href={`/labels?type=patients${ward ? `&ward=${encodeURIComponent(ward)}` : ""}`}>
          {t("dash.printWristbands")}
        </a>
        <a className="btn btn-secondary" href="/api/export/observations">
          {t("dash.export")}
        </a>
        </div>
      </div>
      <Section title={t("common.search")}>
        <form className="inline" role="search">
          <input name="q" defaultValue={query} placeholder={t("search.placeholder")} aria-label={t("common.search")} />
          <button className="btn btn-secondary" type="submit">
            {t("common.search")}
          </button>
        </form>
        {found && (
          found.length === 0 ? (
            <p className="muted">{t("search.noResults")}</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{t("patients.number")}</th>
                    <th>{t("dash.name")}</th>
                    <th className="num">{t("patients.birthYear")}</th>
                    <th>{t("patients.commune")}</th>
                    <th>{t("patients.phone")}</th>
                    <th>{t("patients.ward")}</th>
                  </tr>
                </thead>
                <tbody>
                  {found.map((p) => (
                    <tr key={p.id}>
                      <td>{p.number ?? "—"}</td>
                      <td>
                        <Link href={`/patients/${p.id}`}>
                          {p.givenName} {p.familyName}
                        </Link>
                        {p.otherNames && <small className="muted"> ({p.otherNames})</small>}
                      </td>
                      <td className="num">{p.birthYear ? t("patients.age", { n: ageInYears(p.birthYear)! }) : "—"}</td>
                      <td>{p.commune ?? "—"}</td>
                      <td>{p.phone ?? "—"}</td>
                      <td>{p.ward || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </Section>
      <Section
        title={ward ?? t("patients.allWards")}
        actions={
          <form className="inline">
            <select name="ward" defaultValue={ward ?? ""} aria-label={t("patients.ward")}>
              <option value="">{t("patients.allWards")}</option>
              {wards.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
            <button className="btn btn-secondary" type="submit">
              {t("common.search")}
            </button>
          </form>
        }
      >
        {shown.length === 0 ? (
          <p className="muted">{t("patients.empty")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("vitals.score")}</th>
                  <th>{t("dash.name")}</th>
                  <th>{t("patients.ward")}</th>
                  <th>{t("patients.bed")}</th>
                  <th className="num">{t("patients.birthYear")}</th>
                  <th>{t("dash.latest")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.patient.id} className={r.latest ? `row-${r.latest.mewsLevel}` : ""}>
                    <td>{r.latest ? <MewsBadge total={r.latest.mewsTotal} level={r.latest.mewsLevel} complete={r.latest.mewsComplete} /> : "—"}</td>
                    <td>
                      <Link href={`/patients/${r.patient.id}`}>
                        {r.patient.givenName} {r.patient.familyName}
                      </Link>
                      {r.patient.isPregnant && <span className="pill"> {t("patients.pregnant")}</span>}
                    </td>
                    <td>{r.patient.ward}</td>
                    <td>{r.patient.bed ?? "—"}</td>
                    <td className="num">{r.patient.birthYear ? t("patients.age", { n: ageInYears(r.patient.birthYear)! }) : "—"}</td>
                    <td>
                      {r.latest ? fmtRelative(r.latest.recordedAt) : <span className="muted">{t("patients.noVitals")}</span>}
                      {(r.minutesOverdue ?? 0) > 0 && <span className="pill pill-medium"> {t("patients.overdue", { time: t("common.minutes", { n: r.minutesOverdue! }) })}</span>}
                    </td>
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
