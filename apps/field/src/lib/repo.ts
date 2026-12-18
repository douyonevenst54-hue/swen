/** Local data access. All writes are marked dirty for the next sync. */
import {
  ageInYears,
  computeMews,
  correctedNow,
  resolveMewsConfig,
  type Avpu,
  type Escalation,
  type EscalationAction,
  type Item,
  type MewsConfig,
  type MewsResult,
  type Observation,
  type Patient,
  type StockMovement,
  type Visit,
  type VisitKind,
  type VisitStatus,
  type TriageColor,
  canMove,
  localDay,
  OPEN_STATUSES,
  searchPeople,
  findLikelyDuplicates,
  type IdentityFields,
} from "@swen/core";
import { open, seal } from "./crypto";
import { getMeta, localDb, type MovementRow, type ObservationRow, type PatientPrivate, type PatientRow, type SwenDb, type VisitRow } from "./db";
import type { Session } from "./session";

export type LocalPatient = Patient & { dirty: 0 | 1 | 2 };

export async function nowIso(db: SwenDb = localDb()): Promise<string> {
  return correctedNow((await getMeta("clockOffsetMs", db)) ?? 0).toISOString();
}

/**
 * Timestamp for an edit: never earlier than the version being edited, so an
 * edit always beats the copy it was based on, even if this tablet's clock is behind.
 */
export async function editTime(previous: string | undefined, db: SwenDb = localDb()): Promise<string> {
  const now = Date.parse(await nowIso(db));
  const floor = previous ? Date.parse(previous) + 1 : 0;
  return new Date(Math.max(now, floor)).toISOString();
}

export async function mewsConfig(db: SwenDb = localDb()): Promise<MewsConfig> {
  return resolveMewsConfig(await getMeta("mewsConfig", db));
}

// ---- Patients -----------------------------------------------------------------

export async function sealPatient(key: CryptoKey, p: Patient, dirty: 0 | 1): Promise<PatientRow> {
  const priv: PatientPrivate = {
    givenName: p.givenName,
    familyName: p.familyName,
    otherNames: p.otherNames ?? null,
    mrn: p.mrn ?? null,
    notes: p.notes ?? null,
    sex: p.sex,
    birthYear: p.birthYear ?? null,
    birthDate: p.birthDate ?? null,
    birthDatePrecision: p.birthDatePrecision ?? null,
    isPregnant: p.isPregnant,
    phone: p.phone ?? null,
    motherName: p.motherName ?? null,
    commune: p.commune ?? null,
    address: p.address ?? null,
    nationalId: p.nationalId ?? null,
    emergencyName: p.emergencyName ?? null,
    emergencyRelation: p.emergencyRelation ?? null,
    emergencyPhone: p.emergencyPhone ?? null,
    number: p.number ?? null,
  };
  return {
    id: p.id,
    ward: p.ward,
    bed: p.bed ?? null,
    dischargedAt: p.dischargedAt ?? null,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    updatedBy: p.updatedBy,
    enc: await seal(key, priv),
    dirty,
  };
}

export async function openPatient(key: CryptoKey, row: PatientRow): Promise<LocalPatient> {
  const priv = await open<PatientPrivate>(key, row.enc);
  return {
    id: row.id,
    ward: row.ward,
    bed: row.bed,
    dischargedAt: row.dischargedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
    ...priv,
    dirty: row.dirty,
  };
}

export async function listPatients(session: Session, opts: { includeDischarged?: boolean } = {}, db: SwenDb = localDb()): Promise<LocalPatient[]> {
  const rows = await db.patients.toArray();
  const out = await Promise.all(rows.filter((r) => opts.includeDischarged || !r.dischargedAt).map((r) => openPatient(session.key, r)));
  return out;
}

export async function getPatient(session: Session, id: string, db: SwenDb = localDb()): Promise<LocalPatient | null> {
  const row = await db.patients.get(id);
  return row ? openPatient(session.key, row) : null;
}

const IDENTITY_TEXT = [
  "otherNames",
  "phone",
  "motherName",
  "commune",
  "address",
  "nationalId",
  "emergencyName",
  "emergencyRelation",
  "emergencyPhone",
] as const;

