/**
 * Billing on the tablet. Everything is saved locally first and synced later,
 * like vitals. Records are append-only: cancelling a line or a payment adds a
 * record with the opposite amount and a reason.
 *
 * Payment never blocks care: nothing here is checked by any clinical screen.
 */
import {
  paymentsForClosing,
  receiptNumber,
  summarizeBill,
  totalsByMethod,
  type CashClosing,
  type Charge,
  type Item,
  type Payment,
  type PaymentMethod,
  type ServicePrice,
  type Role,
} from "@swen/core";
import { getMeta, localDb, setMeta, type ChargeRow, type PaymentRow, type SwenDb } from "./db";
import { nowIso, openVisitFor } from "./repo";
import { shareForCharge } from "./insurance";
import type { Session } from "./session";

/** Roles that see amounts and take payments. Clinicians never see money. */
export const MONEY_ROLES: ReadonlySet<Role> = new Set(["cashier", "reception", "supervisor"]);
export const canHandleMoney = (role: Role) => MONEY_ROLES.has(role);

export async function listPrices(db: SwenDb = localDb()): Promise<ServicePrice[]> {
  const all = await db.prices.toArray();
  return all.filter((p) => p.active).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name, "fr"));
}

/** Consultation lines of the price list: they are the services offered at check-in. */
export async function consultationServices(db: SwenDb = localDb()): Promise<ServicePrice[]> {
  return (await listPrices(db)).filter((p) => p.category === "consultation");
}

export interface ChargeInput {
  patientId: string;
  visitId?: string | null;
  priceId?: string | null;
  itemId?: string | null;
  code: string;
  description: string;
  quantity: number;
  unitPrice: number;
  source: Charge["source"];
}

export async function addCharge(session: Session, input: ChargeInput, db: SwenDb = localDb()): Promise<Charge> {
  const quantity = Math.max(1, Math.trunc(input.quantity));
  // The patient's insurance pays its share of every new line.
  const share = await shareForCharge(input.patientId, quantity * input.unitPrice, db);
  const c: Charge = {
    id: crypto.randomUUID(),
    patientId: input.patientId,
    visitId: input.visitId ?? null,
    priceId: input.priceId ?? null,
    itemId: input.itemId ?? null,
    code: input.code,
    description: input.description,
    quantity,
    unitPrice: input.unitPrice,
    amount: quantity * input.unitPrice,
    source: input.source,
    voidsId: null,
    reason: null,
    coverageId: share.coverageId,
    insurerShare: share.insurerShare,
    createdAt: await nowIso(db),
    createdBy: session.staff.id,
  };
  await db.charges.put({ ...c, dirty: 1 });
  return c;
}

/** Charge the consultation for a service chosen at check-in, if the price list has it. */
export async function chargeCheckIn(session: Session, patientId: string, visitId: string, service: string, db: SwenDb = localDb()): Promise<Charge | null> {
  const name = service.trim().toLowerCase();
  const price = (await consultationServices(db)).find((p) => p.name.trim().toLowerCase() === name);
  if (!price || price.price <= 0) return null;
  // Once per visit, even if check-in is pressed again.
  if (await db.charges.where("visitId").equals(visitId).filter((c) => c.source === "checkin").first()) return null;
  return addCharge(session, { patientId, visitId, priceId: price.id, code: price.code, description: price.name, quantity: 1, unitPrice: price.price, source: "checkin" }, db);
}

/** Charge medicines dispensed to a patient, for items that have a price. */
export async function chargeDispensed(session: Session, patientId: string, lines: { item: Item; quantity: number }[], db: SwenDb = localDb()): Promise<Charge[]> {
  const visit = await openVisitFor(patientId, db);
  const out: Charge[] = [];
  for (const { item, quantity } of lines) {
    if (!item.price || quantity <= 0) continue;
    out.push(
      await addCharge(
        session,
        { patientId, visitId: visit?.id ?? null, itemId: item.id, code: item.code, description: item.nameHt, quantity, unitPrice: item.price, source: "pharmacy" },
        db,
      ),
    );
  }
  return out;
}

export async function cancelCharge(session: Session, chargeId: string, reason: string, db: SwenDb = localDb()): Promise<Charge | null> {
  const original = await db.charges.get(chargeId);
  if (!original || original.voidsId || !reason.trim()) return null;
  if (await db.charges.where("patientId").equals(original.patientId).filter((c) => c.voidsId === chargeId).first()) return null;
  const c: Charge = {
    ...strip(original),
    id: crypto.randomUUID(),
    quantity: -original.quantity,
    amount: -original.amount,
    insurerShare: original.insurerShare != null ? -original.insurerShare : null,
    voidsId: original.id,
    reason: reason.trim(),
    createdAt: await nowIso(db),
    createdBy: session.staff.id,
  };
  await db.charges.put({ ...c, dirty: 1 });
  return c;
}

async function nextReceiptNo(db: SwenDb): Promise<string> {
  const device = await getMeta("device", db);
  const n = ((await getMeta("receiptCounter", db)) ?? 0) + 1;
  await setMeta("receiptCounter", n, db);
  return receiptNumber(device?.deviceId ?? "000000", n);
}

