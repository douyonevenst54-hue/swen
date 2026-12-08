import { monthReport, type MonthReport } from "@swen/core";
import type { Db } from "./db";

/** "2026-12" → the month's bounds in Haiti time (UTC−5, no daylight saving most years; good enough for monthly counts). */
export function monthBounds(month: string): { from: Date; to: Date } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]) - 1;
  if (mo < 0 || mo > 11) return null;
  return { from: new Date(Date.UTC(y, mo, 1, 5)), to: new Date(Date.UTC(y, mo + 1, 1, 5)) };
}

export async function loadMonthReport(db: Db, facilityId: string, month: string): Promise<MonthReport | null> {
  const b = monthBounds(month);
  if (!b) return null;
  const { from, to } = b;
  const w = { facilityId };
  const [visits, diagnoses, surveillance, admissions, deaths, labOrders] = await Promise.all([
    db.visit.findMany({ where: { ...w, arrivedAt: { gte: from, lt: to } }, select: { patientId: true, arrivedAt: true, status: true } }),
    db.diagnosis.findMany({ where: { ...w, createdAt: { gte: from, lt: to } }, select: { id: true, patientId: true, code: true, label: true, removed: true, supersedesId: true, createdAt: true } }),
    db.surveillanceEvent.findMany({ where: { ...w, createdAt: { gte: from } }, select: { caseId: true, patientId: true, kind: true, trigger: true, label: true, outcome: true, createdAt: true } }),
    db.admission.findMany({ where: { ...w, admittedAt: { lt: to }, OR: [{ dischargedAt: null }, { dischargedAt: { gte: from } }] }, select: { patientId: true, status: true, admittedAt: true, dischargedAt: true, referTo: true } }),
    db.death.findMany({ where: { ...w, diedAt: { gte: from, lt: to } }, select: { patientId: true, diedAt: true, place: true, manner: true, causeImmediate: true, causeUnderlying: true, causeUnderlyingCode: true, admissionId: true } }),
    // Tests ordered up to a month before can get their result this month.
    db.labOrder.findMany({ where: { ...w, createdAt: { lt: to, gte: new Date(from.getTime() - 31 * 86_400_000) } }, select: { id: true, testCode: true, label: true, cancelledAt: true } }),
  ]);
  const labResults = labOrders.length ? await db.labResult.findMany({ where: { ...w, orderId: { in: labOrders.map((o) => o.id) } }, select: { orderId: true, id: true, supersedesId: true, value: true, flag: true, createdAt: true } }) : [];
  // Deaths need the stays they happened in, even when admitted before the month.
  const extraStays = deaths.length ? await db.admission.findMany({ where: { ...w, patientId: { in: deaths.map((d) => d.patientId) } }, select: { patientId: true, status: true, admittedAt: true, dischargedAt: true, referTo: true } }) : [];
  const stays = [...new Map([...admissions, ...extraStays].map((a) => [`${a.patientId}|${a.admittedAt.toISOString()}`, a])).values()];
  const ids = [...new Set([...visits, ...diagnoses, ...surveillance, ...stays, ...deaths].map((r) => r.patientId))];
  const [patients, newCount] = await Promise.all([
    ids.length ? db.patient.findMany({ where: { ...w, id: { in: ids } }, select: { id: true, sex: true, birthYear: true, createdAt: true } }) : [],
    db.patient.count({ where: { ...w, createdAt: { gte: from, lt: to } } }),
  ]);
  const r = monthReport({
    from, to, patients, visits, diagnoses, surveillance,
    // The report itself counts only what falls inside the month.
    admissions: stays,
    deaths, labOrders, labResults,
  });
  // New patients registered in the month, whether or not they came back this month.
  r.consultations.newPatients = newCount;
  return r;
}