export type PatientInput = Pick<Patient, "ward" | "givenName" | "familyName" | "sex"> &
  Partial<Pick<Patient, "bed" | "mrn" | "birthYear" | "birthDate" | "birthDatePrecision" | "isPregnant" | "notes" | (typeof IDENTITY_TEXT)[number]>>;

export async function savePatient(session: Session, input: PatientInput & { id?: string }, db: SwenDb = localDb()): Promise<Patient> {
  const existing = input.id ? await getPatient(session, input.id, db) : null;
  const now = await editTime(existing?.updatedAt, db);
  const text = Object.fromEntries(IDENTITY_TEXT.map((k) => [k, input[k]?.trim() || null])) as Pick<Patient, (typeof IDENTITY_TEXT)[number]>;
  const patient: Patient = {
    id: existing?.id ?? crypto.randomUUID(),
    ward: input.ward.trim(),
    bed: input.bed?.trim() || null,
    mrn: input.mrn?.trim() || null,
    givenName: input.givenName.trim(),
    familyName: input.familyName.trim(),
    sex: input.sex,
    birthYear: input.birthYear ?? null,
    birthDate: input.birthDate || null,
    birthDatePrecision: input.birthDatePrecision ?? (input.birthYear ? "year" : null),
    isPregnant: input.isPregnant ?? false,
    ...text,
    // The number is issued by the server; keep the one we have.
    number: existing?.number ?? null,
    notes: input.notes?.trim() || null,
    dischargedAt: existing?.dischargedAt ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    updatedBy: session.staff.id,
  };
  await db.patients.put(await sealPatient(session.key, patient, 1));
  return patient;
}

export async function setDischarged(session: Session, id: string, discharged: boolean, db: SwenDb = localDb()): Promise<void> {
  const p = await getPatient(session, id, db);
  if (!p) return;
  const now = await editTime(p.updatedAt, db);
  const { dirty: _dirty, ...rest } = p;
  void _dirty;
  await db.patients.put(await sealPatient(session.key, { ...rest, dischargedAt: discharged ? now : null, updatedAt: now, updatedBy: session.staff.id }, 1));
}

/** Search everyone registered on this tablet by name (sound-alike), phone or ID. */
export async function searchPatients(session: Session, query: { text: string; birthYear?: number | null }, db: SwenDb = localDb()) {
  if (query.text.trim().length < 2) return [];
  const all = await listPatients(session, { includeDischarged: true }, db);
  return searchPeople(all, query, 30);
}

/** Existing records that may be the same person as a new registration. */
export async function likelyDuplicates(session: Session, candidate: IdentityFields, excludeId?: string, db: SwenDb = localDb()) {
  const all = (await listPatients(session, { includeDischarged: true }, db)).filter((p) => p.id !== excludeId);
  return findLikelyDuplicates(candidate, all);
}

// ---- Visits ---------------------------------------------------------------------

export interface CheckInInput {
  kind: VisitKind;
  service: string;
  chiefComplaint?: string | null;
}

/** Put a patient in today's queue. Returns the open visit if they are already in it. */
export async function checkIn(session: Session, patientId: string, input: CheckInInput, db: SwenDb = localDb()): Promise<Visit> {
  const open = await openVisitFor(patientId, db);
  if (open) return open;
  const now = await nowIso(db);
  const v: Visit = {
    id: crypto.randomUUID(),
    patientId,
    kind: input.kind,
    service: input.service.trim(),
    status: "waiting",
    scheduledFor: null,
    arrivedAt: now,
    endedAt: null,
    triageColor: null,
    chiefComplaint: input.chiefComplaint?.trim() || null,
    assignedTo: null,
    note: null,
    createdAt: now,
    createdBy: session.staff.id,
    updatedAt: now,
    updatedBy: session.staff.id,
  };
  await db.visits.put({ ...v, dirty: 1 });
  return v;
}

/** An appointment for later (status "booked"); it joins the queue when the patient arrives. */
export async function bookVisit(session: Session, patientId: string, input: { scheduledFor: string; service: string; note?: string | null; kind?: Visit["kind"] }, db: SwenDb = localDb()): Promise<Visit> {
  const now = await nowIso(db);
  const v: Visit = {
    id: crypto.randomUUID(), patientId, kind: input.kind ?? "outpatient", service: input.service.trim(), status: "booked", scheduledFor: input.scheduledFor,
    arrivedAt: null, endedAt: null, triageColor: null, chiefComplaint: null, assignedTo: null, note: input.note?.trim() || null,
    createdAt: now, createdBy: session.staff.id, updatedAt: now, updatedBy: session.staff.id,
  };
  await db.visits.put({ ...v, dirty: 1 });
  return v;
}

