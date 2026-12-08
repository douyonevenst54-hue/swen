import { describe, expect, it } from "vitest";
import { fhirBundle, fhirCondition, fhirLabResult, fhirPatient, fhirVitals } from "../src/fhir";

const fac = { id: "f", name: "Lopital Demo" };
describe("FHIR export", () => {
  it("builds a Patient with identifiers, year-only birth date and no empty fields", () => {
    const p = fhirPatient({ id: "p1", givenName: "Rose", familyName: "Toussaint", sex: "F", birthYear: 1990, number: "LD-000001", phone: "+50937000000", commune: "Delmas", nationalId: null }, fac);
    expect(p).toMatchObject({ resourceType: "Patient", gender: "female", birthDate: "1990", name: [{ family: "Toussaint", given: ["Rose"] }], address: [{ city: "Delmas", country: "HT" }] });
    expect((p.identifier as { value: string }[]).map((i) => i.value)).toEqual(["LD-000001", "p1"]);
    expect("deceasedDateTime" in p).toBe(false);
  });

  it("codes vitals with LOINC, diagnoses with ICD-10, lab flags as interpretations", () => {
    const v = fhirVitals({ id: "o1", patientId: "p1", recordedAt: new Date("2026-12-08T10:00:00Z"), hr: 120, tempC: 39.2, spo2: null });
    expect(v.map((x) => (x.code as { coding: { code: string }[] }).coding[0]!.code)).toEqual(["8867-4", "8310-5"]);
    const c = fhirCondition({ id: "d1", patientId: "p1", code: "B54", label: "Malarya", certainty: "confirmed", chronic: false, createdAt: new Date() });
    expect((c.code as { coding: { system: string; code: string }[] }).coding[0]).toMatchObject({ system: "http://hl7.org/fhir/sid/icd-10", code: "B54" });
    const lab = fhirLabResult({ id: "x", patientId: "p1", testCode: "LAB-HB", label: "Hb" }, { id: "r1", value: "6,5", unit: "g/dL", flag: "critical_low", createdAt: new Date() });
    expect(lab).toMatchObject({ valueQuantity: { value: 6.5, unit: "g/dL" }, interpretation: [{ coding: [{ code: "LL" }] }] });
    const mal = fhirLabResult({ id: "y", patientId: "p1", testCode: "LAB-MAL", label: "TDR" }, { id: "r2", value: "pos", flag: "abnormal", createdAt: new Date() });
    expect(mal.valueString).toBe("Positive");
    const b = fhirBundle([c], "transaction");
    expect((b.entry as { request: { method: string; url: string } }[])[0]!.request).toEqual({ method: "PUT", url: "Condition/d1" });
  });
});
