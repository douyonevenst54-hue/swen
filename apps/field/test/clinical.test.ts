import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { addAllergy, addDiagnoses, addNote, allergiesFor, diagnosesFor, notesFor, removeAllergy, removeDiagnosis } from "../src/lib/clinical";
import { SwenDb } from "../src/lib/db";
import type { Session } from "../src/lib/session";

async function setup() {
  const db = new SwenDb(`clinical-${Math.random()}`);
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const session = { staff: { id: crypto.randomUUID(), name: "Doktè", role: "doctor", active: true }, key, device: {}, syncToken: null, syncTokenExpiresAt: null } as unknown as Session;
  return { db, session };
}

describe("consultation on the tablet", () => {
  it("stores notes encrypted and reads them back; a correction replaces the original", async () => {
    const { db, session } = await setup();
    const patientId = crypto.randomUUID();
    const n = await addNote(session, { patientId, kind: "consultation", history: "Lafyèv ak frison depi 3 jou", plan: "TDR malarya" }, db);
    const raw = await db.notes.get(n.id);
    expect(JSON.stringify(raw)).not.toContain("frison");
    expect((await notesFor(session, patientId, db))[0]).toMatchObject({ history: "Lafyèv ak frison depi 3 jou", plan: "TDR malarya" });
    await addNote(session, { patientId, kind: "consultation", plan: "Koreksyon", supersedesId: n.id }, db);
    expect((await notesFor(session, patientId, db)).map((x) => x.plan)).toEqual(["Koreksyon"]);
  });

  it("keeps diagnoses and allergies append-only", async () => {
    const { db, session } = await setup();
    const patientId = crypto.randomUUID();
    const [htn, flu] = await addDiagnoses(session, patientId, null, [{ code: "i10", label: "Tansyon wo", certainty: "confirmed", chronic: true }, { code: "J06.9", label: "Grip", certainty: "suspected" }], db);
    expect(htn!.code).toBe("I10");
    await removeDiagnosis(session, flu!.id, db);
    const d = await diagnosesFor(patientId, db);
    expect(d.active.map((x) => x.code)).toEqual(["I10"]);
    expect(d.problems.map((x) => x.label)).toEqual(["Tansyon wo"]);
    expect(d.all).toHaveLength(3);

    const a = await addAllergy(session, patientId, { substance: "Penisilin", severity: "severe" }, db);
    expect((await allergiesFor(patientId, db)).map((x) => x.substance)).toEqual(["Penisilin"]);
    await removeAllergy(session, a.id, db);
    expect(await allergiesFor(patientId, db)).toEqual([]);
    expect(await removeAllergy(session, a.id, db)).toBeNull(); // already removed
    expect(await removeDiagnosis(session, flu!.id, db)).toBeNull();
  });
});
