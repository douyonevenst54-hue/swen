import { describe, expect, it } from "vitest";
import { activeDiagnoses, allergyConflicts, effectiveNotes, problemList } from "../src/clinical";
import { icdEntry, searchIcd, ICD10_SHORTLIST } from "../src/icd10";
import type { Allergy, ClinicalNote, Diagnosis } from "../src/schemas";

const by = crypto.randomUUID();
const patientId = crypto.randomUUID();
const dx = (over: Partial<Diagnosis>): Diagnosis => ({ id: crypto.randomUUID(), patientId, label: "x", primary: false, certainty: "confirmed", chronic: false, removed: false, createdAt: "2026-12-08T10:00:00Z", createdBy: by, ...over });
const allergy = (substance: string, over: Partial<Allergy> = {}): Allergy => ({ id: crypto.randomUUID(), patientId, substance, severity: "severe", removed: false, createdAt: "2026-12-08T10:00:00Z", createdBy: by, ...over });

describe("ICD-10 short list", () => {
  it("has unique, well-formed codes and all three languages", () => {
    const codes = ICD10_SHORTLIST.map((e) => e.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const e of ICD10_SHORTLIST) {
      expect(e.code).toMatch(/^[A-Z]\d{2}(\.\d)?$/);
      expect(e.ht && e.fr && e.en).toBeTruthy();
    }
  });
  it("finds by code or by name in Kreyòl, French or English", () => {
    expect(searchIcd("B54")[0]?.code).toBe("B54");
    expect(searchIcd("malarya").map((e) => e.code)).toContain("B54");
    expect(searchIcd("tansyon")[0]?.code).toBe("I10");
    expect(searchIcd("paludisme").length).toBeGreaterThan(0);
    expect(searchIcd("typhoide")[0]?.code).toBe("A01.0");
    expect(icdEntry("a00.9")?.notifiable).toBe(true);
  });
});

describe("clinical picture", () => {
  it("keeps current diagnoses, drops removed and replaced ones, and lists chronic problems once", () => {
    const htn = dx({ code: "I10", label: "Tansyon wo", chronic: true });
    const htnAgain = dx({ code: "I10", label: "Tansyon wo", chronic: true, createdAt: "2026-12-09T10:00:00Z" });
    const flu = dx({ code: "J06.9", label: "Grip" });
    const fluRemoved = dx({ code: "J06.9", label: "Grip", removed: true, supersedesId: flu.id, createdAt: "2026-12-08T11:00:00Z" });
    expect(activeDiagnoses([htn, flu, fluRemoved, htnAgain]).map((d) => d.code)).toEqual(["I10", "I10"]);
    expect(problemList([htn, flu, fluRemoved, htnAgain])).toHaveLength(1);
  });
  it("a corrected note is replaced by its correction", () => {
    const n1: ClinicalNote = { id: crypto.randomUUID(), patientId, kind: "consultation", plan: "A", createdAt: "2026-12-08T10:00:00Z", createdBy: by };
    const n2: ClinicalNote = { ...n1, id: crypto.randomUUID(), plan: "B", supersedesId: n1.id, createdAt: "2026-12-08T10:05:00Z" };
    expect(effectiveNotes([n1, n2]).map((n) => n.plan)).toEqual(["B"]);
  });
});

describe("allergy warnings", () => {
  it("warns for the same drug and for drugs of the same family", () => {
    const list = [allergy("Penisilin"), allergy("Aspirine")];
    expect(allergyConflicts(list, "Amoxicillin 500 mg").map((a) => a.substance)).toEqual(["Penisilin"]);
    expect(allergyConflicts(list, "Amoksisilin 500 mg")).toHaveLength(1);
    expect(allergyConflicts(list, "Ibuprofène 400 mg").map((a) => a.substance)).toEqual(["Aspirine"]);
    expect(allergyConflicts(list, "Paracétamol 500 mg")).toEqual([]);
  });
  it("ignores allergies that were removed", () => {
    const a = allergy("Sulfa");
    const removed = allergy("Sulfa", { removed: true, supersedesId: a.id, createdAt: "2026-12-08T11:00:00Z" });
    expect(allergyConflicts([a, removed], "Cotrimoxazole")).toEqual([]);
    expect(allergyConflicts([a], "Cotrimoxazole")).toHaveLength(1);
  });
});
