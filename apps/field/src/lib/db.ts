/**
 * Local database (IndexedDB via Dexie). Every record a nurse creates is saved
 * here first; sync sends it to the server later.
 *
 * `dirty`: 0 = synced, 1 = waiting to be sent, 2 = rejected by the server
 * (needs a person to look at it; see Settings).
 */
import Dexie, { type EntityTable } from "dexie";
import type { Allergy, CashClosing, Charge, ClinicalNote, Diagnosis, Prescription, SurveillanceEvent, LabOrder, LabResult, Admission, MedAdministration, Death, LegalCase, LegalEvent, Insurer, Coverage, Equipment, Escalation, Item, Observation, Patient, Payment, ServicePrice, StockMovement, Visit } from "@swen/core";

export type Dirty = 0 | 1 | 2;

export interface Sealed {
  iv: string; // base64
  ct: string; // base64
}

/** Patient identity fields are encrypted at rest; only routing fields stay readable. */
export type PatientPrivate = Pick<
  Patient,
  | "givenName"
  | "familyName"
  | "otherNames"
  | "mrn"
  | "notes"
  | "sex"
  | "birthYear"
  | "birthDate"
  | "birthDatePrecision"
  | "isPregnant"
  | "phone"
  | "motherName"
  | "commune"
  | "address"
  | "nationalId"
  | "emergencyName"
  | "emergencyRelation"
  | "emergencyPhone"
  | "number"
>;

export interface PatientRow {
  id: string;
  ward: string;
  bed: string | null;
  dischargedAt: string | null;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  enc: Sealed;
  dirty: Dirty;
}

export type ObservationRow = Observation & { dirty: Dirty };
export type VisitRow = Visit & { dirty: Dirty };
export type ChargeRow = Charge & { dirty: Dirty };
export type PaymentRow = Payment & { dirty: Dirty };
export type ClosingRow = CashClosing & { dirty: Dirty };
/** Clinical notes are stored encrypted: only these fields are readable without the PIN. */
export type NoteRow = Pick<ClinicalNote, "id" | "patientId" | "visitId" | "kind" | "supersedesId" | "createdAt" | "createdBy"> & { dirty: Dirty; enc: Sealed };
export type NotePrivate = Pick<ClinicalNote, "history" | "exam" | "assessment" | "plan">;
export type DiagnosisRow = Diagnosis & { dirty: Dirty };
export type AllergyRow = Allergy & { dirty: Dirty };
export type PrescriptionRow = Prescription & { dirty: Dirty };
export type SurveillanceRow = SurveillanceEvent & { dirty: Dirty };
export type LabOrderRow = LabOrder & { dirty: Dirty };
export type LabResultRow = LabResult & { dirty: Dirty };
export type AdmissionRow = Admission & { dirty: Dirty };
export type MedAdminRow = MedAdministration & { dirty: Dirty };
export type DeathRow = Death & { dirty: Dirty };
export type LegalCaseRow = LegalCase & { dirty: Dirty };
export type LegalEventRow = LegalEvent & { dirty: Dirty };
export type CoverageRow = Coverage & { dirty: Dirty };
export type EscalationRow = Escalation & { dirty: Dirty };
export type ItemRow = Item & { dirty: Dirty };
export type MovementRow = StockMovement & { dirty: Dirty };
export type EquipmentRow = Equipment;

