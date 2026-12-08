import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { SwenDb } from "../src/lib/db";
import { admitPatient, bedTaken, chartFor, currentAdmission, dischargeAdmission, inpatients, moveBed, recordDose } from "../src/lib/inpatient";
import { addPrescriptions } from "../src/lib/prescriptions";
import { bookedOn, getPatient, savePatient, updateVisit } from "../src/lib/repo";
import type { Session } from "../src/lib/session";
import { localDay } from "@swen/core";

async function setup() {
  const db = new SwenDb(`inpatient-${Math.random()}`);
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const as = (role: string) => ({ staff: { id: crypto.randomUUID(), name: role, role, active: true }, key, device: {} }) as unknown as Session;
  const doctor = as("doctor"), nurse = as("nurse");
  const p = await savePatient(doctor, { ward: "", givenName: "Mari", familyName: "Jozef", sex: "F", birthYear: 1990 }, db);
  return { db, doctor, nurse, p };
}

describe("hospital stay on the tablet", () => {
  it("admits to a ward, charts doses, moves the bed, and discharges with a follow-up appointment", async () => {
    const { db, doctor, nurse, p } = await setup();
    const a = await admitPatient(doctor, p.id, { ward: "Medsin", bed: "3", reason: "Malarya grav" }, db);
    expect(await admitPatient(doctor, p.id, { ward: "X", reason: "again" }, db)).toMatchObject({ id: a.id }); // one stay at a time
    expect(await getPatient(doctor, p.id, db)).toMatchObject({ ward: "Medsin", bed: "3", dischargedAt: null });

    const [rx] = await addPrescriptions(doctor, p.id, null, [{ itemId: null, drug: "Atesunat IV", dose: "2.4 mg/kg", route: "iv", frequency: "q8h", durationDays: 3, quantity: 0 }], db);
    const chart = await chartFor(p.id, a, new Date(), db);
    expect(chart[0]!.prescription.id).toBe(rx!.id);
    const slot = chart[0]!.slots[0];
    if (slot) {
      await recordDose(nurse, rx!, slot.at, "given", null, db);
      expect((await chartFor(p.id, a, new Date(), db))[0]!.slots[0]!.state).toBe("given");
    }
    expect((await bedTaken("medsin", "3", undefined, db))?.id).toBe(a.id);
    expect(await bedTaken("Medsin", "3", a.id, db)).toBeNull();
    await moveBed(nurse, a.id, "Medsin", "7", db);
    expect((await getPatient(doctor, p.id, db))?.bed).toBe("7");
    expect((await inpatients(db)).map((x) => x.admission.id)).toEqual([a.id]);

    const follow = new Date(Date.now() + 7 * 86_400_000);
    follow.setHours(9, 0, 0, 0);
    expect(await dischargeAdmission(doctor, a.id, { status: "referred" }, db)).toBeNull(); // a referral needs a destination
    const done = await dischargeAdmission(doctor, a.id, { status: "discharged", condition: "improved", summary: "Trete ak atesunat", followUpAt: follow.toISOString() }, db);
    expect(done).toMatchObject({ status: "discharged", condition: "improved" });
    expect(await currentAdmission(p.id, db)).toBeNull();
    expect((await getPatient(doctor, p.id, db))?.dischargedAt).toBeTruthy();
    const [appt] = await bookedOn(localDay(follow), db);
    expect(appt).toMatchObject({ id: done!.followUpVisitId, status: "booked", patientId: p.id });
    const arrived = await updateVisit(doctor, appt!.id, { status: "waiting" }, db);
    expect(arrived?.arrivedAt).toBeTruthy();
  });
});
