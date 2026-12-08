/**
 * Prescriptions on the tablet. The doctor prescribes in the consultation; the
 * pharmacy sees what is left to give and dispenses it from stock, earliest
 * expiry first. Dispensing moves stock and puts priced items on the bill.
 */
import {
  computeStock,
  dispensedByPrescription,
  localDate,
  planFefo,
  prescriptionState,
  remainingToDispense,
  type Frequency,
  type Item,
  type Prescription,
  type Route,
} from "@swen/core";
import { chargeDispensed } from "./billing";
import { localDb, type PrescriptionRow, type SwenDb } from "./db";
import { addMovements, editTime, nowIso } from "./repo";
import type { Session } from "./session";

export interface PrescriptionInput {
  itemId: string | null;
  drug: string;
  dose: string;
  route: Route;
  frequency: Frequency;
  durationDays: number | null;
  quantity: number;
  instructions?: string | null;
  allergyOverride?: string | null;
}

export async function addPrescriptions(session: Session, patientId: string, visitId: string | null, lines: PrescriptionInput[], db: SwenDb = localDb()): Promise<Prescription[]> {
  const at = await nowIso(db);
  const out: Prescription[] = lines.map((l) => ({
    id: crypto.randomUUID(),
    patientId,
    visitId,
    itemId: l.itemId,
    drug: l.drug.trim(),
    dose: l.dose.trim(),
    route: l.route,
    frequency: l.frequency,
    durationDays: l.durationDays,
    quantity: l.itemId ? Math.max(0, Math.trunc(l.quantity)) : 0,
    instructions: l.instructions?.trim() || null,
    allergyOverride: l.allergyOverride?.trim() || null,
    cancelledAt: null,
    cancelReason: null,
    createdAt: at,
    createdBy: session.staff.id,
    updatedAt: at,
    updatedBy: session.staff.id,
  }));
  if (out.length) await db.prescriptions.bulkPut(out.map((p) => ({ ...p, dirty: 1 as const })));
  return out;
}

export async function cancelPrescription(session: Session, id: string, reason: string, db: SwenDb = localDb()): Promise<Prescription | null> {
  const row = await db.prescriptions.get(id);
  if (!row || row.cancelledAt || !reason.trim()) return null;
  const at = await editTime(row.updatedAt, db);
  const { dirty: _d, ...p } = row;
  void _d;
  const next: Prescription = { ...p, cancelledAt: at, cancelReason: reason.trim(), updatedAt: at, updatedBy: session.staff.id };
  await db.prescriptions.put({ ...next, dirty: 1 });
  return next;
}

export interface PrescriptionView extends PrescriptionRow {
  given: number;
  remaining: number;
  state: ReturnType<typeof prescriptionState>;
}

async function withGiven(rows: PrescriptionRow[], db: SwenDb): Promise<PrescriptionView[]> {
  const patientIds = [...new Set(rows.map((r) => r.patientId))];
  const movements = (await Promise.all(patientIds.map((id) => db.movements.where("patientId").equals(id).toArray()))).flat();
  const given = dispensedByPrescription(movements);
  return rows.map((r) => {
    const g = given.get(r.id) ?? 0;
    return { ...r, given: g, remaining: remainingToDispense(r, g), state: prescriptionState(r, g) };
  });
}

export async function prescriptionsFor(patientId: string, db: SwenDb = localDb()): Promise<PrescriptionView[]> {
  const rows = await db.prescriptions.where("patientId").equals(patientId).toArray();
  return (await withGiven(rows, db)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Everything the pharmacy still has to give, grouped by patient, oldest first. */
export async function pharmacyQueue(db: SwenDb = localDb()): Promise<{ patientId: string; lines: PrescriptionView[]; since: string }[]> {
  const rows = (await db.prescriptions.toArray()).filter((r) => !r.cancelledAt && r.itemId);
  const views = (await withGiven(rows, db)).filter((v) => v.remaining > 0);
  const by = new Map<string, PrescriptionView[]>();
  for (const v of views) by.set(v.patientId, [...(by.get(v.patientId) ?? []), v]);
  return [...by.entries()]
    .map(([patientId, lines]) => ({ patientId, lines: lines.sort((a, b) => a.createdAt.localeCompare(b.createdAt)), since: lines.reduce((m, l) => (l.createdAt < m ? l.createdAt : m), lines[0]!.createdAt) }))
    .sort((a, b) => a.since.localeCompare(b.since));
}

/** Units usable now for an item (expired stock does not count). */
export async function usableStock(itemId: string, db: SwenDb = localDb()): Promise<number> {
  const movements = await db.movements.where("itemId").equals(itemId).toArray();
  return computeStock(movements, localDate(new Date())).get(itemId)?.usable ?? 0;
}

/**
 * Give `quantity` units for a prescription: stock leaves earliest-expiry lots
 * first, each movement points at the prescription, and priced items go on the bill.
 * Returns how much could not be given (not enough usable stock).
 */
export async function dispensePrescription(session: Session, rx: PrescriptionView, quantity: number, item: Item, db: SwenDb = localDb()): Promise<{ given: number; shortfall: number }> {
  const want = Math.min(Math.max(0, Math.trunc(quantity)), rx.remaining);
  if (!rx.itemId || want <= 0) return { given: 0, shortfall: 0 };
  const movements = await db.movements.where("itemId").equals(rx.itemId).toArray();
  const today = localDate(new Date());
  const plan = planFefo(computeStock(movements, today).get(rx.itemId), want, today);
  const given = want - plan.shortfall;
  if (given > 0) {
    await addMovements(
      session,
      plan.take.map((t) => ({ itemId: rx.itemId!, type: "dispense" as const, quantity: t.quantity, lot: t.lot, expiryDate: t.expiryDate, patientId: rx.patientId, prescriptionId: rx.id })),
      db,
    );
    await chargeDispensed(session, rx.patientId, [{ item, quantity: given }], db);
  }
  return { given, shortfall: plan.shortfall };
}
