/** Prescriptions: how much to give, and what is still to be given. */
import type { Frequency, Prescription, StockMovement } from "./schemas";

/** Doses per day for each frequency (null: as needed or once). */
export const DOSES_PER_DAY: Record<Frequency, number | null> = { once: null, daily: 1, bid: 2, tid: 3, qid: 4, q6h: 4, q8h: 3, prn: null };

/**
 * Units to give for a course, assuming the dose is a number of units (tablets,
 * capsules…): "2" tablets 3 times a day for 5 days → 30. Null when it cannot be
 * worked out (a dose in mg or ml, as needed, no duration): the doctor types it.
 */
export function suggestQuantity(dose: string, frequency: Frequency, durationDays: number | null | undefined): number | null {
  const m = dose.trim().replace(",", ".").match(/^(\d+(?:\.\d+)?)\s*(tab|tablet|tablets|konprime|comprime|comprimé|comprimés|cp|kapsil|capsule|gélule|gelule|caps|unit|inite|sachet|sache)?s?$/i);
  if (frequency === "once") return m ? Math.ceil(Number(m[1])) : null;
  const perDay = DOSES_PER_DAY[frequency];
  if (!m || perDay == null || !durationDays) return null;
  return Math.ceil(Number(m[1]) * perDay * durationDays);
}

/** Units given so far for each prescription: the dispenses that point at it. */
export function dispensedByPrescription(movements: { prescriptionId?: string | null; type: StockMovement["type"] | string; quantity: number }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of movements) {
    if (m.prescriptionId && m.type === "dispense") out.set(m.prescriptionId, (out.get(m.prescriptionId) ?? 0) + m.quantity);
  }
  return out;
}

export type PrescriptionState = "to_dispense" | "partial" | "dispensed" | "outside" | "cancelled";

export function prescriptionState(p: Pick<Prescription, "itemId" | "quantity"> & { cancelledAt?: string | Date | null }, given: number): PrescriptionState {
  if (p.cancelledAt) return "cancelled";
  if (!p.itemId) return "outside";
  if (given <= 0) return "to_dispense";
  return given >= p.quantity ? "dispensed" : "partial";
}

export function remainingToDispense(p: Pick<Prescription, "itemId" | "quantity" | "cancelledAt">, given: number): number {
  if (p.cancelledAt || !p.itemId) return 0;
  return Math.max(0, p.quantity - given);
}
