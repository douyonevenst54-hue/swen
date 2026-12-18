import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { addCharge, billFor, cancelCharge } from "../src/lib/billing";
import { SwenDb } from "../src/lib/db";
import { currentCoverage, endCoverage, saveCoverage } from "../src/lib/insurance";
import { savePatient } from "../src/lib/repo";
import type { Session } from "../src/lib/session";

async function setup() {
  const db = new SwenDb(`ins-${Math.random()}`);
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const as = (role: string) => ({ staff: { id: crypto.randomUUID(), name: role, role, active: true }, key, device: {} }) as unknown as Session;
  const reception = as("reception");
  const insurerId = crypto.randomUUID();
  await db.insurers.put({ id: insurerId, code: "ASSUR", name: "Asirans Demo", coveragePercent: 80, active: true, updatedAt: new Date().toISOString() });
  const p = await savePatient(reception, { ward: "", givenName: "Sara", familyName: "Mesidò", sex: "F", birthYear: 1988 }, db);
  return { db, reception, nurse: as("nurse"), insurerId, p };
}

describe("insurance on the tablet", () => {
  it("charges carry the insurer's share; the patient pays the rest; a cancellation takes the share back", async () => {
    const { db, reception, nurse, insurerId, p } = await setup();
    expect(await saveCoverage(nurse, p.id, { insurerId, memberNumber: "M-1" }, db)).toBeNull(); // front desk, cash desk, supervisors
    await saveCoverage(reception, p.id, { insurerId, memberNumber: "M-1" }, db);
    expect((await currentCoverage(p.id, db))?.percent).toBe(80);
    const c1 = await addCharge(reception, { patientId: p.id, code: "CONS", description: "Konsiltasyon", quantity: 1, unitPrice: 50_000, source: "checkin" }, db);
    expect(c1.insurerShare).toBe(40_000);
    const c2 = await addCharge(reception, { patientId: p.id, code: "LAB", description: "Lab", quantity: 1, unitPrice: 25_000, source: "lab" }, db);
    expect(c2.insurerShare).toBe(20_000);
    expect((await cancelCharge(reception, c2.id, "Erè", db))?.insurerShare).toBe(-20_000);
    expect((await billFor(p.id, db)).summary).toMatchObject({ charged: 50_000, insurer: 40_000, patientShare: 10_000, balance: 10_000 });

    // A plan with its own share, then no insurance at all.
    await saveCoverage(reception, p.id, { insurerId, memberNumber: "M-2", coveragePercent: 100 }, db);
    expect((await addCharge(reception, { patientId: p.id, code: "X", description: "X", quantity: 2, unitPrice: 1_000, source: "manual" }, db)).insurerShare).toBe(2_000);
    await endCoverage(reception, (await currentCoverage(p.id, db))!.coverage.id, db);
    expect(await currentCoverage(p.id, db)).toBeNull();
    expect((await addCharge(reception, { patientId: p.id, code: "Y", description: "Y", quantity: 1, unitPrice: 1_000, source: "manual" }, db)).insurerShare).toBeNull();
  });
});
