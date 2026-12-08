/**
 * Surveillance cases on the tablet. A case opens when a doctor records a
 * notifiable diagnosis or ticks a warning sign; the doctor then declares it
 * (isolation, sample, focal point told). Undeclared cases climb the ladder
 * (see @swen/core surveillance.ts) and stay visible until someone acts.
 */
import { buildCases, needsAction, surveillanceRule, type Diagnosis, type Role, type SurveillanceCase, type SurveillanceEvent, type SurveillanceOutcome } from "@swen/core";
import { localDb, type SwenDb } from "./db";
import { nowIso } from "./repo";
import type { Session } from "./session";

/** May report a case to MSPP and close it. */
export const REPORT_ROLES: ReadonlySet<Role> = new Set(["doctor", "supervisor", "focal"]);
/** Sees the surveillance list and the alert banner. */
export const SURVEILLANCE_ROLES: ReadonlySet<Role> = new Set(["doctor", "supervisor", "nurse", "focal"]);

export interface Trigger {
  trigger: string;
  label: string;
  diagnosisId?: string | null;
}

/** The diagnoses among these that are under surveillance (removed ones excluded). */
export function triggersFromDiagnoses(dx: Pick<Diagnosis, "id" | "code" | "label" | "removed">[]): Trigger[] {
  return dx.filter((d) => !d.removed && surveillanceRule(d.code)).map((d) => ({ trigger: d.code!.toUpperCase(), label: d.label, diagnosisId: d.id }));
}

/**
 * Opens a case per trigger, unless the patient already has an open case for it
 * (the same disease recorded again is the same case). Returns the new case ids.
 */
export async function openCases(session: Session, patientId: string, visitId: string | null, triggers: Trigger[], db: SwenDb = localDb()): Promise<string[]> {
  if (!triggers.length) return [];
  const existing = buildCases(await db.surveillance.where("patientId").equals(patientId).toArray());
  const openFor = new Set(existing.filter((c) => !c.closedAt).map((c) => c.trigger));
  const at = await nowIso(db);
  const rows: SurveillanceEvent[] = [];
  for (const t of triggers) {
    if (openFor.has(t.trigger)) continue;
    openFor.add(t.trigger);
    const caseId = crypto.randomUUID();
    rows.push({ id: crypto.randomUUID(), caseId, patientId, visitId, kind: "opened", trigger: t.trigger, label: t.label, diagnosisId: t.diagnosisId ?? null, createdAt: at, createdBy: session.staff.id });
  }
  if (rows.length) await db.surveillance.bulkPut(rows.map((r) => ({ ...r, dirty: 1 as const })));
  return rows.map((r) => r.caseId);
}

export interface Declaration {
  isolated: boolean;
  sample: boolean;
  focalInformed: boolean;
  note?: string;
}

/** The doctor's declaration: the case is known and handled; the ladder stops. */
export async function declareCase(session: Session, c: Pick<SurveillanceCase, "caseId" | "patientId" | "visitId">, d: Declaration, db: SwenDb = localDb()): Promise<void> {
  const at = await nowIso(db);
  const ev = (kind: SurveillanceEvent["kind"], note: string | null = null): SurveillanceEvent => ({ id: crypto.randomUUID(), caseId: c.caseId, patientId: c.patientId, visitId: c.visitId, kind, note, createdAt: at, createdBy: session.staff.id });
  const rows = [ev("declared", d.note?.trim() || null)];
  if (d.isolated) rows.push(ev("isolated"));
  if (d.sample) rows.push(ev("sample"));
  if (d.focalInformed) rows.push(ev("focal_informed"));
  await db.surveillance.bulkPut(rows.map((r) => ({ ...r, dirty: 1 as const })));
}

/** A later single step: MSPP told, sample taken, isolation, or closing with an outcome. */
export async function addCaseStep(
  session: Session,
  c: Pick<SurveillanceCase, "caseId" | "patientId" | "visitId">,
  kind: Exclude<SurveillanceEvent["kind"], "opened">,
  extra: { note?: string; outcome?: SurveillanceOutcome } = {},
  db: SwenDb = localDb(),
): Promise<void> {
  if ((kind === "mspp_notified" || kind === "closed") && !REPORT_ROLES.has(session.staff.role)) throw new Error("not_allowed");
  await db.surveillance.put({
    id: crypto.randomUUID(), caseId: c.caseId, patientId: c.patientId, visitId: c.visitId, kind,
    outcome: kind === "closed" ? (extra.outcome ?? "other") : null, note: extra.note?.trim() || null,
    createdAt: await nowIso(db), createdBy: session.staff.id, dirty: 1,
  });
}

export async function allCases(db: SwenDb = localDb(), now = new Date()): Promise<SurveillanceCase[]> {
  return buildCases(await db.surveillance.toArray(), now);
}

export async function casesFor(patientId: string, db: SwenDb = localDb(), now = new Date()): Promise<SurveillanceCase[]> {
  return buildCases(await db.surveillance.where("patientId").equals(patientId).toArray(), now);
}

export async function getCase(caseId: string, db: SwenDb = localDb(), now = new Date()): Promise<SurveillanceCase | null> {
  return buildCases(await db.surveillance.where("caseId").equals(caseId).toArray(), now)[0] ?? null;
}

/** Cases someone must act on, most urgent first (director, focal, doctor; then MSPP due). */
export async function actionList(db: SwenDb = localDb(), now = new Date()): Promise<SurveillanceCase[]> {
  const rank = (c: SurveillanceCase) => (c.level === "director" ? 0 : c.level === "focal" ? 1 : c.level === "doctor" ? 2 : 3);
  return (await allCases(db, now)).filter(needsAction).sort((a, b) => rank(a) - rank(b) || a.openedAt.localeCompare(b.openedAt));
}
