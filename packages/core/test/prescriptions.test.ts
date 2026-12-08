import { describe, expect, it } from "vitest";
import { dispensedByPrescription, prescriptionState, remainingToDispense, suggestQuantity } from "../src/prescriptions";

describe("prescription quantities", () => {
  it("works out a course when the dose is a number of units", () => {
    expect(suggestQuantity("1", "tid", 5)).toBe(15);
    expect(suggestQuantity("2 konprime", "bid", 3)).toBe(12);
    expect(suggestQuantity("1 tab", "q8h", 7)).toBe(21);
    expect(suggestQuantity("0,5", "bid", 5)).toBe(5);
    expect(suggestQuantity("4", "once", null)).toBe(4);
  });
  it("leaves it to the doctor when it cannot be worked out", () => {
    expect(suggestQuantity("500 mg", "tid", 5)).toBeNull();
    expect(suggestQuantity("5 ml", "tid", 5)).toBeNull();
    expect(suggestQuantity("1", "prn", 5)).toBeNull();
    expect(suggestQuantity("1", "tid", null)).toBeNull();
  });
  it("tracks what is left to give", () => {
    const id = crypto.randomUUID();
    const given = dispensedByPrescription([
      { prescriptionId: id, type: "dispense", quantity: 10 },
      { prescriptionId: id, type: "dispense", quantity: 5 },
      { prescriptionId: null, type: "dispense", quantity: 99 },
    ]).get(id)!;
    const p = { itemId: crypto.randomUUID(), quantity: 21, cancelledAt: null };
    expect(given).toBe(15);
    expect(prescriptionState(p, given)).toBe("partial");
    expect(remainingToDispense(p, given)).toBe(6);
    expect(prescriptionState(p, 21)).toBe("dispensed");
    expect(prescriptionState({ ...p, itemId: null }, 0)).toBe("outside");
    expect(prescriptionState({ ...p, cancelledAt: "2026-12-08T10:00:00Z" }, 0)).toBe("cancelled");
    expect(remainingToDispense({ ...p, cancelledAt: "2026-12-08T10:00:00Z" }, 0)).toBe(0);
  });
});