/** Every appointment on a local day, whatever became of it (booked, arrived, missed, cancelled). */
export async function appointmentsOn(day: string, db: SwenDb = localDb()): Promise<VisitRow[]> {
  const rows = await db.visits.filter((v) => !!v.scheduledFor && localDay(v.scheduledFor) === day).toArray();
  return rows.sort((a, b) => a.scheduledFor!.localeCompare(b.scheduledFor!));
}

/** A patient's appointments still to come (booked, from today on). */
export async function upcomingFor(patientId: string, db: SwenDb = localDb(), now = new Date()): Promise<VisitRow[]> {
  const today = localDay(now);
  const rows = await db.visits.where("patientId").equals(patientId).filter((v) => v.status === "booked" && !!v.scheduledFor && localDay(v.scheduledFor) >= today).toArray();
  return rows.sort((a, b) => a.scheduledFor!.localeCompare(b.scheduledFor!));
}

/** Appointments on a local day that have not turned into a visit yet. */
export async function bookedOn(day: string, db: SwenDb = localDb()): Promise<VisitRow[]> {
  const rows = await db.visits.filter((v) => v.status === "booked" && !!v.scheduledFor && localDay(v.scheduledFor) === day).toArray();
  return rows.sort((a, b) => a.scheduledFor!.localeCompare(b.scheduledFor!));
}

/** Puts a patient on a ward and bed, or marks them discharged (the ward is kept for the record). */
export async function placePatient(session: Session, id: string, place: { ward?: string; bed?: string | null; discharged: boolean }, db: SwenDb = localDb()): Promise<void> {
  const p = await getPatient(session, id, db);
  if (!p) return;
  const now = await editTime(p.updatedAt, db);
  const { dirty: _dirty, ...rest } = p;
  void _dirty;
  await db.patients.put(
    await sealPatient(
      session.key,
      { ...rest, ward: place.ward ?? rest.ward, bed: place.bed !== undefined ? place.bed : rest.bed, dischargedAt: place.discharged ? (rest.dischargedAt ?? now) : null, updatedAt: now, updatedBy: session.staff.id },
      1,
    ),
  );
}

export async function getVisit(id: string, db: SwenDb = localDb()): Promise<VisitRow | undefined> {
  return db.visits.get(id);
}

/** Change a visit's status (and optionally triage details). Refuses impossible moves. */
export async function updateVisit(
  session: Session,
  id: string,
  change: { status?: VisitStatus; triageColor?: TriageColor | null; chiefComplaint?: string | null; kind?: Visit["kind"]; service?: string; note?: string | null },
  db: SwenDb = localDb(),
): Promise<Visit | null> {
  const row = await db.visits.get(id);
  if (!row) return null;
  if (change.status && change.status !== row.status && !canMove(row.status, change.status)) return null;
  const now = await editTime(row.updatedAt, db);
  const { dirty: _d, ...v } = row;
  void _d;
  const status = change.status ?? v.status;
  const next: Visit = {
    ...v,
    status,
    triageColor: change.triageColor !== undefined ? change.triageColor : v.triageColor,
    chiefComplaint: change.chiefComplaint !== undefined ? change.chiefComplaint?.trim() || null : v.chiefComplaint,
    kind: change.kind ?? v.kind,
    service: change.service?.trim() || v.service,
    note: change.note !== undefined ? change.note?.trim() || null : v.note,
    endedAt: status === "done" || status === "left" ? (v.endedAt ?? now) : null,
    // An appointment becomes a visit when the patient arrives.
    arrivedAt: status === "waiting" && !v.arrivedAt ? now : v.arrivedAt,
    assignedTo: status === "consulting" ? session.staff.id : v.assignedTo,
    updatedAt: now,
    updatedBy: session.staff.id,
  };
  await db.visits.put({ ...next, dirty: 1 });
  return next;
}

