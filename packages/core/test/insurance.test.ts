import { describe, expect, it } from "vitest";
import { summarizeBill } from "../src/billing";
import { activeCoverage, claimableCharges, coveragePercent, insurerShareFor } from "../src/insurance";

describe("insurance", () => {
  it("picks the coverage in force and its share", () => {
    const cov = [
      { id: "old", active: true, validUntil: "2026-01-31", updatedAt: "2026-01-01T00:00:00Z", coveragePercent: null },
      { id: "now", active: true, validUntil: null, updatedAt: "2026-06-01T00:00:00Z", coveragePercent: 80 },
      { id: "off", active: false, validUntil: null, updatedAt: "2026-12-01T00:00:00Z", coveragePercent: 100 },
    ];
    expect(activeCoverage(cov, new Date("2026-12-10T15:00:00Z"))?.id).toBe("now");
    expect(coveragePercent(cov[1]!, { coveragePercent: 70 })).toBe(80);
    expect(coveragePercent(cov[0]!, { coveragePercent: 70 })).toBe(70);
    expect(insurerShareFor(50_000, 80)).toBe(40_000);
    expect(insurerShareFor(12_345, 70)).toBe(8_600); // rounded to the gourde
    expect(insurerShareFor(-50_000, 80)).toBe(-40_000);
    expect(insurerShareFor(50_000, 0)).toBe(0);
  });

  it("splits the bill and lists what to claim", () => {
    const charges = [
      { id: "c1", patientId: "p", coverageId: "cv", insurerShare: 40_000, voidsId: null, createdAt: "2026-12-02T10:00:00Z", code: "CONS", description: "Konsiltasyon", quantity: 1, amount: 50_000 },
      { id: "c2", patientId: "p", coverageId: "cv", insurerShare: 16_000, voidsId: null, createdAt: "2026-12-02T11:00:00Z", code: "LAB", description: "Lab", quantity: 1, amount: 20_000 },
      { id: "c3", patientId: "p", coverageId: "cv", insurerShare: -16_000, voidsId: "c2", createdAt: "2026-12-02T12:00:00Z", code: "LAB", description: "Lab", quantity: -1, amount: -20_000 },
      { id: "c4", patientId: "p", coverageId: null, insurerShare: null, voidsId: null, createdAt: "2026-12-03T10:00:00Z", code: "X", description: "Kach", quantity: 1, amount: 10_000 },
      { id: "c5", patientId: "p", coverageId: "cv", insurerShare: 8_000, voidsId: null, createdAt: "2027-01-02T10:00:00Z", code: "CONS", description: "Konsiltasyon", quantity: 1, amount: 10_000 },
    ];
    const s = summarizeBill(charges.slice(0, 4), [{ amount: 15_000, method: "cash" }]);
    expect(s).toMatchObject({ charged: 60_000, insurer: 40_000, patientShare: 20_000, paid: 15_000, balance: 5_000 });
    const lines = claimableCharges(charges, new Set(["cv"]), new Date("2026-12-01T05:00:00Z"), new Date("2027-01-01T05:00:00Z"));
    expect(lines.map((l) => [l.chargeId, l.insurerShare])).toEqual([["c1", 40_000]]);
    expect(claimableCharges(charges, new Set(["cv"]), new Date("2026-12-01T05:00:00Z"), new Date("2027-01-01T05:00:00Z"), new Set(["c1"]))).toEqual([]);
  });
});
