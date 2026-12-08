/**
 * Lab on the tablet: ordering tests (charged from the price list), the lab's
 * worklist, sample taken, results with their flag, and corrections.
 */
import { LAB_TESTS, labFlag, labState, labTest, latestResults, type LabOrder, type LabResult, type LabState, type Locale, type Role, type ServicePrice, type Sex } from "@swen/core";
import { addCharge, cancelCharge, listPrices } from "./billing";
import { localDb, type LabOrderRow, type LabResultRow, type SwenDb } from "./db";
import { editTime, nowIso } from "./repo";
import type { Session } from "./session";

export const ORDER_ROLES: ReadonlySet<Role> = new Set(["doctor", "supervisor", "nurse"]);
export const LAB_WORK_ROLES: ReadonlySet<Role> = new Set(["doctor", "supervisor", "nurse", "lab"]);

export interface Orderable {
  code: string;
  label: string;
  price: ServicePrice | null;
}

/** The catalog, plus any other "lab" line of the facility's price list (free-text result). */
export async function orderableTests(locale: Locale, db: SwenDb = localDb()): Promise<Orderable[]> {
  const prices = (await listPrices(db)).filter((p) => p.active !== false);
  const byCode = new Map(prices.map((p) => [p.code.toUpperCase(), p]));
  const catalog = LAB_TESTS.map((t) => ({ code: t.code, label: t[locale === "en" ? "en" : locale === "fr" ? "fr" : "ht"], price: byCode.get(t.code) ?? null }));
  const known = new Set(LAB_TESTS.map((t) => t.code));
  const extra = prices.filter((p) => p.category === "lab" && !known.has(p.code.toUpperCase())).map((p) => ({ code: p.code.toUpperCase(), label: p.name, price: p }));
  return [...catalog, ...extra];
}

export interface OrderInput {
  code: string;
  label: string;
  urgent?: boolean;
  note?: string | null;
}

/** Orders tests; each priced test goes on the bill at once (the patient pays before or after, care is not blocked). */
export async function orderTests(session: Session, patientId: string, visitId: string | null, tests: OrderInput[], db: SwenDb = localDb()): Promise<LabOrder[]> {
  if (!tests.length) return [];
  const prices = new Map((await listPrices(db)).map((p) => [p.code.toUpperCase(), p]));
  const at = await nowIso(db);
  const out: LabOrder[] = [];
  for (const t of tests) {
    const price = prices.get(t.code.toUpperCase());
    const charge =
      price && price.price > 0
        ? await addCharge(session, { patientId, visitId, priceId: price.id, code: price.code, description: price.name, quantity: 1, unitPrice: price.price, source: "lab" }, db)
        : null;
    out.push({
      id: crypto.randomUUID(), patientId, visitId, testCode: t.code.toUpperCase(), label: t.label, urgent: !!t.urgent, note: t.note?.trim() || null, chargeId: charge?.id ?? null,
      collectedAt: null, collectedBy: null, cancelledAt: null, cancelReason: null, createdAt: at, createdBy: session.staff.id, updatedAt: at, updatedBy: session.staff.id,
    });
  }
  await db.labOrders.bulkPut(out.map((o) => ({ ...o, dirty: 1 as const })));
  return out;
}

async function update(session: Session, id: string, change: (o: LabOrder, at: string) => Partial<LabOrder> | null, db: SwenDb): Promise<LabOrder | null> {
  const row = await db.labOrders.get(id);
  if (!row) return null;
  const { dirty: _d, ...o } = row;
  void _d;
  const at = await editTime(o.updatedAt, db);
  const c = change(o, at);
  if (!c) return null;
  const next: LabOrder = { ...o, ...c, updatedAt: at, updatedBy: session.staff.id };
  await db.labOrders.put({ ...next, dirty: 1 });
  return next;
}

export function markCollected(session: Session, id: string, db: SwenDb = localDb()) {
  return update(session, id, (o, at) => (o.collectedAt || o.cancelledAt ? null : { collectedAt: at, collectedBy: session.staff.id }), db);
}

