import { describe, expect, it } from "vitest";
import { chartForDay, dayOfStay, doseTimes, lateDoses } from "../src/inpatient";
import type { MedAdministration, Prescription } from "../src/schemas";

const local = (h: number, m = 0, day = 8) => new Date(2026, 11, day, h, m);
const rx = (over: Partial<Prescription>): Prescription => ({
  id: crypto.randomUUID(), patientId: "p", visitId: null, itemId: "i", drug: "Seftriyakson 1 g", dose: "1 g", route: "iv", frequency: "tid",
  durationDays: 2, quantity: 6, instructions: null, allergyOverride: null, cancelledAt: null, cancelReason: null,
  createdAt: local(9).toISOString(), createdBy: "d", updatedAt: local(9).toISOString(), updatedBy: "d", ...over,
});

describe("medication chart", () => {
  it("plans doses from the prescription time to the end of the course", () => {
    const p = rx({});
    expect(doseTimes(p, local(0)).map((d) => d.getHours())).toEqual([14, 22]); // 06:00 already past at 09:00
    expect(doseTimes(p, local(0, 0, 9)).map((d) => d.getHours())).toEqual([6, 14, 22]);
    expect(doseTimes(p, local(0, 0, 10)).map((d) => d.getHours())).toEqual([6]); // the course ends at 09:00 on day 3
    expect(doseTimes(rx({ cancelledAt: local(12, 0, 9).toISOString() }), local(0, 0, 9)).map((d) => d.getHours())).toEqual([6]);
    expect(doseTimes(rx({ frequency: "daily", createdAt: local(7, 30).toISOString() }), local(0)).map((d) => d.getHours())).toEqual([8]);
  });

  it("marks doses given, due, late or upcoming", () => {
    const p = rx({});
    const given: MedAdministration = { id: "g", prescriptionId: p.id, patientId: "p", scheduledFor: local(14).toISOString(), status: "given", createdAt: local(14, 10).toISOString(), createdBy: "n" };
    const rows = chartForDay([p], [given], local(0, 0, 9), local(15, 30, 9));
    expect(rows[0]!.slots.map((s) => s.state)).toEqual(["late", "late", "upcoming"]);
    const today = chartForDay([p], [given], local(0), local(22, 30));
    expect(today[0]!.slots.map((s) => s.state)).toEqual(["given", "due"]);
    expect(lateDoses(chartForDay([p], [], local(0), local(22, 30)))).toBe(1);
    expect(chartForDay([rx({ frequency: "prn" })], [], local(0), local(10))[0]!.prn).toBe(true);
    expect(dayOfStay({ admittedAt: local(23) .toISOString() }, local(1, 0, 10))).toBe(3);
  });
});
