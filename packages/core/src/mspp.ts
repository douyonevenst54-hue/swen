/**
 * The monthly facility report for MSPP: consultations by age and sex, top
 * diagnoses, notifiable diseases, hospital activity, deaths, lab activity and
 * referrals. Pure: give it the month's records, get the report.
 *
 * The layout follows the usual MSPP monthly service-statistics headings; the
 * exact official form (SISNU / DHIS2 data elements) is to be confirmed.
 */
import { icdEntry } from "./icd10";
import { labTest } from "./lab";
import { surveillanceRule } from "./surveillance";

export const AGE_GROUPS = ["lt1", "1to4", "5to14", "15to49", "50plus", "unknown"] as const;
export type AgeGroup = (typeof AGE_GROUPS)[number];

export function ageGroup(birthYear: number | null | undefined, at: Date): AgeGroup {
  if (birthYear == null) return "unknown";
  const age = at.getFullYear() - birthYear;
  if (age < 1) return "lt1";
  if (age <= 4) return "1to4";
  if (age <= 14) return "5to14";
  if (age <= 49) return "15to49";
  return "50plus";
}

type Sex = "F" | "M" | "U";
type Grid = Record<AgeGroup, Record<Sex, number>>;
const emptyGrid = (): Grid => Object.fromEntries(AGE_GROUPS.map((g) => [g, { F: 0, M: 0, U: 0 }])) as Grid;

export interface MonthInput {
  /** First day of the month (local) and first day of the next. */
  from: Date;
  to: Date;
  patients: { id: string; sex: string; birthYear: number | null; createdAt: Date }[];
  visits: { patientId: string; arrivedAt: Date | null; status: string }[];
  diagnoses: { id: string; patientId: string; code: string | null; label: string; removed: boolean; supersedesId: string | null; createdAt: Date }[];
  surveillance: { caseId: string; patientId: string; kind: string; trigger: string | null; label: string | null; outcome: string | null; createdAt: Date }[];
  admissions: { patientId: string; status: string; admittedAt: Date; dischargedAt: Date | null; referTo: string | null }[];
  deaths: { patientId: string; diedAt: Date; place: string; manner: string; causeImmediate: string; causeUnderlying: string | null; causeUnderlyingCode: string | null; admissionId: string | null }[];
  labOrders: { id: string; testCode: string; label: string; cancelledAt: Date | null }[];
  labResults: { orderId: string; id: string; supersedesId: string | null; value: string; flag: string | null; createdAt: Date }[];
}

export interface MonthReport {
  month: string;
  consultations: { total: number; newPatients: number; grid: Grid };
  topDiagnoses: { code: string | null; label: string; count: number; notifiable: boolean }[];
  notifiable: { trigger: string; label: string; cases: number; ruledOut: number; byAge: Record<AgeGroup, number> }[];
  hospital: { admissions: number; discharged: number; referred: number; left: number; died: number; bedDays: number; averageStay: number | null };
  deaths: { total: number; within48h: number; after48h: number; outsideStay: number; byManner: Record<string, number>; topCauses: { cause: string; count: number }[] };
  lab: { test: string; label: string; done: number; positive: number | null }[];
  referrals: { total: number; byDestination: { to: string; count: number }[] };
}

const inMonth = (d: Date | null | undefined, from: Date, to: Date) => !!d && d >= from && d < to;
const top = <T>(m: Map<string, T & { count: number }>, n: number) => [...m.values()].sort((a, b) => b.count - a.count).slice(0, n);

