/**
 * Insurance: which coverage applies to a charge, the insurer's share of it,
 * and which charges go on an insurer's monthly claim. Insurer-specific claim
 * forms come later; this is what every insurer needs.
 */
import { localDay } from "./visits";
import type { Charge, Coverage, Insurer } from "./schemas";

/** The coverage in force on a day: active, not expired, the most recently updated one. */
export function activeCoverage<C extends Pick<Coverage, "active" | "validUntil" | "updatedAt">>(coverages: C[], at: Date = new Date()): C | null {
  const day = localDay(at);
  return [...coverages].filter((c) => c.active && (!c.validUntil || c.validUntil >= day)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
}

export function coveragePercent(c: Pick<Coverage, "coveragePercent">, insurer: Pick<Insurer, "coveragePercent"> | null | undefined): number {
  return c.coveragePercent ?? insurer?.coveragePercent ?? 0;
}

/** The insurer's part of an amount, rounded to the gourde (centimes are kept as integers). */
export function insurerShareFor(amount: number, percent: number): number {
  if (percent <= 0) return 0;
  if (percent >= 100) return amount;
  return Math.round((amount * percent) / 100 / 100) * 100;
}

export interface ClaimLineInput {
  chargeId: string;
  patientId: string;
  coverageId: string;
  date: string;
  code: string;
  description: string;
  quantity: number;
  amount: number;
  insurerShare: number;
}

/**
 * The lines an insurer is billed for in a period: charges made under one of
 * its coverages, inside the period, not cancelled, not already claimed.
 */
export function claimableCharges(
  charges: Pick<Charge, "id" | "patientId" | "coverageId" | "insurerShare" | "voidsId" | "createdAt" | "code" | "description" | "quantity" | "amount">[],
  coverageIds: ReadonlySet<string>,
  from: Date,
  to: Date,
  alreadyClaimed: ReadonlySet<string> = new Set(),
): ClaimLineInput[] {
  const voided = new Set(charges.map((c) => c.voidsId).filter((x): x is string => !!x));
  return charges
    .filter((c) => !c.voidsId && !voided.has(c.id) && !alreadyClaimed.has(c.id) && c.coverageId && coverageIds.has(c.coverageId) && (c.insurerShare ?? 0) > 0)
    .filter((c) => {
      const t = Date.parse(c.createdAt);
      return t >= from.getTime() && t < to.getTime();
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((c) => ({
      chargeId: c.id, patientId: c.patientId, coverageId: c.coverageId!, date: c.createdAt, code: c.code, description: c.description,
      quantity: c.quantity, amount: c.amount, insurerShare: c.insurerShare ?? 0,
    }));
}
