/**
 * FHIR R4 export: Swen records as FHIR resources in a Bundle, for the national
 * client registry (OpenCR, Patient resources) or for moving a record to
 * another system. Plain objects in, plain JSON out.
 */
import { icdEntry } from "./icd10";
import { labTest } from "./lab";

export const SWEN_SYSTEM = "https://swen.ht/fhir";
const ICD10 = "http://hl7.org/fhir/sid/icd-10";
const LOINC = "http://loinc.org";
const UCUM = "http://unitsofmeasure.org";

type R = Record<string, unknown>;
const clean = <T extends R>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0))) as T;
const ref = (type: string, id: string) => ({ reference: `${type}/${id}` });

export interface FhirPatientIn {
  id: string; givenName: string; familyName: string; otherNames?: string | null; sex: string; birthYear?: number | null; birthDate?: string | null;
  phone?: string | null; motherName?: string | null; commune?: string | null; address?: string | null; nationalId?: string | null; number?: string | null; mrn?: string | null;
  emergencyName?: string | null; emergencyRelation?: string | null; emergencyPhone?: string | null; deceasedAt?: Date | null;
}

export function fhirPatient(p: FhirPatientIn, facility: { id: string; name: string }): R {
  return clean({
    resourceType: "Patient",
    id: p.id,
    identifier: [
      p.number ? { system: `${SWEN_SYSTEM}/facility/${facility.id}/patient-number`, value: p.number, assigner: { display: facility.name } } : null,
      p.mrn ? { system: `${SWEN_SYSTEM}/facility/${facility.id}/mrn`, value: p.mrn } : null,
      p.nationalId ? { system: "https://www.oni.gouv.ht/cin", value: p.nationalId, type: { text: "CIN/NIF" } } : null,
      { system: `${SWEN_SYSTEM}/patient-id`, value: p.id },
    ].filter(Boolean),
    name: [clean({ use: "official", family: p.familyName, given: [p.givenName, ...(p.otherNames ? [p.otherNames] : [])] })],
    gender: p.sex === "F" ? "female" : p.sex === "M" ? "male" : "unknown",
    // Year only when the exact date is not known (FHIR allows YYYY).
    birthDate: p.birthDate || (p.birthYear ? String(p.birthYear) : null),
    telecom: p.phone ? [{ system: "phone", value: p.phone }] : null,
    address: p.commune || p.address ? [clean({ text: p.address, city: p.commune, country: "HT" })] : null,
    deceasedDateTime: p.deceasedAt ? p.deceasedAt.toISOString() : null,
    contact: p.emergencyName
      ? [clean({ name: { text: p.emergencyName }, relationship: p.emergencyRelation ? [{ text: p.emergencyRelation }] : null, telecom: p.emergencyPhone ? [{ system: "phone", value: p.emergencyPhone }] : null })]
      : null,
    extension: p.motherName ? [{ url: "http://hl7.org/fhir/StructureDefinition/patient-mothersMaidenName", valueString: p.motherName }] : null,
    managingOrganization: { display: facility.name },
  });
}

export function fhirEncounter(v: { id: string; patientId: string; kind: string; service: string; status: string; arrivedAt: Date | null; endedAt: Date | null; chiefComplaint?: string | null }): R {
  const status = v.status === "booked" ? "planned" : v.status === "done" ? "finished" : v.status === "left" ? "cancelled" : "in-progress";
  return clean({
    resourceType: "Encounter",
    id: v.id,
    status,
    class: { system: "http://terminology.hl7.org/CodeSystem/v3-ActCode", code: v.kind === "inpatient" ? "IMP" : v.kind === "emergency" ? "EMER" : "AMB" },
    serviceType: { text: v.service },
    subject: ref("Patient", v.patientId),
    period: clean({ start: v.arrivedAt?.toISOString(), end: v.endedAt?.toISOString() }),
    reasonCode: v.chiefComplaint ? [{ text: v.chiefComplaint }] : null,
  });
}