/** Visits that belong to a calendar day (Haiti time). */
export async function visitsOn(day: string, db: SwenDb = localDb()): Promise<VisitRow[]> {
  // A little wider than one day in UTC, then filtered on the local day.
  const from = new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString();
  const rows = await db.visits.where("arrivedAt").aboveOrEqual(from).toArray();
  return rows.filter((v) => v.arrivedAt && localDay(v.arrivedAt) === day);
}

export async function openVisitFor(patientId: string, db: SwenDb = localDb()): Promise<VisitRow | undefined> {
  const rows = await db.visits.where("patientId").equals(patientId).toArray();
  return rows.filter((v) => OPEN_STATUSES.has(v.status)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

export async function visitsFor(patientId: string, db: SwenDb = localDb()): Promise<VisitRow[]> {
  const rows = await db.visits.where("patientId").equals(patientId).toArray();
  return rows.sort((a, b) => (b.arrivedAt ?? b.createdAt).localeCompare(a.arrivedAt ?? a.createdAt));
}

/** Most recent arrival per patient, for search results. */
export async function lastVisitByPatient(db: SwenDb = localDb()): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const v of await db.visits.toArray()) {
    const at = v.arrivedAt ?? v.createdAt;
    if ((out.get(v.patientId) ?? "") < at) out.set(v.patientId, at);
  }
  return out;
}

// ---- Observations ---------------------------------------------------------------

export interface VitalsDraft {
  rr?: number | null;
  hr?: number | null;
  sbp?: number | null;
  dbp?: number | null;
  tempC?: number | null;
  spo2?: number | null;
  avpu?: Avpu | null;
  sources?: Observation["sources"];
  note?: string | null;
  /** The patient's wristband was scanned and matched. */
  patientScanned?: boolean;
  /** Instrument per vital sign. */
  equipment?: Observation["equipment"];
  /** Visit these vitals belong to (triage). */
  visitId?: string | null;
}

export function scoreFor(patient: Pick<Patient, "birthYear" | "isPregnant">, v: VitalsDraft, cfg: MewsConfig, at: Date = new Date()): MewsResult {
  return computeMews(v, { ageYears: ageInYears(patient.birthYear, at), isPregnant: patient.isPregnant }, cfg);
}

export async function addObservation(
  session: Session,
  patient: Pick<Patient, "id" | "birthYear" | "isPregnant">,
  v: VitalsDraft,
  opts: { supersedes?: Observation } = {},
  db: SwenDb = localDb(),
): Promise<{ observation: Observation; mews: MewsResult }> {
  const cfg = await mewsConfig(db);
  // A correction keeps the time the measurement was originally taken.
  const recordedAt = opts.supersedes?.recordedAt ?? (await nowIso(db));
  const mews = scoreFor(patient, v, cfg, new Date(recordedAt));
  const observation: Observation = {
    id: crypto.randomUUID(),
    patientId: patient.id,
    recordedAt,
    recordedBy: session.staff.id,
    rr: v.rr ?? null,
    hr: v.hr ?? null,
    sbp: v.sbp ?? null,
    dbp: v.dbp ?? null,
    tempC: v.tempC ?? null,
    spo2: v.spo2 ?? null,
    avpu: v.avpu ?? null,
    sources: v.sources ?? {},
    mewsTotal: mews.total,
    mewsLevel: mews.level,
    supersedesId: opts.supersedes?.id ?? null,
    note: v.note?.trim() || null,
    patientScanned: v.patientScanned ?? false,
    equipment: v.equipment ?? {},
    visitId: v.visitId ?? opts.supersedes?.visitId ?? null,
  };
  await db.observations.put({ ...observation, dirty: 1 });
  return { observation, mews };
}

export async function observationsFor(patientId: string, db: SwenDb = localDb()): Promise<ObservationRow[]> {
  const rows = await db.observations.where("patientId").equals(patientId).toArray();
  return rows.sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
}

export async function recentObservations(sinceIso: string, db: SwenDb = localDb()): Promise<ObservationRow[]> {
  return db.observations.where("recordedAt").aboveOrEqual(sinceIso).toArray();
}

// ---- Escalations ----------------------------------------------------------------

export async function addEscalation(
  session: Session,
  obs: Pick<Observation, "id" | "patientId">,
  action: EscalationAction,
  note: string | null,
  db: SwenDb = localDb(),
): Promise<Escalation> {
  const e: Escalation = { id: crypto.randomUUID(), observationId: obs.id, patientId: obs.patientId, action, at: await nowIso(db), by: session.staff.id, note: note?.trim() || null };
  await db.escalations.put({ ...e, dirty: 1 });
  return e;
}

