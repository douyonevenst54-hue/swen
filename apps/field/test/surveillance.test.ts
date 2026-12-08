import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { setMeta, SwenDb } from "../src/lib/db";
import { actionList, addCaseStep, casesFor, declareCase, openCases, triggersFromDiagnoses } from "../src/lib/surveillance";
import type { Session } from "../src/lib/session";

async function setup() {
  const db = new SwenDb(`surv-${Math.random()}`);
  await setMeta("device", { serverUrl: "x", deviceId: "ab12cd34-0000-4000-8000-000000000000", deviceToken: "t", deviceName: "T", facility: { id: crypto.randomUUID(), name: "L" }, enrolledAt: new Date().toISOString() }, db);
  const as = (role: string) => ({ staff: { id: crypto.randomUUID(), name: role, role }, device: {} }) as unknown as Session;
  return { db, doctor: as("doctor"), nurse: as("nurse"), focal: as("focal") };
}

describe("surveillance on the tablet", () => {
  it("opens one case per disease per patient, and only for notifiable diagnoses", async () => {
    const { db, doctor } = await setup();
    const p = crypto.randomUUID();
    const dx = [
      { id: crypto.randomUUID(), code: "B54", label: "Malarya", removed: false },
      { id: crypto.randomUUID(), code: "J18.9", label: "Nemoni", removed: false },
      { id: crypto.randomUUID(), code: null, label: "Lòt", removed: false },
    ];
    expect(triggersFromDiagnoses(dx).map((x) => x.trigger)).toEqual(["B54"]);
    expect(await openCases(doctor, p, null, [...triggersFromDiagnoses(dx), { trigger: "syn:fever_rash", label: "Lafyèv ak bouton" }], db)).toHaveLength(2);
    // Malaria recorded again at the next visit: still the same open case.
    expect(await openCases(doctor, p, null, triggersFromDiagnoses(dx), db)).toHaveLength(0);
    expect((await actionList(db)).map((c) => c.trigger).sort()).toEqual(["B54", "syn:fever_rash"]);
  });

  it("declaring stops the ladder; an immediate case stays until MSPP is told; only reporting roles report", async () => {
    const { db, doctor, nurse, focal } = await setup();
    const p = crypto.randomUUID();
    await openCases(doctor, p, null, [{ trigger: "syn:fever_rash", label: "x" }], db);
    let [c] = await casesFor(p, db);
    await declareCase(doctor, c!, { isolated: true, sample: true, focalInformed: false }, db);
    [c] = await casesFor(p, db);
    expect(c).toMatchObject({ level: null, isolated: true, sampleTaken: true, msppDue: true });
    await expect(addCaseStep(nurse, c!, "mspp_notified", { note: "x" }, db)).rejects.toThrow("not_allowed");
    await addCaseStep(focal, c!, "mspp_notified", { note: "Rele DSO" }, db);
    expect(await actionList(db)).toEqual([]);
  });
});
