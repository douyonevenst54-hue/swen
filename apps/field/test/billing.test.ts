import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import type { Item } from "@swen/core";
import { addPayment, billFor, cancelCharge, cancelPayment, chargeCheckIn, chargeDispensed, closeCash, closingPreview, openBalances } from "../src/lib/billing";
import { setMeta, SwenDb } from "../src/lib/db";
import { checkIn } from "../src/lib/repo";
import type { Session } from "../src/lib/session";

async function setup() {
  const db = new SwenDb(`billing-${Math.random()}`);
  const device = { serverUrl: "http://x", deviceId: "ab12cd34-0000-4000-8000-000000000000", deviceToken: "t", deviceName: "Kès", facility: { id: crypto.randomUUID(), name: "Lopital" }, enrolledAt: new Date().toISOString() };
  await setMeta("device", device, db);
  const session = { staff: { id: crypto.randomUUID(), name: "Kesye", role: "cashier", active: true, pinSetAt: new Date().toISOString() }, device, syncToken: null, syncTokenExpiresAt: null } as unknown as Session;
  await db.prices.bulkPut([
    { id: crypto.randomUUID(), code: "CONS-GEN", name: "Konsiltasyon jeneral", category: "consultation", price: 50000, active: true, updatedAt: new Date().toISOString() },
  ]);
  return { db, session };
}

const item = (price: number | null): Item => ({ id: crypto.randomUUID(), code: "AMOX", nameHt: "Amoksisilin", nameFr: "Amoxicilline", unit: "kapsil", category: null, minStock: 0, active: true, price, updatedAt: new Date().toISOString() });

describe("billing on the tablet", () => {
  it("charges the consultation once per visit, and medicines only when they have a price", async () => {
    const { db, session } = await setup();
    const patientId = crypto.randomUUID();
    const v = await checkIn(session, patientId, { kind: "outpatient", service: "Konsiltasyon jeneral" }, db);
    expect(await chargeCheckIn(session, patientId, v.id, "Konsiltasyon jeneral", db)).not.toBeNull();
    expect(await chargeCheckIn(session, patientId, v.id, "Konsiltasyon jeneral", db)).toBeNull();
    expect(await chargeCheckIn(session, patientId, v.id, "Sèvis ki pa nan lis la", db)).toBeNull();

    const charged = await chargeDispensed(session, patientId, [{ item: item(2500), quantity: 3 }, { item: item(null), quantity: 5 }], db);
    expect(charged).toHaveLength(1);
    expect(charged[0]).toMatchObject({ amount: 7500, source: "pharmacy", visitId: v.id });
    expect((await billFor(patientId, db)).summary.balance).toBe(57500);
  });

  it("cancels a line or a payment once, with a reason, and numbers receipts in series", async () => {
    const { db, session } = await setup();
    const patientId = crypto.randomUUID();
    const [line] = await chargeDispensed(session, patientId, [{ item: item(10000), quantity: 1 }], db);
    expect(await cancelCharge(session, line!.id, "  ", db)).toBeNull();
    expect(await cancelCharge(session, line!.id, "Erè", db)).not.toBeNull();
    expect(await cancelCharge(session, line!.id, "Ankò", db)).toBeNull();

    await chargeDispensed(session, patientId, [{ item: item(30000), quantity: 1 }], db);
    const p1 = await addPayment(session, { patientId, amount: 10000, method: "cash" }, db);
    const p2 = await addPayment(session, { patientId, amount: 5000, method: "cash" }, db);
    expect([p1.receiptNo, p2.receiptNo]).toEqual(["R-AB12CD-00001", "R-AB12CD-00002"]);
    expect(await cancelPayment(session, p2.id, "Doub", db)).toMatchObject({ amount: -5000, voidsId: p2.id });
    expect(await cancelPayment(session, p2.id, "Doub", db)).toBeNull();
    expect((await billFor(patientId, db)).summary).toMatchObject({ charged: 30000, paid: 10000, balance: 20000 });
    expect(await openBalances(db)).toEqual([expect.objectContaining({ patientId, balance: 20000 })]);
  });

  it("closes the day on this cashier's payments since the last closing", async () => {
    const { db, session } = await setup();
    const patientId = crypto.randomUUID();
    await addPayment(session, { patientId, amount: 25000, method: "cash" }, db);
    await addPayment(session, { patientId, amount: 10000, method: "moncash", reference: "MC1" }, db);
    const first = await closeCash(session, 24000, "", db);
    expect(first.expected).toEqual({ cash: 25000, moncash: 10000 });
    expect(first.countedCash - first.expected.cash!).toBe(-1000);
    // Nothing new since: the next closing starts empty.
    expect((await closingPreview(session, db)).payments).toHaveLength(0);
  });
});
