import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { billFor } from "../src/lib/billing";
import { setMeta, SwenDb } from "../src/lib/db";
import { addResult, cancelOrder, labFor, labSummaryByVisit, labWorklist, markCollected, orderableTests, orderTests } from "../src/lib/lab";
import type { Session } from "../src/lib/session";

async function setup() {
  const db = new SwenDb(`lab-${Math.random()}`);
  await setMeta("device", { serverUrl: "x", deviceId: "ab12cd34-0000-4000-8000-000000000000", deviceToken: "t", deviceName: "T", facility: { id: crypto.randomUUID(), name: "L" }, enrolledAt: new Date().toISOString() }, db);
  const now = new Date().toISOString();
  await db.prices.bulkPut([
    { id: crypto.randomUUID(), code: "LAB-MAL", name: "Tès malarya rapid", category: "lab", price: 20_000, active: true, updatedAt: now },
    { id: crypto.randomUUID(), code: "LAB-XRAY", name: "Lòt tès", category: "lab", price: 0, active: true, updatedAt: now },
  ] as never);
  const as = (role: string) => ({ staff: { id: crypto.randomUUID(), name: role, role }, device: {} }) as unknown as Session;
  return { db, doctor: as("doctor"), lab: as("lab") };
}

describe("lab on the tablet", () => {
  it("orders and bills tests, lists them for the lab urgent first, and flags results", async () => {
    const { db, doctor, lab } = await setup();
    const tests = await orderableTests("ht", db);
    expect(tests.find((x) => x.code === "LAB-MAL")?.price?.price).toBe(20_000);
    expect(tests.find((x) => x.code === "LAB-XRAY")?.label).toBe("Lòt tès");
    const p1 = crypto.randomUUID(), p2 = crypto.randomUUID(), visit = crypto.randomUUID();
    const [mal, hb] = await orderTests(doctor, p1, visit, [{ code: "LAB-MAL", label: "Malarya" }, { code: "LAB-HB", label: "Emoglobin" }], db);
    await orderTests(doctor, p2, null, [{ code: "LAB-GLY", label: "Sik", urgent: true }], db);
    expect((await billFor(p1, db)).summary.charged).toBe(20_000); // Hb has no price here
    expect((await labWorklist(db)).map((w) => w.patientId)).toEqual([p2, p1]);

    await markCollected(lab, mal!.id, db);
    await addResult(lab, mal!, { value: "pos" }, "F", db);
    const r = await addResult(lab, hb!, { value: "6.5" }, "F", db);
    expect(r?.flag).toBe("critical_low");
    expect((await labSummaryByVisit(db)).get(visit)).toEqual({ pending: 0, ready: 2, critical: 1, abnormal: 1 });
    // A correction replaces the result; a second correction of the same one is refused.
    expect((await addResult(lab, hb!, { value: "11.5", replaces: r!.id }, "F", db))?.flag).toBe("low");
    expect(await addResult(lab, hb!, { value: "12", replaces: r!.id }, "F", db)).toBeNull();
    expect((await labFor(p1, db)).find((o) => o.id === hb!.id)?.result?.value).toBe("11.5");
    expect((await labWorklist(db)).map((w) => w.patientId)).toEqual([p2]);
  });

  it("cancelling a test cancels its bill line; a test with a result cannot be cancelled", async () => {
    const { db, doctor, lab } = await setup();
    const p = crypto.randomUUID();
    const [o, done] = await orderTests(doctor, p, null, [{ code: "LAB-MAL", label: "Malarya" }, { code: "LAB-MAL", label: "Malarya" }], db);
    await addResult(lab, done!, { value: "neg" }, "M", db);
    expect(await cancelOrder(doctor, done!.id, "Erè", db)).toBeNull();
    expect(await cancelOrder(doctor, o!.id, "Erè", db)).toMatchObject({ cancelReason: "Erè" });
    expect((await billFor(p, db)).summary.charged).toBe(20_000);
    expect((await labFor(p, db)).map((x) => x.state).sort()).toEqual(["cancelled", "resulted"]);
  });
});
