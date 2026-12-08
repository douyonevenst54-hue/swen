import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { SwenDb } from "../src/lib/db";
import { admitPatient, currentAdmission } from "../src/lib/inpatient";
import { addLegalEvent, bodiesHere, confirmDeath, eventsFor, isRestricted, legalAlerts, openLegalCase } from "../src/lib/legal";
import { getPatient, savePatient } from "../src/lib/repo";
import type { Session } from "../src/lib/session";

async function setup() {
  const db = new SwenDb(`legal-${Math.random()}`);
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const as = (role: string) => ({ staff: { id: crypto.randomUUID(), name: role, role, active: true }, key, device: {} }) as unknown as Session;
  const doctor = as("doctor"), nurse = as("nurse"), cashier = as("cashier");
  const p = await savePatient(doctor, { ward: "", givenName: "Pyè", familyName: "Jan", sex: "M", birthYear: 1980 }, db);
  return { db, doctor, nurse, cashier, p };
}

describe("death and legal on the tablet", () => {
  it("a death ends the stay; an unnatural death's body is held until cleared; release once", async () => {
    const { db, doctor, nurse, p } = await setup();
    await admitPatient(doctor, p.id, { ward: "ijans", bed: "1", reason: "Blese bal" }, db);
    const base = { diedAt: new Date().toISOString(), place: "emergency" as const, causeImmediate: "Choc emorajik", manner: "homicide" as const };
    expect(await confirmDeath(nurse, p.id, base, db)).toBeNull(); // only a doctor confirms
    const d = await confirmDeath(doctor, p.id, base, db);
    expect(d).toBeTruthy();
    expect(await currentAdmission(p.id, db)).toBeNull();
    expect((await db.admissions.where("patientId").equals(p.id).first())?.status).toBe("died");
    expect((await getPatient(doctor, p.id, db))?.dischargedAt).toBeTruthy();

    await addLegalEvent(nurse, d!.id, p.id, "body_to_mortuary", { item: "Tiwa 3" }, db);
    expect(await addLegalEvent(nurse, d!.id, p.id, "body_released", { personName: "Mari" }, db)).toBeNull(); // not cleared yet
    expect(await addLegalEvent(nurse, d!.id, p.id, "authority_clearance", {}, db)).toBeNull(); // clearance is a doctor's step
    await addLegalEvent(doctor, d!.id, p.id, "authority_clearance", { reference: "PV 77" }, db);
    expect(await addLegalEvent(nurse, d!.id, p.id, "body_released", {}, db)).toBeNull(); // to whom?
    expect(await addLegalEvent(nurse, d!.id, p.id, "body_released", { personName: "Mari Jan", personId: "CIN 1" }, db)).toBeTruthy();
    expect(await addLegalEvent(nurse, d!.id, p.id, "body_released", { personName: "Lòt" }, db)).toBeNull();
    expect((await eventsFor(d!.id, db)).map((e) => e.kind)).toEqual(["body_to_mortuary", "authority_clearance", "body_released"]);
    expect(await bodiesHere(db)).toEqual([]);
  });

  it("restricted medico-legal case; custody with an overdue restraint check", async () => {
    const { db, nurse, cashier, p } = await setup();
    expect(await openLegalCase(cashier, p.id, "medico_legal", {}, db)).toBeNull();
    await openLegalCase(nurse, p.id, "medico_legal", { kind: "gunshot", injuries: [{ region: "left_leg", kind: "gunshot_entry", sizeCm: 1 }] }, db);
    expect(await isRestricted(p.id, db)).toBe(true);
    const c = await openLegalCase(nurse, p.id, "custody", { restrictions: ["restrained", "guard_present"], authority: "PNH" }, db);
    const later = new Date(Date.now() + 3 * 3_600_000);
    expect((await legalAlerts(db, later)).restraintOverdue.map((x) => x.caseId)).toEqual([c!.id]);
    await addLegalEvent(nurse, c!.id, p.id, "restraint_check", { ok: true }, db);
    expect((await legalAlerts(db, new Date(Date.now() + 60_000))).restraintOverdue).toEqual([]);
  });
});
