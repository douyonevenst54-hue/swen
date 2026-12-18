/**
 * Record shapes shared by the field app and the server, and the sync contract.
 *
 * Two kinds of records:
 *  - Append-only (observations, escalations, stock movements): never edited.
 *    A correction is a new record that points at the old one. Sync is
 *    idempotent by id, so there are no conflicts.
 *  - Last-write-wins (patients, items): the copy with the newest `updatedAt`
 *    wins. Device clocks are corrected with the offset the server reports.
 */
import { z } from "zod";
import { AVPU } from "./mews";

const uuid = z.string().uuid();
const isoDateTime = z.string().datetime({ offset: true });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optNum = z.number().finite().nullable().optional();

export const Role = z.enum(["nurse", "doctor", "pharmacy", "supervisor", "reception", "cashier", "focal", "lab"]);
export type Role = z.infer<typeof Role>;

export const Sex = z.enum(["F", "M", "U"]);
export type Sex = z.infer<typeof Sex>;

const optText = (max: number) => z.string().max(max).nullable().optional();

export const BirthDatePrecisionSchema = z.enum(["exact", "year", "estimated"]);

export const PatientSchema = z.object({
  id: uuid,
  /** Empty when the patient is not on a ward (outpatient). */
  ward: z.string().max(60),
  bed: z.string().max(20).nullable().optional(),
  mrn: z.string().max(60).nullable().optional(),
  givenName: z.string().min(1).max(120),
  familyName: z.string().min(1).max(120),
  sex: Sex,
  /** Maiden name, married name, nickname: any other name the person is known by. */
  otherNames: optText(200),
  birthYear: z.number().int().min(1900).max(2100).nullable().optional(),
  /** Full date when known (YYYY-MM-DD). */
  birthDate: isoDate.nullable().optional(),
  /** Whether the birth year is exact, the year only, or estimated from the age. */
  birthDatePrecision: BirthDatePrecisionSchema.nullable().optional(),
  isPregnant: z.boolean().default(false),
  phone: optText(40),
  motherName: optText(120),
  commune: optText(80),
  /** Section communale, neighbourhood, landmarks. */
  address: optText(200),
  nationalId: optText(40),
  emergencyName: optText(120),
  emergencyRelation: optText(60),
  emergencyPhone: optText(40),
  /** Patient number, assigned by the server in the facility's series (e.g. HUL-000123). */
  number: optText(30),
  notes: z.string().max(2000).nullable().optional(),
  dischargedAt: isoDateTime.nullable().optional(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  updatedBy: uuid,
});
export type Patient = z.infer<typeof PatientSchema>;

export const ObservationSchema = z.object({
  id: uuid,
  patientId: uuid,
  recordedAt: isoDateTime,
  recordedBy: uuid,
  rr: optNum,
  hr: optNum,
  sbp: optNum,
  dbp: optNum,
  tempC: optNum,
  spo2: optNum,
  avpu: z.enum(AVPU).nullable().optional(),
  /** Which values came from a Bluetooth device rather than typing. */
  sources: z.record(z.string(), z.enum(["manual", "ble"])).default({}),
  /** Score as computed on the device; the server recomputes and stores its own. */
  mewsTotal: z.number().int().nullable().optional(),
  mewsLevel: z.enum(["low", "medium", "high"]).nullable().optional(),
  supersedesId: uuid.nullable().optional(),
  note: z.string().max(1000).nullable().optional(),
  /** True when the nurse scanned the patient's wristband before saving. */
  patientScanned: z.boolean().default(false),
  /** Which registered instrument measured each vital sign, e.g. { spo2: <equipment id> }. */
  equipment: z.record(z.string(), uuid).default({}),
  /** The visit (e.g. triage at arrival) this reading belongs to. */
  visitId: uuid.nullable().optional(),
});
export type Observation = z.infer<typeof ObservationSchema>;

// ---- Visits ---------------------------------------------------------------------

/**
 * A visit is the spine of the record: an appointment, an outpatient
 * consultation, an emergency or an inpatient stay. It moves through the queue
 * statuses; last write wins.
 */
export const VisitKind = z.enum(["outpatient", "emergency", "inpatient"]);
export type VisitKind = z.infer<typeof VisitKind>;
export const VisitStatus = z.enum(["booked", "waiting", "triaged", "consulting", "done", "left", "cancelled", "missed"]);
export type VisitStatus = z.infer<typeof VisitStatus>;
/** Emergency triage colour (South African Triage Scale): red = immediate … green = can wait. */
export const TriageColor = z.enum(["red", "orange", "yellow", "green"]);
export type TriageColor = z.infer<typeof TriageColor>;

export const VisitSchema = z.object({
  id: uuid,
  patientId: uuid,
  kind: VisitKind,
  service: z.string().min(1).max(80),
  status: VisitStatus,
  /** Appointment date and time, for booked visits. */
  scheduledFor: isoDateTime.nullable().optional(),
  arrivedAt: isoDateTime.nullable().optional(),
  endedAt: isoDateTime.nullable().optional(),
  triageColor: TriageColor.nullable().optional(),
  chiefComplaint: optText(300),
  /** Doctor the patient is waiting for, if any. */
  assignedTo: uuid.nullable().optional(),
  note: optText(1000),
  createdAt: isoDateTime,
  createdBy: uuid,
  updatedAt: isoDateTime,
  updatedBy: uuid,
});
export type Visit = z.infer<typeof VisitSchema>;

// ---- Consultation -------------------------------------------------------------
// Append-only, like vitals: a correction is a new record pointing at the old one.

export const NoteKind = z.enum(["consultation", "progress", "nursing"]);
export type NoteKind = z.infer<typeof NoteKind>;

/** A clinician's note. Only doctors (and supervisors) may write consultation notes. */
export const ClinicalNoteSchema = z.object({
  id: uuid,
  patientId: uuid,
  visitId: uuid.nullable().optional(),
  kind: NoteKind,
  /** History of the present illness, what the patient reports. */
  history: z.string().max(5000).nullable().optional(),
  /** Physical examination. */
  exam: z.string().max(5000).nullable().optional(),
  /** Assessment / clinical impression. */
  assessment: z.string().max(3000).nullable().optional(),
  /** Plan: treatment, tests, advice, follow-up. */
  plan: z.string().max(5000).nullable().optional(),
  /** This note corrects an earlier one, which stays in the record. */
  supersedesId: uuid.nullable().optional(),
  createdAt: isoDateTime,
  createdBy: uuid,
});
export type ClinicalNote = z.infer<typeof ClinicalNoteSchema>;

export const DiagnosisCertainty = z.enum(["suspected", "confirmed"]);

/** A diagnosis made in a visit. Removing one is a new record with removed = true and supersedesId. */
export const DiagnosisSchema = z.object({
  id: uuid,
  patientId: uuid,
  visitId: uuid.nullable().optional(),
  /** ICD-10 code, or null for a free-text diagnosis. */
  code: z.string().max(10).nullable().optional(),
  label: z.string().min(1).max(200),
  primary: z.boolean().default(false),
  certainty: DiagnosisCertainty,
  /** Long-term condition: stays on the patient's problem list. */
  chronic: z.boolean().default(false),
  removed: z.boolean().default(false),
  supersedesId: uuid.nullable().optional(),
  createdAt: isoDateTime,
  createdBy: uuid,
});
export type Diagnosis = z.infer<typeof DiagnosisSchema>;

export const AllergySeverity = z.enum(["mild", "moderate", "severe"]);

/** A known allergy. Removing one is a new record with removed = true and supersedesId. */
export const AllergySchema = z.object({
  id: uuid,
  patientId: uuid,
  substance: z.string().min(1).max(120),
  reaction: z.string().max(200).nullable().optional(),
  severity: AllergySeverity,
  removed: z.boolean().default(false),
  supersedesId: uuid.nullable().optional(),
  createdAt: isoDateTime,
  createdBy: uuid,
});
export type Allergy = z.infer<typeof AllergySchema>;

// ---- Prescriptions --------------------------------------------------------------

export const Frequency = z.enum(["once", "daily", "bid", "tid", "qid", "q6h", "q8h", "prn"]);
export type Frequency = z.infer<typeof Frequency>;
export const Route = z.enum(["po", "iv", "im", "sc", "topical", "inhaled", "rectal", "vaginal", "eye", "ear", "other"]);
export type Route = z.infer<typeof Route>;

/**
 * One medicine prescribed by a doctor. Last write wins (a doctor may cancel
 * it); what was actually given is the stock movements that point at it.
 */
export const PrescriptionSchema = z.object({
  id: uuid,
  patientId: uuid,
  visitId: uuid.nullable().optional(),
  /** Item from the facility's stock; null when the patient must buy it outside. */
  itemId: uuid.nullable().optional(),
  /** Medicine name as written on the prescription. */
  drug: z.string().min(1).max(160),
  /** E.g. "500 mg", "1 tablet", "5 ml". */
  dose: z.string().min(1).max(60),
  route: Route,
  frequency: Frequency,
  durationDays: z.number().int().min(0).max(365).nullable().optional(),
  /** Units to give from stock (tablets, bottles…). */
  quantity: z.number().int().min(0).max(10_000),
  instructions: z.string().max(500).nullable().optional(),
  /** The doctor saw an allergy warning and prescribed anyway; the reason is kept. */
  allergyOverride: z.string().max(300).nullable().optional(),
  cancelledAt: isoDateTime.nullable().optional(),
  cancelReason: z.string().max(300).nullable().optional(),
  createdAt: isoDateTime,
  createdBy: uuid,
  updatedAt: isoDateTime,
  updatedBy: uuid,
});
export type Prescription = z.infer<typeof PrescriptionSchema>;

// ---- Billing ----------------------------------------------------------------------
// Amounts are integers in centimes (1 HTG = 100 centimes): no rounding errors.

const money = z.number().int().min(-100_000_000).max(100_000_000);

export const PriceCategory = z.enum(["consultation", "lab", "imaging", "procedure", "bed", "medicine", "supply", "other"]);
export type PriceCategory = z.infer<typeof PriceCategory>;

/** One line of the facility's price list. Managed on the dashboard; tablets only read it. */
export const ServicePriceSchema = z.object({
  id: uuid,
  code: z.string().min(1).max(30),
  name: z.string().min(1).max(120),
  category: PriceCategory,
  price: z.number().int().min(0).max(100_000_000),
  active: z.boolean(),
  updatedAt: isoDateTime,
});
export type ServicePrice = z.infer<typeof ServicePriceSchema>;

export const ChargeSource = z.enum(["checkin", "pharmacy", "manual", "lab"]);

/**
 * One line on a patient's bill. Append-only: a line is cancelled by a new line
 * with voidsId set, the opposite amount and a reason.
 */
export const ChargeSchema = z.object({
  id: uuid,
  patientId: uuid,
  visitId: uuid.nullable().optional(),
  priceId: uuid.nullable().optional(),
  itemId: uuid.nullable().optional(),
  code: z.string().min(1).max(30),
  description: z.string().min(1).max(160),
  quantity: z.number().int().min(-1000).max(1000),
  unitPrice: z.number().int().min(0).max(100_000_000),
  amount: money,
  source: ChargeSource,
  voidsId: uuid.nullable().optional(),
  reason: z.string().max(300).nullable().optional(),
  /** The patient's insurance when the charge was made, and the part the insurer pays (centimes; negative on a cancellation). */
  coverageId: uuid.nullable().optional(),
  insurerShare: money.nullable().optional(),
  createdAt: isoDateTime,
  createdBy: uuid,
});
export type Charge = z.infer<typeof ChargeSchema>;

/** An insurer the facility works with (managed on the dashboard, sent to tablets like the price list). */
export const InsurerSchema = z.object({
  id: uuid,
  code: z.string().min(1).max(30),
  name: z.string().min(1).max(120),
  /** Share of each charge the insurer pays, unless the patient's coverage says otherwise. */
  coveragePercent: z.number().int().min(0).max(100),
  active: z.boolean(),
  updatedAt: isoDateTime,
});
export type Insurer = z.infer<typeof InsurerSchema>;

export const CoverageRelation = z.enum(["self", "spouse", "child", "other"]);

/** A patient's insurance (last write wins). */
export const CoverageSchema = z.object({
  id: uuid,
  patientId: uuid,
  insurerId: uuid,
  memberNumber: z.string().min(1).max(60),
  holderName: z.string().max(120).nullable().optional(),
  relation: CoverageRelation.default("self"),
  /** Overrides the insurer's default share for this patient's plan. */
  coveragePercent: z.number().int().min(0).max(100).nullable().optional(),
  validUntil: isoDate.nullable().optional(),
  active: z.boolean(),
  createdAt: isoDateTime,
  createdBy: uuid,
  updatedAt: isoDateTime,
  updatedBy: uuid,
});
export type Coverage = z.infer<typeof CoverageSchema>;

export const PaymentMethod = z.enum(["cash", "moncash", "natcash", "card", "transfer", "waiver"]);
export type PaymentMethod = z.infer<typeof PaymentMethod>;

/**
 * Money received (or a fee waived). Append-only: a payment is cancelled by a
 * new record with voidsId set, the opposite amount and a reason.
 */
export const PaymentSchema = z.object({
  id: uuid,
  patientId: uuid,
  visitId: uuid.nullable().optional(),
  amount: money,
  method: PaymentMethod,
  /** Mobile-money or bank transaction number. */
  reference: z.string().max(80).nullable().optional(),
  /** Printed on the receipt; made on the tablet from its own series. */
  receiptNo: z.string().min(1).max(30),
  voidsId: uuid.nullable().optional(),
  reason: z.string().max(300).nullable().optional(),
  createdAt: isoDateTime,
  createdBy: uuid,
});
export type Payment = z.infer<typeof PaymentSchema>;

/** A cashier's end-of-day count. Append-only. */
export const CashClosingSchema = z.object({
  id: uuid,
  from: isoDateTime,
  to: isoDateTime,
  /** What Swen recorded, per payment method, in centimes. */
  expected: z.partialRecord(PaymentMethod, money),
  /** Cash actually counted in the drawer, in centimes. */
  countedCash: money,
  note: z.string().max(500).nullable().optional(),
  createdAt: isoDateTime,
  createdBy: uuid,
});
export type CashClosing = z.infer<typeof CashClosingSchema>;

export const EquipmentSchema = z.object({
  id: uuid,
  code: z.string().min(1).max(64),
  name: z.string().min(1).max(120),
  kind: z.enum(["oximeter", "bp", "thermometer", "other"]),
  serial: z.string().max(120).nullable().optional(),
  lastCheckedAt: isoDateTime.nullable().optional(),
  active: z.boolean(),
  updatedAt: isoDateTime,
});
export type Equipment = z.infer<typeof EquipmentSchema>;

export const EscalationAction = z.enum([
  "informed_nurse_in_charge",
  "called_doctor",
  "doctor_reviewed",
  "increased_monitoring",
  "transferred",
  "other",
]);
export type EscalationAction = z.infer<typeof EscalationAction>;

export const EscalationSchema = z.object({
  id: uuid,
  observationId: uuid,
  patientId: uuid,
  action: EscalationAction,
  at: isoDateTime,
  by: uuid,
  note: z.string().max(1000).nullable().optional(),
});
export type Escalation = z.infer<typeof EscalationSchema>;

export const ItemSchema = z.object({
  id: uuid,
  code: z.string().min(1).max(64),
  nameHt: z.string().min(1).max(120),
  nameFr: z.string().min(1).max(120),
  unit: z.string().min(1).max(30),
  category: z.string().max(60).nullable().optional(),
  minStock: z.number().int().min(0),
  active: z.boolean().default(true),
  /** Price per unit in centimes (1 HTG = 100), when the item is billed to patients. */
  price: z.number().int().min(0).max(100_000_000).nullable().optional(),
  updatedAt: isoDateTime,
});
export type Item = z.infer<typeof ItemSchema>;

export const MovementType = z.enum([
  "receive",
  "dispense",
  "transfer_in",
  "transfer_out",
  "adjust_up",
  "adjust_down",
  "expire",
  "damage",
]);

export const StockMovementSchema = z.object({
  id: uuid,
  itemId: uuid,
  type: MovementType,
  /** Always positive; direction comes from `type`. */
  quantity: z.number().int().positive(),
  lot: z.string().max(60).nullable().optional(),
  expiryDate: isoDate.nullable().optional(),
  location: z.string().max(60).nullable().optional(),
  patientId: uuid.nullable().optional(),
  /** The prescription this dispense fills, if any. */
  prescriptionId: uuid.nullable().optional(),
  at: isoDateTime,
  by: uuid,
  note: z.string().max(500).nullable().optional(),
});
export type StockMovement = z.infer<typeof StockMovementSchema>;

export const StaffSchema = z.object({
  id: uuid,
  name: z.string(),
  role: Role,
  active: z.boolean(),
  /** When the PIN was last set. A device drops an offline key wrapped before this. */
  pinSetAt: isoDateTime,
});
export type Staff = z.infer<typeof StaffSchema>;

// ---- Sync contract ----------------------------------------------------------

export const PUSH_BATCH_LIMIT = 200;

export const SurveillanceEventKind = z.enum(["opened", "declared", "isolated", "sample", "focal_informed", "mspp_notified", "closed"]);
export type SurveillanceEventKind = z.infer<typeof SurveillanceEventKind>;
export const SurveillanceOutcome = z.enum(["confirmed", "ruled_out", "other"]);
export type SurveillanceOutcome = z.infer<typeof SurveillanceOutcome>;

/**
 * One step in a surveillance case (append-only). A case opens when a doctor
 * records a notifiable diagnosis or a warning sign; later steps (declared,
 * isolated, sample, focal point and MSPP informed, closed) share its caseId.
 */
export const SurveillanceEventSchema = z.object({
  id: uuid,
  caseId: uuid,
  patientId: uuid,
  visitId: uuid.nullable().optional(),
  kind: SurveillanceEventKind,
  /** On "opened": ICD-10 code, or "syn:<key>" for a warning sign. */
  trigger: z.string().max(20).nullable().optional(),
  label: z.string().max(200).nullable().optional(),
  diagnosisId: uuid.nullable().optional(),
  outcome: SurveillanceOutcome.nullable().optional(),
  note: z.string().max(500).nullable().optional(),
  createdAt: isoDateTime,
  createdBy: uuid,
});
export type SurveillanceEvent = z.infer<typeof SurveillanceEventSchema>;

export const LabFlagSchema = z.enum(["normal", "low", "high", "critical_low", "critical_high", "abnormal"]);

/**
 * A lab test ordered for a patient (last write wins: sample collected, cancelled).
 * testCode is a catalog code (see lab.ts) or a price-list code for other tests.
 */
export const LabOrderSchema = z.object({
  id: uuid,
  patientId: uuid,
  visitId: uuid.nullable().optional(),
  testCode: z.string().min(1).max(30),
  label: z.string().min(1).max(160),
  urgent: z.boolean().default(false),
  note: z.string().max(300).nullable().optional(),
  /** The bill line made when ordering, if the test has a price. */
  chargeId: uuid.nullable().optional(),
  collectedAt: isoDateTime.nullable().optional(),
  collectedBy: uuid.nullable().optional(),
  cancelledAt: isoDateTime.nullable().optional(),
  cancelReason: z.string().max(300).nullable().optional(),
  createdAt: isoDateTime,
  createdBy: uuid,
  updatedAt: isoDateTime,
  updatedBy: uuid,
});
export type LabOrder = z.infer<typeof LabOrderSchema>;

/** A result (append-only); a correction is a new result with supersedesId. */
export const LabResultSchema = z.object({
  id: uuid,
  orderId: uuid,
  patientId: uuid,
  value: z.string().min(1).max(1000),
  unit: z.string().max(20).nullable().optional(),
  flag: LabFlagSchema.nullable().optional(),
  note: z.string().max(300).nullable().optional(),
  supersedesId: uuid.nullable().optional(),
  createdAt: isoDateTime,
  createdBy: uuid,
});
export type LabResult = z.infer<typeof LabResultSchema>;

export const AdmissionStatus = z.enum(["admitted", "discharged", "referred", "left", "died"]);
export type AdmissionStatus = z.infer<typeof AdmissionStatus>;
export const DischargeCondition = z.enum(["improved", "unchanged", "worse"]);
export const ReferUrgency = z.enum(["routine", "urgent", "emergency"]);

/**
 * A hospital stay (last write wins): admission to a ward and bed, then
 * discharge home, referral to another facility, or leaving against advice.
 */
export const AdmissionSchema = z.object({
  id: uuid,
  patientId: uuid,
  visitId: uuid.nullable().optional(),
  ward: z.string().min(1).max(60),
  bed: z.string().max(20).nullable().optional(),
  reason: z.string().min(1).max(500),
  attendingId: uuid.nullable().optional(),
  status: AdmissionStatus,
  admittedAt: isoDateTime,
  admittedBy: uuid,
  condition: DischargeCondition.nullable().optional(),
  dischargeDiagnosis: z.string().max(500).nullable().optional(),
  summary: z.string().max(5000).nullable().optional(),
  dischargeMeds: z.string().max(2000).nullable().optional(),
  instructions: z.string().max(2000).nullable().optional(),
  followUpAt: isoDateTime.nullable().optional(),
  followUpNote: z.string().max(300).nullable().optional(),
  followUpVisitId: uuid.nullable().optional(),
  dischargedAt: isoDateTime.nullable().optional(),
  dischargedBy: uuid.nullable().optional(),
  referTo: z.string().max(200).nullable().optional(),
  referReason: z.string().max(1000).nullable().optional(),
  referUrgency: ReferUrgency.nullable().optional(),
  counterReferral: z.string().max(3000).nullable().optional(),
  counterReferralAt: isoDateTime.nullable().optional(),
  updatedAt: isoDateTime,
  updatedBy: uuid,
});
export type Admission = z.infer<typeof AdmissionSchema>;

export const MedAdminStatus = z.enum(["given", "refused", "held", "not_available"]);
export type MedAdminStatus = z.infer<typeof MedAdminStatus>;

/** A dose on the medication chart (append-only): given, refused, held or not available. */
export const MedAdministrationSchema = z.object({
  id: uuid,
  prescriptionId: uuid,
  patientId: uuid,
  /** The planned dose time; null for an "as needed" dose. */
  scheduledFor: isoDateTime.nullable().optional(),
  status: MedAdminStatus,
  note: z.string().max(300).nullable().optional(),
  createdAt: isoDateTime,
  createdBy: uuid,
});
export type MedAdministration = z.infer<typeof MedAdministrationSchema>;

export const DeathManner = z.enum(["natural", "accident", "suicide", "homicide", "undetermined", "pending"]);
export type DeathManner = z.infer<typeof DeathManner>;
export const DeathPlace = z.enum(["ward", "emergency", "outpatient", "arrived_dead"]);

/** A death, confirmed by a doctor (last write wins: causes can be completed). */
export const DeathSchema = z.object({
  id: uuid,
  patientId: uuid,
  admissionId: uuid.nullable().optional(),
  visitId: uuid.nullable().optional(),
  diedAt: isoDateTime,
  place: DeathPlace,
  /** Cause chain: (a) immediate, (b) due to, (c) underlying, plus other significant conditions. */
  causeImmediate: z.string().min(1).max(300),
  causeImmediateCode: z.string().max(10).nullable().optional(),
  causeDueTo: z.string().max(300).nullable().optional(),
  causeUnderlying: z.string().max(300).nullable().optional(),
  causeUnderlyingCode: z.string().max(10).nullable().optional(),
  otherConditions: z.string().max(500).nullable().optional(),
  manner: DeathManner,
  note: z.string().max(1000).nullable().optional(),
  confirmedAt: isoDateTime,
  confirmedBy: uuid,
  updatedAt: isoDateTime,
  updatedBy: uuid,
});
export type Death = z.infer<typeof DeathSchema>;

export const LegalCaseType = z.enum(["medico_legal", "custody"]);
export const MedicoLegalKind = z.enum(["assault", "gunshot", "stab", "sexual_violence", "road_accident", "domestic_violence", "child_abuse", "burn", "poisoning", "other"]);
export const InjuryRegion = z.enum(["head", "face", "neck", "chest", "abdomen", "back", "pelvis", "left_arm", "right_arm", "left_hand", "right_hand", "left_leg", "right_leg", "left_foot", "right_foot"]);
export const InjuryKind = z.enum(["bruise", "abrasion", "cut", "stab_wound", "gunshot_entry", "gunshot_exit", "burn", "fracture", "bite", "swelling", "other"]);
export const InjurySchema = z.object({
  region: InjuryRegion,
  kind: InjuryKind,
  sizeCm: z.number().min(0).max(200).nullable().optional(),
  note: z.string().max(200).nullable().optional(),
});
export type Injury = z.infer<typeof InjurySchema>;
export const CustodyRestriction = z.enum(["guard_present", "no_visitors", "no_phone", "restrained"]);

/**
 * A medico-legal case (injuries for the authorities, restricted access) or a
 * patient in custody (escort, restrictions). Last write wins.
 */
export const LegalCaseSchema = z.object({
  id: uuid,
  patientId: uuid,
  visitId: uuid.nullable().optional(),
  type: LegalCaseType,
  kind: MedicoLegalKind.nullable().optional(),
  /** Only doctors, nurses and supervisors see the details. */
  restricted: z.boolean().default(true),
  circumstances: z.string().max(3000).nullable().optional(),
  injuries: z.array(InjurySchema).max(60).default([]),
  /** Days of total incapacity for work (ITT) given on the certificate. */
  incapacityDays: z.number().int().min(0).max(365).nullable().optional(),
  authority: z.string().max(200).nullable().optional(),
  reference: z.string().max(100).nullable().optional(),
  escortName: z.string().max(120).nullable().optional(),
  escortBadge: z.string().max(60).nullable().optional(),
  escortPhone: z.string().max(40).nullable().optional(),
  restrictions: z.array(CustodyRestriction).max(4).default([]),
  openedAt: isoDateTime,
  openedBy: uuid,
  closedAt: isoDateTime.nullable().optional(),
  closedBy: uuid.nullable().optional(),
  updatedAt: isoDateTime,
  updatedBy: uuid,
});
export type LegalCase = z.infer<typeof LegalCaseSchema>;

export const LegalEventKind = z.enum([
  "family_notified",
  "body_to_mortuary",
  "authority_clearance",
  "body_released",
  "evidence_collected",
  "evidence_handed",
  "authority_notified",
  "certificate_issued",
  "restraint_check",
  "escort_changed",
]);
export type LegalEventKind = z.infer<typeof LegalEventKind>;

/**
 * One step in a log that is never edited: the body's path (family told,
 * mortuary, clearance, release), the evidence chain, authorities told,
 * certificates issued, restraint checks. caseId is a Death or LegalCase id.
 */
export const LegalEventSchema = z.object({
  id: uuid,
  caseId: uuid,
  patientId: uuid,
  kind: LegalEventKind,
  /** Evidence item, mortuary place, document. */
  item: z.string().max(200).nullable().optional(),
  sealNumber: z.string().max(60).nullable().optional(),
  /** The person something went to (family member, officer, authority). */
  personName: z.string().max(120).nullable().optional(),
  personRole: z.string().max(80).nullable().optional(),
  personId: z.string().max(60).nullable().optional(),
  personPhone: z.string().max(40).nullable().optional(),
  reference: z.string().max(100).nullable().optional(),
  /** Restraint check: circulation and skin fine. */
  ok: z.boolean().nullable().optional(),
  note: z.string().max(500).nullable().optional(),
  createdAt: isoDateTime,
  createdBy: uuid,
});
export type LegalEvent = z.infer<typeof LegalEventSchema>;

export const PushRequestSchema = z.object({
  patients: z.array(PatientSchema).max(PUSH_BATCH_LIMIT).default([]),
  visits: z.array(VisitSchema).max(PUSH_BATCH_LIMIT).default([]),
  observations: z.array(ObservationSchema).max(PUSH_BATCH_LIMIT).default([]),
  escalations: z.array(EscalationSchema).max(PUSH_BATCH_LIMIT).default([]),
  items: z.array(ItemSchema).max(PUSH_BATCH_LIMIT).default([]),
  movements: z.array(StockMovementSchema).max(PUSH_BATCH_LIMIT).default([]),
  charges: z.array(ChargeSchema).max(PUSH_BATCH_LIMIT).default([]),
  payments: z.array(PaymentSchema).max(PUSH_BATCH_LIMIT).default([]),
  closings: z.array(CashClosingSchema).max(PUSH_BATCH_LIMIT).default([]),
  notes: z.array(ClinicalNoteSchema).max(PUSH_BATCH_LIMIT).default([]),
  diagnoses: z.array(DiagnosisSchema).max(PUSH_BATCH_LIMIT).default([]),
  allergies: z.array(AllergySchema).max(PUSH_BATCH_LIMIT).default([]),
  prescriptions: z.array(PrescriptionSchema).max(PUSH_BATCH_LIMIT).default([]),
  surveillance: z.array(SurveillanceEventSchema).max(PUSH_BATCH_LIMIT).default([]),
  labOrders: z.array(LabOrderSchema).max(PUSH_BATCH_LIMIT).default([]),
  labResults: z.array(LabResultSchema).max(PUSH_BATCH_LIMIT).default([]),
  admissions: z.array(AdmissionSchema).max(PUSH_BATCH_LIMIT).default([]),
  medAdmins: z.array(MedAdministrationSchema).max(PUSH_BATCH_LIMIT).default([]),
  deaths: z.array(DeathSchema).max(PUSH_BATCH_LIMIT).default([]),
  legalCases: z.array(LegalCaseSchema).max(PUSH_BATCH_LIMIT).default([]),
  legalEvents: z.array(LegalEventSchema).max(PUSH_BATCH_LIMIT).default([]),
  coverages: z.array(CoverageSchema).max(PUSH_BATCH_LIMIT).default([]),
});
export type PushRequest = z.infer<typeof PushRequestSchema>;
/** A push body before defaults are filled in: lists that are left out are empty. */
export type PushRequestInput = z.input<typeof PushRequestSchema>;

export interface PushResponse {
  /** Ids now safely stored on the server (including ones it already had). */
  accepted: string[];
  /**
   * Records the server would not store. `retryable` means a record it depends
   * on (e.g. the patient) has not arrived yet, so the device should try again
   * later. Non-retryable records need a person to look at them.
   */
  rejected: { id: string; reason: RejectReason; retryable: boolean }[];
  serverTime: string;
}

export type RejectReason =
  | "unknown_patient"
  | "unknown_visit"
  | "unknown_charge"
  | "unknown_payment"
  | "bad_void"
  | "unknown_price"
  | "not_allowed"
  | "unknown_observation"
  | "unknown_item"
  | "unknown_staff"
  | "other_facility"
  | "duplicate_code"
  | "invalid";

export const RETRYABLE_REASONS: ReadonlySet<RejectReason> = new Set(["unknown_patient", "unknown_observation", "unknown_item", "unknown_visit", "unknown_charge", "unknown_payment"]);

export interface PullResponse {
  cursor: string;
  hasMore: boolean;
  serverTime: string;
  facility: { id: string; name: string; mewsConfig: unknown | null };
  staff: Staff[];
  changes: {
    patients: Patient[];
    visits: Visit[];
    observations: Observation[];
    escalations: Escalation[];
    items: Item[];
    movements: StockMovement[];
    prices?: ServicePrice[];
    charges?: Charge[];
    payments?: Payment[];
    closings?: CashClosing[];
    notes?: ClinicalNote[];
    diagnoses?: Diagnosis[];
    allergies?: Allergy[];
    prescriptions?: Prescription[];
    surveillance?: SurveillanceEvent[];
    labOrders?: LabOrder[];
    labResults?: LabResult[];
    admissions?: Admission[];
    medAdmins?: MedAdministration[];
    deaths?: Death[];
    legalCases?: LegalCase[];
    legalEvents?: LegalEvent[];
    insurers?: Insurer[];
    coverages?: Coverage[];
    equipment: Equipment[];
  };
}

export interface EnrollResponse {
  deviceId: string;
  deviceToken: string;
  facility: { id: string; name: string };
  staff: Staff[];
  serverTime: string;
}

export interface RosterResponse {
  staff: Staff[];
  serverTime: string;
}

export interface UnlockResponse {
  staff: Staff;
  /** Base64 raw AES-256 key that encrypts patient data on this device. */
  deviceKey: string;
  /** Bearer token for sync, sent as X-Staff-Session. */
  session: { token: string; expiresAt: string };
  serverTime: string;
}

/** Error body for every non-2xx API response. */
export interface ApiError {
  error: ApiErrorCode;
  message?: string;
  /** For "locked_out" and "too_many_attempts": when the client may try again. */
  retryAt?: string;
}

export type ApiErrorCode =
  | "bad_request"
  | "invalid_code"
  | "unauthorized"
  | "device_revoked"
  | "session_expired"
  | "wrong_pin"
  | "locked_out"
  | "too_many_attempts"
  | "staff_inactive"
  | "not_found"
  | "server_error";

export const API_PREFIX = "/api/v1";

/** Actor id recorded for changes made from the supervisor dashboard rather than a staff device. */
export const DASHBOARD_ACTOR_ID = "00000000-0000-4000-8000-000000000000";