/** Cancels a test that has no result yet; its bill line is cancelled with the same reason. */
export async function cancelOrder(session: Session, id: string, reason: string, db: SwenDb = localDb()): Promise<LabOrder | null> {
  if (!reason.trim() || (await db.labResults.where("orderId").equals(id).count()) > 0) return null;
  const o = await update(session, id, (x, at) => (x.cancelledAt ? null : { cancelledAt: at, cancelReason: reason.trim() }), db);
  if (o?.chargeId) await cancelCharge(session, o.chargeId, reason, db);
  return o;
}

/** Records (or, with `replaces`, corrects) a result. The flag is worked out from the catalog. */
export async function addResult(
  session: Session,
  order: Pick<LabOrder, "id" | "patientId" | "testCode">,
  input: { value: string; note?: string | null; replaces?: string | null },
  sex: Sex | null | undefined,
  db: SwenDb = localDb(),
): Promise<LabResult | null> {
  const value = input.value.trim();
  if (!value) return null;
  if (input.replaces && (await db.labResults.where("orderId").equals(order.id).filter((r) => r.supersedesId === input.replaces).count()) > 0) return null;
  const t = labTest(order.testCode);
  const r: LabResult = {
    id: crypto.randomUUID(), orderId: order.id, patientId: order.patientId, value, unit: t?.kind === "numeric" ? t.unit : null,
    flag: labFlag(order.testCode, value, sex), note: input.note?.trim() || null, supersedesId: input.replaces ?? null,
    createdAt: await nowIso(db), createdBy: session.staff.id,
  };
  await db.labResults.put({ ...r, dirty: 1 });
  return r;
}

export interface LabView extends LabOrderRow {
  result: LabResultRow | null;
  state: LabState;
}

async function withResults(orders: LabOrderRow[], db: SwenDb): Promise<LabView[]> {
  const ids = orders.map((o) => o.id);
  const results = ids.length ? await db.labResults.where("orderId").anyOf(ids).toArray() : [];
  const latest = latestResults(results);
  return orders.map((o) => {
    const result = latest.get(o.id) ?? null;
    return { ...o, result, state: labState(o, !!result) };
  });
}

export async function labFor(patientId: string, db: SwenDb = localDb()): Promise<LabView[]> {
  const orders = await db.labOrders.where("patientId").equals(patientId).toArray();
  return (await withResults(orders, db)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function labForVisit(visitId: string, db: SwenDb = localDb()): Promise<LabView[]> {
  const orders = await db.labOrders.where("visitId").equals(visitId).toArray();
  return (await withResults(orders, db)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Tests waiting for a result, grouped by patient: urgent first, then oldest. */
export async function labWorklist(db: SwenDb = localDb()): Promise<{ patientId: string; orders: LabView[]; urgent: boolean; since: string }[]> {
  const open = (await db.labOrders.toArray()).filter((o) => !o.cancelledAt);
  const views = (await withResults(open, db)).filter((v) => !v.result);
  const by = new Map<string, LabView[]>();
  for (const v of views) by.set(v.patientId, [...(by.get(v.patientId) ?? []), v]);
  return [...by.entries()]
    .map(([patientId, orders]) => ({
      patientId,
      orders: orders.sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.createdAt.localeCompare(b.createdAt)),
      urgent: orders.some((o) => o.urgent),
      since: orders.reduce((m, o) => (o.createdAt < m ? o.createdAt : m), orders[0]!.createdAt),
    }))
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.since.localeCompare(b.since));
}

/** Per visit: tests waiting and results in, for the doctor's queue. */
export async function labSummaryByVisit(db: SwenDb = localDb()): Promise<Map<string, { pending: number; ready: number; critical: number; abnormal: number }>> {
  const orders = (await db.labOrders.toArray()).filter((o) => o.visitId && !o.cancelledAt);
  const views = await withResults(orders, db);
  const out = new Map<string, { pending: number; ready: number; critical: number; abnormal: number }>();
  for (const v of views) {
    const s = out.get(v.visitId!) ?? { pending: 0, ready: 0, critical: 0, abnormal: 0 };
    if (!v.result) s.pending++;
    else {
      s.ready++;
      if (v.result.flag === "critical_low" || v.result.flag === "critical_high") s.critical++;
      else if (v.result.flag && v.result.flag !== "normal") s.abnormal++;
    }
    out.set(v.visitId!, s);
  }
  return out;
}