export function monthReport(i: MonthInput): MonthReport {
  const { from, to } = i;
  const person = new Map(i.patients.map((p) => [p.id, p]));
  const sexOf = (id: string): Sex => (person.get(id)?.sex === "F" ? "F" : person.get(id)?.sex === "M" ? "M" : "U");
  const groupOf = (id: string, at: Date) => ageGroup(person.get(id)?.birthYear, at);

  // Consultations: visits where the patient actually came in this month.
  const grid = emptyGrid();
  let total = 0;
  for (const v of i.visits) {
    if (!inMonth(v.arrivedAt, from, to) || v.status === "booked") continue;
    total++;
    grid[groupOf(v.patientId, v.arrivedAt!)][sexOf(v.patientId)]++;
  }
  const newPatients = i.patients.filter((p) => inMonth(p.createdAt, from, to)).length;

  // Diagnoses made this month that were not removed or replaced; a person counts once per diagnosis.
  const replaced = new Set(i.diagnoses.map((d) => d.supersedesId).filter((x): x is string => !!x));
  const removedTargets = new Set(i.diagnoses.filter((d) => d.removed && d.supersedesId).map((d) => d.supersedesId!));
  const dx = new Map<string, { code: string | null; label: string; count: number; notifiable: boolean; people: Set<string> }>();
  for (const d of i.diagnoses) {
    if (d.removed || replaced.has(d.id) || removedTargets.has(d.id) || !inMonth(d.createdAt, from, to)) continue;
    const key = d.code ?? d.label.trim().toLowerCase();
    const row = dx.get(key) ?? { code: d.code, label: d.code ? (icdEntry(d.code)?.fr ?? d.label) : d.label, count: 0, notifiable: !!(d.code && icdEntry(d.code)?.notifiable), people: new Set<string>() };
    if (!row.people.has(d.patientId)) {
      row.people.add(d.patientId);
      row.count++;
    }
    dx.set(key, row);
  }
  const topDiagnoses = top(dx, 10).map(({ code, label, count, notifiable }) => ({ code, label, count, notifiable }));

  // Notifiable diseases and warning signs: cases opened this month.
  const closedAs = new Map(i.surveillance.filter((e) => e.kind === "closed").map((e) => [e.caseId, e.outcome]));
  const nt = new Map<string, { trigger: string; label: string; cases: number; ruledOut: number; byAge: Record<AgeGroup, number>; count: number }>();
  for (const e of i.surveillance) {
    if (e.kind !== "opened" || !e.trigger || !inMonth(e.createdAt, from, to) || !surveillanceRule(e.trigger)) continue;
    const row = nt.get(e.trigger) ?? { trigger: e.trigger, label: e.label ?? e.trigger, cases: 0, ruledOut: 0, byAge: Object.fromEntries(AGE_GROUPS.map((g) => [g, 0])) as Record<AgeGroup, number>, count: 0 };
    if (closedAs.get(e.caseId) === "ruled_out") row.ruledOut++;
    else {
      row.cases++;
      row.byAge[groupOf(e.patientId, e.createdAt)]++;
    }
    row.count = row.cases;
    nt.set(e.trigger, row);
  }
  const notifiable = [...nt.values()].sort((a, b) => b.cases - a.cases).map(({ count: _c, ...r }) => (void _c, r));

  // Hospital: admissions this month; discharges by outcome this month; bed-days inside the month.
  const hospital = { admissions: 0, discharged: 0, referred: 0, left: 0, died: 0, bedDays: 0, averageStay: null as number | null };
  const stays: number[] = [];
  for (const a of i.admissions) {
    if (inMonth(a.admittedAt, from, to)) hospital.admissions++;
    if (a.dischargedAt && inMonth(a.dischargedAt, from, to)) {
      if (a.status === "discharged") hospital.discharged++;
      else if (a.status === "referred") hospital.referred++;
      else if (a.status === "left") hospital.left++;
      else if (a.status === "died") hospital.died++;
      stays.push((a.dischargedAt.getTime() - a.admittedAt.getTime()) / 86_400_000);
    }
    const start = Math.max(a.admittedAt.getTime(), from.getTime());
    const end = Math.min((a.dischargedAt ?? to).getTime(), to.getTime());
    if (end > start) hospital.bedDays += (end - start) / 86_400_000;
  }
  hospital.bedDays = Math.round(hospital.bedDays);
  hospital.averageStay = stays.length ? Math.round((stays.reduce((s, x) => s + x, 0) / stays.length) * 10) / 10 : null;

  // Deaths this month; institutional deaths split at 48 h after admission.
  const stayStart = (d: MonthInput["deaths"][number]) => {
    const a = i.admissions.filter((x) => x.patientId === d.patientId && x.admittedAt <= d.diedAt).sort((x, y) => y.admittedAt.getTime() - x.admittedAt.getTime())[0];
    return d.admissionId || a ? (a?.admittedAt ?? null) : null;
  };
  const deaths = { total: 0, within48h: 0, after48h: 0, outsideStay: 0, byManner: {} as Record<string, number>, topCauses: [] as { cause: string; count: number }[] };
  const causes = new Map<string, { cause: string; count: number }>();
  for (const d of i.deaths) {
    if (!inMonth(d.diedAt, from, to)) continue;
    deaths.total++;
    const start = stayStart(d);
    if (!start) deaths.outsideStay++;
    else if (d.diedAt.getTime() - start.getTime() < 48 * 3_600_000) deaths.within48h++;
    else deaths.after48h++;
    deaths.byManner[d.manner] = (deaths.byManner[d.manner] ?? 0) + 1;
    const cause = d.causeUnderlyingCode ? `${d.causeUnderlyingCode} ${d.causeUnderlying ?? ""}`.trim() : (d.causeUnderlying || d.causeImmediate);
    const row = causes.get(cause.toLowerCase()) ?? { cause, count: 0 };
    row.count++;
    causes.set(cause.toLowerCase(), row);
  }
  deaths.topCauses = top(causes, 5);

  // Lab: tests with a result this month; positivity for yes/no tests.
  const replacedRes = new Set(i.labResults.map((r) => r.supersedesId).filter((x): x is string => !!x));
  const latest = new Map<string, MonthInput["labResults"][number]>();
  for (const r of [...i.labResults].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) if (!replacedRes.has(r.id)) latest.set(r.orderId, r);
  const lab = new Map<string, { test: string; label: string; done: number; positive: number | null; count: number }>();
  for (const o of i.labOrders) {
    const r = latest.get(o.id);
    if (o.cancelledAt || !r || !inMonth(r.createdAt, from, to)) continue;
    const t = labTest(o.testCode);
    const yesNo = t?.kind === "choice" && t.choices.some((c) => c.value === "pos");
    const row = lab.get(o.testCode) ?? { test: o.testCode, label: t?.fr ?? o.label, done: 0, positive: yesNo ? 0 : null, count: 0 };
    row.done++;
    row.count++;
    if (yesNo && r.value === "pos") row.positive!++;
    lab.set(o.testCode, row);
  }

  // Referrals out this month.
  const dest = new Map<string, { to: string; count: number }>();
  for (const a of i.admissions) {
    if (a.status !== "referred" || !inMonth(a.dischargedAt, from, to)) continue;
    const to2 = (a.referTo ?? "—").trim();
    const row = dest.get(to2.toLowerCase()) ?? { to: to2, count: 0 };
    row.count++;
    dest.set(to2.toLowerCase(), row);
  }

  return {
    month: `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, "0")}`,
    consultations: { total, newPatients, grid },
    topDiagnoses,
    notifiable,
    hospital,
    deaths,
    lab: top(lab, 50).map(({ count: _c, ...r }) => (void _c, r)),
    referrals: { total: [...dest.values()].reduce((s, d) => s + d.count, 0), byDestination: top(dest, 20) },
  };
}