export async function escalationsFor(patientId: string, db: SwenDb = localDb()) {
  return db.escalations.where("patientId").equals(patientId).toArray();
}

export async function acknowledgedObservationIds(observationIds: string[], db: SwenDb = localDb()): Promise<Set<string>> {
  if (!observationIds.length) return new Set();
  const rows = await db.escalations.where("observationId").anyOf(observationIds).toArray();
  return new Set(rows.map((r) => r.observationId));
}

// ---- Inventory --------------------------------------------------------------------

export async function listItems(db: SwenDb = localDb()): Promise<Item[]> {
  return (await db.items.toArray()).sort((a, b) => (a.category ?? "").localeCompare(b.category ?? "") || a.nameHt.localeCompare(b.nameHt));
}

export async function itemByCode(code: string, db: SwenDb = localDb()): Promise<Item | undefined> {
  return db.items.where("code").equalsIgnoreCase(code).first();
}

export async function allMovements(db: SwenDb = localDb()): Promise<MovementRow[]> {
  return db.movements.toArray();
}

export async function movementsFor(itemId: string, db: SwenDb = localDb()): Promise<MovementRow[]> {
  const rows = await db.movements.where("itemId").equals(itemId).toArray();
  return rows.sort((a, b) => b.at.localeCompare(a.at));
}

export type MovementInput = Pick<StockMovement, "itemId" | "type" | "quantity"> & Partial<Pick<StockMovement, "lot" | "expiryDate" | "patientId" | "prescriptionId" | "note" | "location">>;

export async function addMovements(session: Session, inputs: MovementInput[], db: SwenDb = localDb()): Promise<StockMovement[]> {
  const at = await nowIso(db);
  const rows: MovementRow[] = inputs.map((m) => ({
    id: crypto.randomUUID(),
    itemId: m.itemId,
    type: m.type,
    quantity: Math.abs(Math.trunc(m.quantity)),
    lot: m.lot?.trim() || null,
    expiryDate: m.expiryDate || null,
    location: m.location ?? null,
    patientId: m.patientId ?? null,
    prescriptionId: m.prescriptionId ?? null,
    at,
    by: session.staff.id,
    note: m.note?.trim() || null,
    dirty: 1,
  }));
  await db.movements.bulkPut(rows);
  return rows.map(({ dirty: _d, ...m }) => (void _d, m));
}

// ---- Sync status ------------------------------------------------------------------

export async function pendingCount(db: SwenDb = localDb()): Promise<number> {
  const counts = await Promise.all([
    db.patients.where("dirty").equals(1).count(),
    db.visits.where("dirty").equals(1).count(),
    db.observations.where("dirty").equals(1).count(),
    db.escalations.where("dirty").equals(1).count(),
    db.items.where("dirty").equals(1).count(),
    db.movements.where("dirty").equals(1).count(),
    db.charges.where("dirty").equals(1).count(),
    db.payments.where("dirty").equals(1).count(),
    db.closings.where("dirty").equals(1).count(),
    db.notes.where("dirty").equals(1).count(),
    db.diagnoses.where("dirty").equals(1).count(),
    db.allergies.where("dirty").equals(1).count(),
    db.prescriptions.where("dirty").equals(1).count(),
    db.surveillance.where("dirty").equals(1).count(),
    db.labOrders.where("dirty").equals(1).count(),
    db.labResults.where("dirty").equals(1).count(),
    db.admissions.where("dirty").equals(1).count(),
    db.medAdmins.where("dirty").equals(1).count(),
    db.deaths.where("dirty").equals(1).count(),
    db.legalCases.where("dirty").equals(1).count(),
    db.legalEvents.where("dirty").equals(1).count(),
    db.coverages.where("dirty").equals(1).count(),
  ]);
  return counts.reduce((a, b) => a + b, 0);
}

// ---- Measuring instruments ------------------------------------------------------

export async function equipmentByCode(code: string, db: SwenDb = localDb()) {
  return db.equipment.where("code").equalsIgnoreCase(code.trim()).first();
}

export async function listEquipment(db: SwenDb = localDb()) {
  return db.equipment.toArray();
}
