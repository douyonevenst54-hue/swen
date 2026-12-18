/** Patients' insurance on the tablet, and the insurer's share of each new charge. */
import { activeCoverage, coveragePercent, insurerShareFor, type Coverage, type Insurer, type Role } from "@swen/core";
import { localDb, type CoverageRow, type SwenDb } from "./db";
import { editTime, nowIso } from "./repo";
import type { Session } from "./session";

export const COVERAGE_ROLES: ReadonlySet<Role> = new Set(["reception", "cashier", "supervisor"]);

export async function listInsurers(db: SwenDb = localDb()): Promise<Insurer[]> {
  return (await db.insurers.toArray()).filter((i) => i.active).sort((a, b) => a.name.localeCompare(b.name));
}

export async function coveragesFor(patientId: string, db: SwenDb = localDb()): Promise<CoverageRow[]> {
  return (await db.coverages.where("patientId").equals(patientId).toArray()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** The insurance in force today, with its insurer and the share it pays. */
export async function currentCoverage(patientId: string, db: SwenDb = localDb(), at = new Date()): Promise<{ coverage: CoverageRow; insurer: Insurer | null; percent: number } | null> {
  const c = activeCoverage(await coveragesFor(patientId, db), at);
  if (!c) return null;
  const insurer = (await db.insurers.get(c.insurerId)) ?? null;
  if (insurer && !insurer.active) return null;
  return { coverage: c, insurer, percent: coveragePercent(c, insurer) };
}

/** What a new charge of this amount gets from the patient's insurance. */
export async function shareForCharge(patientId: string, amount: number, db: SwenDb = localDb()): Promise<{ coverageId: string | null; insurerShare: number | null }> {
  const cur = await currentCoverage(patientId, db);
  if (!cur || cur.percent <= 0 || amount <= 0) return { coverageId: null, insurerShare: null };
  return { coverageId: cur.coverage.id, insurerShare: insurerShareFor(amount, cur.percent) };
}

export type CoverageInput = Pick<Coverage, "insurerId" | "memberNumber"> & Partial<Pick<Coverage, "holderName" | "relation" | "coveragePercent" | "validUntil">>;

/** Records a patient's insurance; an earlier active one is ended (one plan at a time). */
export async function saveCoverage(session: Session, patientId: string, input: CoverageInput, db: SwenDb = localDb()): Promise<Coverage | null> {
  if (!COVERAGE_ROLES.has(session.staff.role) || !input.memberNumber.trim()) return null;
  const at = await nowIso(db);
  for (const old of (await coveragesFor(patientId, db)).filter((c) => c.active)) await endCoverage(session, old.id, db);
  const c: Coverage = {
    id: crypto.randomUUID(), patientId, insurerId: input.insurerId, memberNumber: input.memberNumber.trim(), holderName: input.holderName?.trim() || null,
    relation: input.relation ?? "self", coveragePercent: input.coveragePercent ?? null, validUntil: input.validUntil || null, active: true,
    createdAt: at, createdBy: session.staff.id, updatedAt: at, updatedBy: session.staff.id,
  };
  await db.coverages.put({ ...c, dirty: 1 });
  return c;
}

export async function endCoverage(session: Session, id: string, db: SwenDb = localDb()): Promise<Coverage | null> {
  const row = await db.coverages.get(id);
  if (!row || !COVERAGE_ROLES.has(session.staff.role)) return null;
  const { dirty: _d, ...c } = row;
  void _d;
  const next: Coverage = { ...c, active: false, updatedAt: await editTime(c.updatedAt, db), updatedBy: session.staff.id };
  await db.coverages.put({ ...next, dirty: 1 });
  return next;
}
