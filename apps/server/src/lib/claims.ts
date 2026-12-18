import { claimableCharges } from "@swen/core";
import type { Db } from "./db";
import { monthBounds } from "./mspp";
import { toCharge } from "./sync";

/** Charges an insurer can still be billed for in a month (not cancelled, not on another claim). */
export async function unclaimedLines(db: Pick<Db, "coverage" | "charge" | "claimLine">, facilityId: string, insurerId: string, month: string) {
  const b = monthBounds(month);
  if (!b) return null;
  const coverages = await db.coverage.findMany({ where: { facilityId, insurerId }, select: { id: true, memberNumber: true } });
  if (!coverages.length) return { lines: [], members: new Map<string, string>() };
  const ids = coverages.map((c) => c.id);
  const charges = await db.charge.findMany({ where: { facilityId, coverageId: { in: ids } } });
  // Cancellations may be made after the month: look at every charge of these coverages.
  const claimed = new Set((await db.claimLine.findMany({ where: { chargeId: { in: charges.map((c) => c.id) } }, select: { chargeId: true } })).map((l) => l.chargeId));
  const lines = claimableCharges(charges.map(toCharge), new Set(ids), b.from, b.to, claimed);
  return { lines, members: new Map(coverages.map((c) => [c.id, c.memberNumber])) };
}