export interface PaymentInput {
  patientId: string;
  amount: number;
  method: PaymentMethod;
  reference?: string | null;
  reason?: string | null;
}

export async function addPayment(session: Session, input: PaymentInput, db: SwenDb = localDb()): Promise<Payment> {
  if (input.amount <= 0) throw new Error("amount");
  const visit = await openVisitFor(input.patientId, db);
  const p: Payment = await db.transaction("rw", [db.meta, db.payments], async () => {
    const payment: Payment = {
      id: crypto.randomUUID(),
      patientId: input.patientId,
      visitId: visit?.id ?? null,
      amount: input.amount,
      method: input.method,
      reference: input.reference?.trim() || null,
      receiptNo: await nextReceiptNo(db),
      voidsId: null,
      reason: input.reason?.trim() || null,
      createdAt: await nowIso(db),
      createdBy: session.staff.id,
    };
    await db.payments.put({ ...payment, dirty: 1 });
    return payment;
  });
  return p;
}

export async function cancelPayment(session: Session, paymentId: string, reason: string, db: SwenDb = localDb()): Promise<Payment | null> {
  const original = await db.payments.get(paymentId);
  if (!original || original.voidsId || !reason.trim()) return null;
  if (await db.payments.where("patientId").equals(original.patientId).filter((p) => p.voidsId === paymentId).first()) return null;
  return db.transaction("rw", [db.meta, db.payments], async () => {
    const p: Payment = {
      ...stripPayment(original),
      id: crypto.randomUUID(),
      amount: -original.amount,
      receiptNo: await nextReceiptNo(db),
      voidsId: original.id,
      reason: reason.trim(),
      createdAt: await nowIso(db),
      createdBy: session.staff.id,
    };
    await db.payments.put({ ...p, dirty: 1 });
    return p;
  });
}

export interface Bill {
  charges: ChargeRow[];
  payments: PaymentRow[];
  summary: ReturnType<typeof summarizeBill>;
}

export async function billFor(patientId: string, db: SwenDb = localDb()): Promise<Bill> {
  const [charges, payments] = await Promise.all([db.charges.where("patientId").equals(patientId).sortBy("createdAt"), db.payments.where("patientId").equals(patientId).sortBy("createdAt")]);
  return { charges, payments, summary: summarizeBill(charges, payments) };
}

/** Every patient who owes something, most owed first. */
export async function openBalances(db: SwenDb = localDb()): Promise<{ patientId: string; balance: number; lastAt: string }[]> {
  const [charges, payments] = await Promise.all([db.charges.toArray(), db.payments.toArray()]);
  const by = new Map<string, { charges: Charge[]; payments: Payment[]; lastAt: string }>();
  const get = (id: string) => by.get(id) ?? (by.set(id, { charges: [], payments: [], lastAt: "" }), by.get(id)!);
  for (const c of charges) {
    const e = get(c.patientId);
    e.charges.push(c);
    if (c.createdAt > e.lastAt) e.lastAt = c.createdAt;
  }
  for (const p of payments) get(p.patientId).payments.push(p);
  return [...by.entries()]
    .map(([patientId, e]) => ({ patientId, balance: summarizeBill(e.charges, e.payments).balance, lastAt: e.lastAt }))
    .filter((x) => x.balance > 0)
    .sort((a, b) => b.balance - a.balance);
}

export async function getPayment(id: string, db: SwenDb = localDb()) {
  return db.payments.get(id);
}

/** What this cashier's next closing covers: payments since their last closing. */
export async function closingPreview(session: Session, db: SwenDb = localDb()) {
  const previous = (await db.closings.where("createdBy").equals(session.staff.id).sortBy("createdAt")).at(-1) ?? null;
  const until = await nowIso(db);
  const payments = paymentsForClosing(await db.payments.where("createdBy").equals(session.staff.id).toArray(), session.staff.id, previous, until);
  return { previous, from: previous?.to ?? payments[0]?.createdAt ?? until, until, payments, expected: totalsByMethod(payments) };
}

export async function closeCash(session: Session, countedCash: number, note: string, db: SwenDb = localDb()): Promise<CashClosing> {
  const preview = await closingPreview(session, db);
  const expected = Object.fromEntries(Object.entries(preview.expected).filter(([, v]) => v !== 0)) as CashClosing["expected"];
  const c: CashClosing = {
    id: crypto.randomUUID(),
    from: preview.from,
    to: preview.until,
    expected,
    countedCash,
    note: note.trim() || null,
    createdAt: preview.until,
    createdBy: session.staff.id,
  };
  await db.closings.put({ ...c, dirty: 1 });
  return c;
}

export async function closingsFor(staffId: string, db: SwenDb = localDb()) {
  return (await db.closings.where("createdBy").equals(staffId).sortBy("createdAt")).reverse();
}

function strip(c: ChargeRow): Charge {
  const { dirty: _d, ...rest } = c;
  void _d;
  return rest;
}

function stripPayment(p: PaymentRow): Payment {
  const { dirty: _d, ...rest } = p;
  void _d;
  return rest;
}