export interface RejectedRow {
  id: string;
  table: "patients" | "visits" | "observations" | "escalations" | "items" | "movements" | "charges" | "payments" | "closings" | "notes" | "diagnoses" | "allergies" | "prescriptions" | "surveillance" | "labOrders" | "labResults" | "admissions" | "medAdmins" | "deaths" | "legalCases" | "legalEvents" | "coverages";
  reason: string;
  at: string;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export class SwenDb extends Dexie {
  meta!: EntityTable<MetaRow, "key">;
  patients!: EntityTable<PatientRow, "id">;
  observations!: EntityTable<ObservationRow, "id">;
  escalations!: EntityTable<EscalationRow, "id">;
  items!: EntityTable<ItemRow, "id">;
  movements!: EntityTable<MovementRow, "id">;
  rejected!: EntityTable<RejectedRow, "id">;
  equipment!: EntityTable<EquipmentRow, "id">;
  visits!: EntityTable<VisitRow, "id">;
  prices!: EntityTable<ServicePrice, "id">;
  insurers!: EntityTable<Insurer, "id">;
  coverages!: EntityTable<CoverageRow, "id">;
  charges!: EntityTable<ChargeRow, "id">;
  payments!: EntityTable<PaymentRow, "id">;
  closings!: EntityTable<ClosingRow, "id">;
  notes!: EntityTable<NoteRow, "id">;
  diagnoses!: EntityTable<DiagnosisRow, "id">;
  allergies!: EntityTable<AllergyRow, "id">;
  prescriptions!: EntityTable<PrescriptionRow, "id">;
  surveillance!: EntityTable<SurveillanceRow, "id">;
  labOrders!: EntityTable<LabOrderRow, "id">;
  labResults!: EntityTable<LabResultRow, "id">;
  admissions!: EntityTable<AdmissionRow, "id">;
  medAdmins!: EntityTable<MedAdminRow, "id">;
  deaths!: EntityTable<DeathRow, "id">;
  legalCases!: EntityTable<LegalCaseRow, "id">;
  legalEvents!: EntityTable<LegalEventRow, "id">;

  constructor(name = "swen") {
    super(name);
    this.version(1).stores({
      meta: "key",
      patients: "id, ward, dirty, updatedAt",
      observations: "id, patientId, recordedAt, dirty, [patientId+recordedAt]",
      escalations: "id, observationId, patientId, dirty",
      items: "id, &code, dirty",
      movements: "id, itemId, at, dirty",
      rejected: "id, table",
    });
    // v2: measuring instruments, for traceability.
    this.version(2).stores({ equipment: "id, &code" });
    // v3: visits (appointments, queue, stays).
    this.version(3).stores({ visits: "id, patientId, status, arrivedAt, dirty, updatedAt" });
    // v4: billing (price list, bill lines, payments, cash closings).
    this.version(4).stores({
      prices: "id, &code, category",
      charges: "id, patientId, visitId, dirty, createdAt",
      payments: "id, patientId, dirty, createdAt, createdBy",
      closings: "id, createdBy, createdAt, dirty",
    });
    // v5: consultation (notes encrypted, diagnoses, allergies).
    this.version(5).stores({
      notes: "id, patientId, visitId, dirty, createdAt",
      diagnoses: "id, patientId, visitId, code, dirty, createdAt",
      allergies: "id, patientId, dirty",
    });
    // v6: prescriptions; dispenses are found by patient.
    this.version(6).stores({
      prescriptions: "id, patientId, visitId, dirty, updatedAt",
      movements: "id, itemId, at, dirty, patientId",
    });
    // v7: disease surveillance case events.
    this.version(7).stores({ surveillance: "id, caseId, patientId, dirty, createdAt" });
    // v8: lab orders and results.
    this.version(8).stores({ labOrders: "id, patientId, visitId, dirty, updatedAt", labResults: "id, orderId, patientId, dirty, createdAt" });
    // v9: hospital stays and the medication chart.
    this.version(9).stores({ admissions: "id, patientId, status, dirty, updatedAt", medAdmins: "id, prescriptionId, patientId, dirty, createdAt" });
    // v10: deaths, medico-legal and custody cases, and their log.
    this.version(10).stores({ deaths: "id, patientId, dirty, updatedAt", legalCases: "id, patientId, type, dirty, updatedAt", legalEvents: "id, caseId, patientId, dirty, createdAt" });
    // v11: insurers (from the dashboard) and patients' coverage.
    this.version(11).stores({ insurers: "id, code", coverages: "id, patientId, dirty, updatedAt" });
  }
}

let instance: SwenDb | null = null;
export function localDb(): SwenDb {
  if (!instance) instance = new SwenDb();
  return instance;
}

/** For tests: use a separate database. */
export function setLocalDb(db: SwenDb): void {
  instance = db;
}

// ---- Typed key-value settings ------------------------------------------------

export interface DeviceRegistration {
  serverUrl: string;
  deviceId: string;
  deviceToken: string;
  deviceName: string;
  facility: { id: string; name: string };
  enrolledAt: string;
}

export interface WrappedKey {
  salt: string;
  iv: string;
  ct: string;
  iterations: number;
  /** When this was created (last successful online unlock). */
  wrappedAt?: string;
}

export interface LocalLockout {
  failures: number;
  lockedUntil: number | null;
}

export interface MetaTypes {
  device: DeviceRegistration;
  roster: import("@swen/core").Staff[];
  pullCursor: string;
  clockOffsetMs: number;
  lastSyncAt: string;
  mewsConfig: unknown;
  locale: import("@swen/core").Locale;
  /** Per staff id: the device data key, wrapped with a key derived from their PIN. */
  wrappedKeys: Record<string, WrappedKey>;
  /** Per staff id: the sync session token, encrypted with the device data key. */
  sessions: Record<string, { sealed: Sealed; expiresAt: string }>;
  lockouts: Record<string, LocalLockout>;
  revoked: boolean;
  /** Last receipt number this tablet issued. */
  receiptCounter: number;
}

export async function getMeta<K extends keyof MetaTypes>(key: K, db: SwenDb = localDb()): Promise<MetaTypes[K] | undefined> {
  return (await db.meta.get(key))?.value as MetaTypes[K] | undefined;
}

export async function setMeta<K extends keyof MetaTypes>(key: K, value: MetaTypes[K], db: SwenDb = localDb()): Promise<void> {
  await db.meta.put({ key, value });
}