export function fhirCondition(d: { id: string; patientId: string; visitId?: string | null; code: string | null; label: string; certainty: string; chronic: boolean; createdAt: Date }): R {
  const icd = d.code ? icdEntry(d.code) : undefined;
  return clean({
    resourceType: "Condition",
    id: d.id,
    clinicalStatus: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/condition-clinical", code: "active" }] },
    verificationStatus: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/condition-ver-status", code: d.certainty === "confirmed" ? "confirmed" : "provisional" }] },
    category: [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/condition-category", code: d.chronic ? "problem-list-item" : "encounter-diagnosis" }] }],
    code: clean({ coding: d.code ? [clean({ system: ICD10, code: d.code, display: icd?.fr })] : null, text: d.label }),
    subject: ref("Patient", d.patientId),
    encounter: d.visitId ? ref("Encounter", d.visitId) : null,
    recordedDate: d.createdAt.toISOString(),
  });
}

export function fhirAllergy(a: { id: string; patientId: string; substance: string; reaction?: string | null; severity: string; createdAt: Date }): R {
  return clean({
    resourceType: "AllergyIntolerance",
    id: a.id,
    clinicalStatus: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical", code: "active" }] },
    code: { text: a.substance },
    patient: ref("Patient", a.patientId),
    criticality: a.severity === "severe" ? "high" : "low",
    reaction: a.reaction ? [{ manifestation: [{ text: a.reaction }] }] : null,
    recordedDate: a.createdAt.toISOString(),
  });
}

const VITALS: { key: "rr" | "hr" | "sbp" | "dbp" | "tempC" | "spo2"; loinc: string; display: string; unit: string; ucum: string }[] = [
  { key: "rr", loinc: "9279-1", display: "Respiratory rate", unit: "/min", ucum: "/min" },
  { key: "hr", loinc: "8867-4", display: "Heart rate", unit: "/min", ucum: "/min" },
  { key: "sbp", loinc: "8480-6", display: "Systolic blood pressure", unit: "mmHg", ucum: "mm[Hg]" },
  { key: "dbp", loinc: "8462-4", display: "Diastolic blood pressure", unit: "mmHg", ucum: "mm[Hg]" },
  { key: "tempC", loinc: "8310-5", display: "Body temperature", unit: "°C", ucum: "Cel" },
  { key: "spo2", loinc: "59408-5", display: "Oxygen saturation by pulse oximetry", unit: "%", ucum: "%" },
];

/** One vital-signs Observation per measured value (the FHIR vital-signs profile). */
export function fhirVitals(o: { id: string; patientId: string; visitId?: string | null; recordedAt: Date } & Partial<Record<(typeof VITALS)[number]["key"], number | null>>): R[] {
  return VITALS.filter((v) => o[v.key] != null).map((v) =>
    clean({
      resourceType: "Observation",
      id: `${o.id}-${v.key}`,
      status: "final",
      category: [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "vital-signs" }] }],
      code: { coding: [{ system: LOINC, code: v.loinc, display: v.display }], text: v.display },
      subject: ref("Patient", o.patientId),
      encounter: o.visitId ? ref("Encounter", o.visitId) : null,
      effectiveDateTime: o.recordedAt.toISOString(),
      valueQuantity: { value: o[v.key], unit: v.unit, system: UCUM, code: v.ucum },
    }),
  );
}

export function fhirLabResult(o: { id: string; patientId: string; visitId?: string | null; testCode: string; label: string }, r: { id: string; value: string; unit?: string | null; flag?: string | null; createdAt: Date }): R {
  const t = labTest(o.testCode);
  const n = Number(r.value.replace(",", "."));
  const numeric = t?.kind === "numeric" && Number.isFinite(n);
  const choice = t?.kind === "choice" ? t.choices.find((c) => c.value === r.value) : undefined;
  const interp = r.flag === "critical_low" ? "LL" : r.flag === "critical_high" ? "HH" : r.flag === "low" ? "L" : r.flag === "high" ? "H" : r.flag === "abnormal" ? "A" : r.flag === "normal" ? "N" : null;
  return clean({
    resourceType: "Observation",
    id: r.id,
    status: "final",
    category: [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "laboratory" }] }],
    code: { coding: [{ system: `${SWEN_SYSTEM}/lab-test`, code: o.testCode, display: t?.en ?? o.label }], text: o.label },
    subject: ref("Patient", o.patientId),
    encounter: o.visitId ? ref("Encounter", o.visitId) : null,
    effectiveDateTime: r.createdAt.toISOString(),
    valueQuantity: numeric ? { value: n, unit: r.unit ?? undefined } : null,
    valueString: numeric ? null : (choice?.en ?? r.value),
    interpretation: interp ? [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation", code: interp }] }] : null,
  });
}

export function fhirMedicationRequest(p: { id: string; patientId: string; visitId?: string | null; drug: string; dose: string; route: string; frequency: string; durationDays?: number | null; quantity: number; instructions?: string | null; cancelledAt?: Date | null; createdAt: Date }): R {
  return clean({
    resourceType: "MedicationRequest",
    id: p.id,
    status: p.cancelledAt ? "stopped" : "active",
    intent: "order",
    medicationCodeableConcept: { text: p.drug },
    subject: ref("Patient", p.patientId),
    encounter: p.visitId ? ref("Encounter", p.visitId) : null,
    authoredOn: p.createdAt.toISOString(),
    dosageInstruction: [clean({ text: [p.dose, p.route, p.frequency, p.durationDays ? `${p.durationDays} d` : null, p.instructions].filter(Boolean).join(" · "), route: { text: p.route } })],
    dispenseRequest: p.quantity ? { quantity: { value: p.quantity } } : null,
  });
}

/** A Bundle: "collection" to hand over a record, "transaction" (PUT by id) to load into a FHIR server or OpenCR. */
export function fhirBundle(resources: R[], type: "collection" | "transaction" = "collection", at: Date = new Date()): R {
  return {
    resourceType: "Bundle",
    type,
    timestamp: at.toISOString(),
    total: type === "collection" ? resources.length : undefined,
    entry: resources.map((r) =>
      clean({
        fullUrl: `urn:uuid:${r.id}`,
        resource: r,
        request: type === "transaction" ? { method: "PUT", url: `${r.resourceType}/${r.id}` } : null,
      }),
    ),
  };
}
