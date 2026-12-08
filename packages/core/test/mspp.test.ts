import { describe, expect, it } from "vitest";
import { ageGroup, monthReport, monthReportCsv } from "../src/mspp";

const D = (day: number, h = 10, month = 11) => new Date(2026, month, day, h);
const base = { from: new Date(2026, 11, 1), to: new Date(2027, 0, 1) };

describe("MSPP monthly report", () => {
  it("groups ages from the birth year", () => {
    expect(ageGroup(2026, D(5))).toBe("lt1");
    expect(ageGroup(2022, D(5))).toBe("1to4");
    expect(ageGroup(1950, D(5))).toBe("50plus");
    expect(ageGroup(null, D(5))).toBe("unknown");
  });

  it("counts consultations, diagnoses once per person, cases, stays, deaths, lab positivity and referrals in the month only", () => {
    const r = monthReport({
      ...base,
      patients: [
        { id: "a", sex: "F", birthYear: 2026, createdAt: D(2) },
        { id: "b", sex: "M", birthYear: 1980, createdAt: D(3, 10, 10) },
      ],
      visits: [
        { patientId: "a", arrivedAt: D(2), status: "done" },
        { patientId: "b", arrivedAt: D(4), status: "done" },
        { patientId: "b", arrivedAt: D(28, 10, 10), status: "done" }, // November
        { patientId: "b", arrivedAt: null, status: "booked" },
      ],
      diagnoses: [
        { id: "d1", patientId: "a", code: "B54", label: "Malarya", removed: false, supersedesId: null, createdAt: D(2) },
        { id: "d2", patientId: "a", code: "B54", label: "Malarya", removed: false, supersedesId: null, createdAt: D(3) },
        { id: "d3", patientId: "b", code: "B54", label: "Malarya", removed: false, supersedesId: null, createdAt: D(4) },
        { id: "d4", patientId: "b", code: "J18.9", label: "Nemoni", removed: false, supersedesId: null, createdAt: D(4) },
        { id: "d5", patientId: "b", code: "J18.9", label: "Nemoni", removed: true, supersedesId: "d4", createdAt: D(5) },
      ],
      surveillance: [
        { caseId: "c1", patientId: "a", kind: "opened", trigger: "B54", label: "Malarya", outcome: null, createdAt: D(2) },
        { caseId: "c2", patientId: "b", kind: "opened", trigger: "syn:fever_rash", label: "Lafyèv", outcome: null, createdAt: D(4) },
        { caseId: "c2", patientId: "b", kind: "closed", trigger: null, label: null, outcome: "ruled_out", createdAt: D(6) },
      ],
      admissions: [
        { patientId: "b", status: "referred", admittedAt: D(29, 10, 10), dischargedAt: D(3), referTo: "HUEH" }, // from Nov 29
        { patientId: "a", status: "died", admittedAt: D(10), dischargedAt: D(11), referTo: null },
      ],
      deaths: [{ patientId: "a", diedAt: D(11), place: "ward", manner: "natural", causeImmediate: "Chòk", causeUnderlying: "Malarya grav", causeUnderlyingCode: "B50.9", admissionId: "x" }],
      labOrders: [
        { id: "o1", testCode: "LAB-MAL", label: "Malarya", cancelledAt: null },
        { id: "o2", testCode: "LAB-MAL", label: "Malarya", cancelledAt: null },
        { id: "o3", testCode: "LAB-HB", label: "Hb", cancelledAt: null },
      ],
      labResults: [
        { orderId: "o1", id: "r1", supersedesId: null, value: "pos", flag: "abnormal", createdAt: D(2) },
        { orderId: "o2", id: "r2", supersedesId: null, value: "pos", flag: "abnormal", createdAt: D(4) },
        { orderId: "o2", id: "r3", supersedesId: "r2", value: "neg", flag: "normal", createdAt: D(4, 11) },
        { orderId: "o3", id: "r4", supersedesId: null, value: "11", flag: "low", createdAt: D(4) },
      ],
    });
    expect(r.month).toBe("2026-12");
    expect(r.consultations).toMatchObject({ total: 2, newPatients: 1 });
    expect(r.consultations.grid.lt1.F).toBe(1);
    expect(r.consultations.grid["15to49"].M).toBe(1);
    expect(r.topDiagnoses).toEqual([{ code: "B54", label: expect.any(String), count: 2, notifiable: true }]);
    expect(r.notifiable.map((n) => [n.trigger, n.cases, n.ruledOut])).toEqual([["B54", 1, 0], ["syn:fever_rash", 0, 1]]);
    expect(r.hospital).toMatchObject({ admissions: 1, referred: 1, died: 1, bedDays: 3 });
    expect(r.deaths).toMatchObject({ total: 1, within48h: 1, byManner: { natural: 1 } });
    expect(r.deaths.topCauses[0]!.cause).toBe("B50.9 Malarya grav");
    expect(r.lab.find((l) => l.test === "LAB-MAL")).toMatchObject({ done: 2, positive: 1 });
    expect(r.lab.find((l) => l.test === "LAB-HB")?.positive).toBeNull();
    expect(r.referrals.byDestination).toEqual([{ to: "HUEH", count: 1 }]);
    expect(monthReportCsv(r)[0]).toEqual(["section", "item", "group", "value"]);
  });
});
