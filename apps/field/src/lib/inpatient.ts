/**
 * Hospital stays on the tablet: admission to a ward and bed, bed moves, the
 * medication chart, discharge (home, referred, left against advice) with a
 * follow-up appointment, and the counter-referral when it comes back.
 */
import { chartForDay, chartPrescriptions, dayOfStay, lateDoses, type Admission, type ChartRow, type MedAdministration, type MedAdminStatus, type Prescription, type Role } from "@swen/core";
import { localDb, type AdmissionRow, type SwenDb } from "./db";
import { bookVisit, editTime, nowIso, placePatient } from "./repo";
import type { Session } from "./session";

export const ADMIT_ROLES: ReadonlySet<Role> = new Set(["doctor", "supervisor"]);
export const WARD_ROLES: ReadonlySet<Role> = new Set(["doctor", "supervisor", "nurse"]);

export async function admissionsFor(patientId: string, db: SwenDb = localDb()): Promise<AdmissionRow[]> {
  return (await db.admissions.where("patientId").equals(patientId).toArray()).sort((a, b) => b.admittedAt.localeCompare(a.admittedAt));
}

/** The stay in progress, if any. */
export async function currentAdmission(patientId: string, db: SwenDb = localDb()): Promise<AdmissionRow | null> {
  return (await admissionsFor(patientId, db)).find((a) => a.status === "admitted") ?? null;
}

export async function getAdmission(id: string, db: SwenDb = localDb()) {
  return (await db.admissions.get(id)) ?? null;
}

export async function admitPatient(
  session: Session,
  patientId: string,
  input: { ward: string; bed?: string | null; reason: string; visitId?: string | null },
  db: SwenDb = localDb(),
): Promise<Admission> {
  const open = await currentAdmission(patientId, db);
  if (open) return open;
  const at = await nowIso(db);
  const a: Admission = {
    id: crypto.randomUUID(), patientId, visitId: input.visitId ?? null, ward: input.ward.trim(), bed: input.bed?.trim() || null, reason: input.reason.trim(),
    attendingId: session.staff.id, status: "admitted", admittedAt: at, admittedBy: session.staff.id, updatedAt: at, updatedBy: session.staff.id,
  };
  await db.admissions.put({ ...a, dirty: 1 });
  await placePatient(session, patientId, { ward: a.ward, bed: a.bed ?? null, discharged: false }, db);
  return a;
}

async function update(session: Session, id: string, change: Partial<Admission>, db: SwenDb): Promise<Admission | null> {
  const row = await db.admissions.get(id);
  if (!row) return null;
  const { dirty: _d, ...a } = row;
  void _d;
  const at = await editTime(a.updatedAt, db);
  const next: Admission = { ...a, ...change, updatedAt: at, updatedBy: session.staff.id };
  await db.admissions.put({ ...next, dirty: 1 });
  return next;
}

export async function moveBed(session: Session, id: string, ward: string, bed: string | null, db: SwenDb = localDb()) {
  const a = await update(session, id, { ward: ward.trim(), bed: bed?.trim() || null }, db);
  if (a) await placePatient(session, a.patientId, { ward: a.ward, bed: a.bed ?? null, discharged: false }, db);
  return a;
}

export interface DischargeInput {
  status: "discharged" | "referred" | "left";
  condition?: Admission["condition"];
  dischargeDiagnosis?: string | null;
  summary?: string | null;
  dischargeMeds?: string | null;
  instructions?: string | null;
  followUpAt?: string | null;
  followUpNote?: string | null;
  referTo?: string | null;
  referReason?: string | null;
  referUrgency?: Admission["referUrgency"];
}

