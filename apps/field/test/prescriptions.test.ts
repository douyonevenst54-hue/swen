import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import type { Item } from "@swen/core";
import { billFor } from "../src/lib/billing";
import { setMeta, SwenDb } from "../src/lib/db";
import { addPrescriptions, cancelPrescription, dispensePrescription, pharmacyQueue, prescriptionsFor } from "../src/lib/prescriptions";
import { addMovements } from "../src/lib/repo";
import type { Session } from "../src/lib/session";

async function setup() {
  const db = new SwenDb(`rx-${Math.random()}`);
  await setMeta("device", { serverUrl: "x", deviceId: "ab12cd34-0000-4000-8000-000000000000", deviceToken: "t", deviceName: "Famasi", facility: { id: crypto.randomUUID(), name: "L" }, enrolledAt: new Date().toISOString() }, db);
  const doctor = { staff: { id: crypto.randomUUID(), name: "Doktè", role: "doctor" }, device: {} } as unknown as Session;
  const pharmacist = { staff: { id: crypto.randomUUID(), name: "Famasi", role: "pharmacy" }, device: {} } as unknown as Session;
  const item: Item = { id: crypto.randomUUID(), code: "PARA", nameHt: "Parasetamòl", nameFr: "Paracétamol", unit: "konprime", category: null, minStock: 0, active: true, price: 500, updatedAt: new Date().toISOString() };
  await db.items.put({ ...item, dirty: 0 });
  // Two lots: the one that expires first must go first; an expired lot never goes.
  await addMovements(pharmacist, [
    { itemId: item.id, type: "receive", quantity: 10, lot: "LATE", expiryDate: "2028-06-30" },
    { itemId: item.id, type: "receive", quantity: 8, lot: "EARLY", expiryDate: "2027-03-31" },
    { itemId: item.id, type: "receive", quantity: 50, lot: "OLD", expiryDate: "2020-01-01" },
  ], db);
  return { db, doctor, pharmacist, item };
}

describe("prescriptions and the pharmacy", () => {
  it("dispenses earliest expiry first, stops at usable stock, links stock to the prescription and charges the bill", async () => {
    const { db, doctor, pharmacist, item } = await setup();
    const patientId = crypto.randomUUID();
    const [rx, outside] = await addPrescriptions(doctor, patientId, null, [
      { itemId: item.id, drug: "Parasetamòl 500 mg", dose: "1", route: "po", frequency: "tid", durationDays: 7, quantity: 21 },
      { itemId: null, drug: "Ivermectin", dose: "1", route: "po", frequency: "once", durationDays: null, quantity: 99 },
    ], db);
    expect(outside!.quantity).toBe(0); // bought outside: nothing to give from stock
    let [entry] = await pharmacyQueue(db);
    expect(entry!.lines.map((l) => l.id)).toEqual([rx!.id]);

    const res = await dispensePrescription(pharmacist, entry!.lines[0]!, 21, item, db);
    expect(res).toEqual({ given: 18, shortfall: 3 });
    const moves = await db.movements.where("patientId").equals(patientId).toArray();
    expect(moves.map((m) => [m.lot, m.quantity, m.prescriptionId]).sort()).toEqual([
      ["EARLY", 8, rx!.id],
      ["LATE", 10, rx!.id],
    ]);
    expect((await billFor(patientId, db)).summary.charged).toBe(18 * 500);

    [entry] = await pharmacyQueue(db);
    expect(entry!.lines[0]).toMatchObject({ given: 18, remaining: 3, state: "partial" });
    expect((await prescriptionsFor(patientId, db)).find((p) => p.id === outside!.id)?.state).toBe("outside");
  });

  it("a cancelled prescription leaves the pharmacy queue", async () => {
    const { db, doctor } = await setup();
    const patientId = crypto.randomUUID();
    const [rx] = await addPrescriptions(doctor, patientId, null, [{ itemId: crypto.randomUUID(), drug: "X", dose: "1", route: "po", frequency: "daily", durationDays: 3, quantity: 3 }], db);
    expect(await cancelPrescription(doctor, rx!.id, "", db)).toBeNull();
    expect(await cancelPrescription(doctor, rx!.id, "Erè", db)).toMatchObject({ cancelReason: "Erè" });
    expect(await pharmacyQueue(db)).toEqual([]);
  });
});
