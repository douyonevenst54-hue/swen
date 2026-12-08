import { describe, expect, it } from "vitest";
import { labFlag, labState, labTest, latestResults, parseLabNumber, turnaroundMinutes } from "../src/lab";

describe("lab", () => {
  it("flags numbers by sex, with critical thresholds first", () => {
    expect(labFlag("LAB-HB", "12.5", "F")).toBe("normal");
    expect(labFlag("LAB-HB", "12,5", "M")).toBe("low");
    expect(labFlag("LAB-HB", "6.2", "F")).toBe("critical_low");
    expect(labFlag("LAB-GLY", "450")).toBe("critical_high");
    expect(labFlag("LAB-GLY", "150")).toBe("high");
    expect(labFlag("LAB-HB", "abc")).toBeNull();
    expect(parseLabNumber(" 7,25 ")).toBe(7.25);
  });

  it("flags choices; a positive pregnancy test is not abnormal; free text has no flag", () => {
    expect(labFlag("LAB-MAL", "pos")).toBe("abnormal");
    expect(labFlag("LAB-MAL", "neg")).toBe("normal");
    expect(labFlag("LAB-HCG", "pos")).toBe("normal");
    expect(labFlag("LAB-URINE", "Prot +")).toBeNull();
    expect(labFlag("OTHER", "x")).toBeNull();
    expect(labTest("lab-mal")?.kind).toBe("choice");
  });

  it("keeps the latest result per order, honouring corrections", () => {
    const r1 = { id: "a", orderId: "o", supersedesId: null, createdAt: "2026-12-08T10:00:00Z" };
    const r2 = { id: "b", orderId: "o", supersedesId: "a", createdAt: "2026-12-08T10:05:00Z" };
    expect(latestResults([r2, r1]).get("o")?.id).toBe("b");
    expect(labState({ cancelledAt: null, collectedAt: "x" }, false)).toBe("collected");
    expect(turnaroundMinutes("2026-12-08T10:00:00Z", "2026-12-08T10:45:00Z")).toBe(45);
  });
});