/** Ends the stay. A follow-up date books an appointment; the patient leaves the ward list. */
export async function dischargeAdmission(session: Session, id: string, input: DischargeInput, db: SwenDb = localDb()): Promise<Admission | null> {
  const row = await db.admissions.get(id);
  if (!row || row.status !== "admitted") return null;
  if (input.status === "referred" && !input.referTo?.trim()) return null;
  const follow = input.followUpAt ? await bookVisit(session, row.patientId, { scheduledFor: input.followUpAt, service: "Swivi apre ospitalizasyon", note: input.followUpNote }, db) : null;
  const clean = (x?: string | null) => x?.trim() || null;
  const at = await nowIso(db);
  const a = await update(
    session,
    id,
    {
      status: input.status, condition: input.condition ?? null, dischargeDiagnosis: clean(input.dischargeDiagnosis), summary: clean(input.summary),
      dischargeMeds: clean(input.dischargeMeds), instructions: clean(input.instructions), followUpAt: input.followUpAt ?? null, followUpNote: clean(input.followUpNote),
      followUpVisitId: follow?.id ?? null, dischargedAt: at, dischargedBy: session.staff.id,
      referTo: input.status === "referred" ? clean(input.referTo) : null, referReason: input.status === "referred" ? clean(input.referReason) : null,
      referUrgency: input.status === "referred" ? (input.referUrgency ?? "routine") : null,
    },
    db,
  );
  if (a) await placePatient(session, a.patientId, { discharged: true }, db);
  return a;
}

/** The receiving facility's reply, typed in when it comes back. */
export function recordCounterReferral(session: Session, id: string, text: string, db: SwenDb = localDb()) {
  return nowIso(db).then((at) => update(session, id, { counterReferral: text.trim(), counterReferralAt: at }, db));
}

// ---- Medication chart ---------------------------------------------------------------

async function prescriptionsOf(patientId: string, db: SwenDb): Promise<Prescription[]> {
  return (await db.prescriptions.where("patientId").equals(patientId).toArray()).map(({ dirty: _d, ...p }) => (void _d, p));
}

export async function chartFor(patientId: string, admission: Pick<Admission, "admittedAt">, day: Date = new Date(), db: SwenDb = localDb(), now = new Date()): Promise<ChartRow[]> {
  const [rx, given] = await Promise.all([prescriptionsOf(patientId, db), db.medAdmins.where("patientId").equals(patientId).toArray()]);
  return chartForDay(chartPrescriptions(rx, admission), given, day, now);
}

/** Records a dose: given, refused, held or not available. `at` is the planned time (null for "as needed"). */
export async function recordDose(session: Session, rx: Pick<Prescription, "id" | "patientId">, at: string | null, status: MedAdminStatus, note?: string | null, db: SwenDb = localDb()): Promise<MedAdministration> {
  const m: MedAdministration = { id: crypto.randomUUID(), prescriptionId: rx.id, patientId: rx.patientId, scheduledFor: at, status, note: note?.trim() || null, createdAt: await nowIso(db), createdBy: session.staff.id };
  await db.medAdmins.put({ ...m, dirty: 1 });
  return m;
}

export interface InpatientSummary {
  admission: AdmissionRow;
  day: number;
  lateDoses: number;
  pendingLabs: number;
}

/** Everyone admitted now, with day of stay, late doses and tests waiting. */
export async function inpatients(db: SwenDb = localDb(), now = new Date()): Promise<InpatientSummary[]> {
  const open = await db.admissions.where("status").equals("admitted").toArray();
  return Promise.all(
    open.map(async (a) => {
      const chart = await chartFor(a.patientId, a, now, db, now);
      const labs = await db.labOrders.where("patientId").equals(a.patientId).toArray();
      const results = new Set((await db.labResults.where("patientId").equals(a.patientId).toArray()).map((r) => r.orderId));
      return { admission: a, day: dayOfStay(a, now), lateDoses: lateDoses(chart), pendingLabs: labs.filter((o) => !o.cancelledAt && !results.has(o.id)).length };
    }),
  );
}

/** Who is in a bed now (excluding one stay), to warn before putting a second patient there. */
export async function bedTaken(ward: string, bed: string, exceptAdmissionId?: string, db: SwenDb = localDb()): Promise<AdmissionRow | null> {
  if (!ward.trim() || !bed.trim()) return null;
  const open = await db.admissions.where("status").equals("admitted").toArray();
  return open.find((a) => a.id !== exceptAdmissionId && a.ward.trim().toLowerCase() === ward.trim().toLowerCase() && (a.bed ?? "").trim().toLowerCase() === bed.trim().toLowerCase()) ?? null;
}

/** A death ends the stay (status "died"). */
export async function closeStayForDeath(session: Session, patientId: string, at: string, db: SwenDb = localDb()): Promise<Admission | null> {
  const open = await currentAdmission(patientId, db);
  if (!open) return null;
  return update(session, open.id, { status: "died", dischargedAt: at, dischargedBy: session.staff.id }, db);
}