/** The report as CSV rows (section, item, group, value) for spreadsheets or data entry. */
export function monthReportCsv(r: MonthReport): string[][] {
  const rows: string[][] = [["section", "item", "group", "value"]];
  for (const g of AGE_GROUPS) for (const s of ["F", "M", "U"] as const) rows.push(["consultations", "visits", `${g}_${s}`, String(r.consultations.grid[g][s])]);
  rows.push(["consultations", "total", "", String(r.consultations.total)], ["consultations", "new_patients", "", String(r.consultations.newPatients)]);
  for (const d of r.topDiagnoses) rows.push(["diagnoses", d.code ? `${d.code} ${d.label}` : d.label, d.notifiable ? "notifiable" : "", String(d.count)]);
  for (const n of r.notifiable) {
    rows.push(["notifiable", `${n.trigger} ${n.label}`, "cases", String(n.cases)], ["notifiable", `${n.trigger} ${n.label}`, "ruled_out", String(n.ruledOut)]);
    for (const g of AGE_GROUPS) rows.push(["notifiable", `${n.trigger} ${n.label}`, g, String(n.byAge[g])]);
  }
  for (const [k, v] of Object.entries(r.hospital)) rows.push(["hospital", k, "", v == null ? "" : String(v)]);
  rows.push(["deaths", "total", "", String(r.deaths.total)], ["deaths", "within_48h", "", String(r.deaths.within48h)], ["deaths", "after_48h", "", String(r.deaths.after48h)], ["deaths", "outside_stay", "", String(r.deaths.outsideStay)]);
  for (const [m, n] of Object.entries(r.deaths.byManner)) rows.push(["deaths", "manner", m, String(n)]);
  for (const c of r.deaths.topCauses) rows.push(["deaths", "cause", c.cause, String(c.count)]);
  for (const l of r.lab) rows.push(["lab", `${l.test} ${l.label}`, "done", String(l.done)], ...(l.positive != null ? [["lab", `${l.test} ${l.label}`, "positive", String(l.positive)]] : []));
  for (const d of r.referrals.byDestination) rows.push(["referrals", d.to, "", String(d.count)]);
  return rows;
}
