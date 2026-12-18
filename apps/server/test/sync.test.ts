import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordCabinetEvents, createCabinet } from "../src/lib/cabinets";
import { createSetupCode, enrollDevice, revokeDevice, unlockStaff } from "../src/lib/devices";
import { authenticateSync } from "../src/lib/device-auth";
import { HttpError } from "../src/lib/http";
import { pullChanges, pushChanges, withFacilityLock } from "../src/lib/sync";
import type { Db } from "../src/lib/db";
import { emptyPush, KEK, makeFacility, now, observation, patient, TEST_DB_URL, testDb } from "./helpers";

if (!TEST_DB_URL) {
  // CI must run these; locally, say clearly that they were skipped.
  if (process.env.CI) throw new Error("TEST_DATABASE_URL is not set: the integration tests in sync.test.ts cannot be skipped in CI.");
  console.warn("[sync.test.ts] TEST_DATABASE_URL is not set: skipping the database integration tests. See README.md.");
}

const suite = TEST_DB_URL ? describe : describe.skip;

suite("device enrollment and unlock", () => {
  let db: Db;
  beforeAll(() => {
    db = testDb();
  });
  afterAll(() => db.$disconnect());

  it("enrolls with a one-time code and returns the roster", async () => {
    const { facility } = await makeFacility(db);
    const { code } = await createSetupCode(db, facility.id);
    const res = await enrollDevice(db, KEK, { code: code.toLowerCase().replace("-", " "), deviceName: "Tablet A" });
    expect(res.facility.id).toBe(facility.id);
    expect(res.staff.map((s) => s.name).sort()).toEqual(["Doctor B", "Nurse A"]);
    expect(res.deviceToken.length).toBeGreaterThan(30);
    await expect(enrollDevice(db, KEK, { code, deviceName: "Tablet B" })).rejects.toMatchObject({ code: "invalid_code" });
  });

  it("rejects expired codes", async () => {
    const { facility } = await makeFacility(db);
    const { code } = await createSetupCode(db, facility.id, new Date(Date.now() - 48 * 3600_000));
    await expect(enrollDevice(db, KEK, { code, deviceName: "X" })).rejects.toMatchObject({ code: "invalid_code" });
  });

  it("unlocks with the right PIN, returns the same device key every time, locks out after 5 failures", async () => {
    const { facility, nurse } = await makeFacility(db);
    const { code } = await createSetupCode(db, facility.id);
    const enrolled = await enrollDevice(db, KEK, { code, deviceName: "Tablet" });
    const device = await db.device.findUniqueOrThrow({ where: { id: enrolled.deviceId } });
    const authed = { id: device.id, facilityId: device.facilityId, name: device.name, keyCiphertext: device.keyCiphertext };

    const a = await unlockStaff(db, KEK, authed, { staffId: nurse.id, pin: "123456" }, 7);
    const b = await unlockStaff(db, KEK, authed, { staffId: nurse.id, pin: "123456" }, 7);
    expect(Buffer.from(a.deviceKey, "base64")).toHaveLength(32);
    expect(a.deviceKey).toBe(b.deviceKey);
    expect(a.session.token).not.toBe(b.session.token);
    // Only the newest session per staff+device survives.
    expect(await db.staffSession.count({ where: { staffId: nurse.id, deviceId: device.id } })).toBe(1);

    for (let i = 0; i < 4; i++) await expect(unlockStaff(db, KEK, authed, { staffId: nurse.id, pin: "000000" }, 7)).rejects.toMatchObject({ code: "wrong_pin" });
    await expect(unlockStaff(db, KEK, authed, { staffId: nurse.id, pin: "000000" }, 7)).rejects.toMatchObject({ code: "locked_out" });
    // Even the right PIN is refused while locked out.
    await expect(unlockStaff(db, KEK, authed, { staffId: nurse.id, pin: "123456" }, 7)).rejects.toMatchObject({ code: "locked_out" });
  });

  it("cannot be brute-forced with parallel guesses", async () => {
    const { facility, nurse } = await makeFacility(db);
    const { code } = await createSetupCode(db, facility.id);
    const enrolled = await enrollDevice(db, KEK, { code, deviceName: "Tablet" });
    const device = await db.device.findUniqueOrThrow({ where: { id: enrolled.deviceId } });
    const guesses = Array.from({ length: 20 }, (_, i) => unlockStaff(db, KEK, { ...device }, { staffId: nurse.id, pin: String(100000 + i) }, 7).catch((e) => e.code));
    const codes = await Promise.all(guesses);
    // At most 5 guesses were actually checked; the rest were refused as locked out.
    expect(codes.filter((c) => c === "wrong_pin").length).toBeLessThanOrEqual(5);
    expect(codes).toContain("locked_out");
    await expect(unlockStaff(db, KEK, { ...device }, { staffId: nurse.id, pin: "123456" }, 7)).rejects.toMatchObject({ code: "locked_out" });
  });

  it("authenticates sync with device token + staff session, and revocation kills both", async () => {
    const { facility, nurse } = await makeFacility(db);
    const { code } = await createSetupCode(db, facility.id);
    const enrolled = await enrollDevice(db, KEK, { code, deviceName: "Tablet" });
    const device = await db.device.findUniqueOrThrow({ where: { id: enrolled.deviceId } });
    const unlocked = await unlockStaff(db, KEK, { ...device }, { staffId: nurse.id, pin: "123456" }, 7);
    const req = (session?: string) =>
      new Request("http://x/api/v1/sync/pull", {
        headers: { authorization: `Bearer ${enrolled.deviceToken}`, ...(session ? { "x-staff-session": session } : {}) },
      });

    const ok = await authenticateSync(db, req(unlocked.session.token));
    expect(ok.staffId).toBe(nurse.id);
    await expect(authenticateSync(db, req())).rejects.toMatchObject({ code: "session_expired" });
    await revokeDevice(db, device.id);
    await expect(authenticateSync(db, req(unlocked.session.token))).rejects.toMatchObject({ code: "device_revoked" });
  });
});

suite("push and pull", () => {
  let db: Db;
  beforeAll(() => {
    db = testDb();
  });
  afterAll(() => db.$disconnect());

  async function setup() {
    const f = await makeFacility(db);
    const device = await db.device.create({ data: { facilityId: f.facility.id, name: "T", tokenHash: randomUUID(), keyCiphertext: "x" } });
    return { ...f, ctx: { facilityId: f.facility.id, deviceId: device.id } };
  }

  it("stores patients, observations, escalations and movements, recomputing MEWS on the server", async () => {
    const { nurse, ctx } = await setup();
    const p = patient(nurse.id);
    // Device claims score 0, but RR 32 scores 3 → HIGH. The server must not trust the device.
    const o = observation(p.id, nurse.id, { rr: 32, mewsTotal: 0, mewsLevel: "low" });
    const e = { id: randomUUID(), observationId: o.id, patientId: p.id, action: "called_doctor" as const, at: now(), by: nurse.id, note: null };
    const itemId = randomUUID();
    const item = { id: itemId, code: "GLOVE", nameHt: "Gan", nameFr: "Gants", unit: "bwat", category: null, minStock: 2, active: true, updatedAt: now() };
    const m = { id: randomUUID(), itemId, type: "receive" as const, quantity: 10, lot: "A", expiryDate: "2027-12-31", location: null, patientId: null, at: now(), by: nurse.id, note: null };

    const res = await pushChanges(db, ctx, { patients: [p], visits: [], observations: [o], escalations: [e], items: [item], movements: [m], charges: [], payments: [], closings: [] });
    expect(res.rejected).toEqual([]);
    expect(res.accepted.sort()).toEqual([p.id, o.id, e.id, itemId, m.id].sort());

    const stored = await db.observation.findUniqueOrThrow({ where: { id: o.id } });
    expect(stored.mewsTotal).toBe(3);
    expect(stored.mewsLevel).toBe("high");
    expect(stored.deviceMewsTotal).toBe(0);

    // Pushing the same batch again is harmless (idempotent).
    const again = await pushChanges(db, ctx, { patients: [p], visits: [], observations: [o], escalations: [e], items: [item], movements: [m], charges: [], payments: [], closings: [] });
    expect(again.rejected).toEqual([]);
    expect(await db.observation.count({ where: { id: o.id } })).toBe(1);
    expect(await db.stockMovement.count({ where: { itemId } })).toBe(1);
  });

  it("rejects records whose dependencies are missing (retryable) or whose staff is unknown (not retryable)", async () => {
    const { nurse, ctx } = await setup();
    const orphan = observation(randomUUID(), nurse.id);
    const stranger = patient(randomUUID());
    const res = await pushChanges(db, ctx, { ...emptyPush(), observations: [orphan], patients: [stranger] });
    expect(res.rejected).toEqual(
      expect.arrayContaining([
        { id: orphan.id, reason: "unknown_patient", retryable: true },
        { id: stranger.id, reason: "unknown_staff", retryable: false },
      ]),
    );
  });

  it("cannot write into another facility's records", async () => {
    const a = await setup();
    const b = await setup();
    const p = patient(a.nurse.id);
    await pushChanges(db, a.ctx, { ...emptyPush(), patients: [p] });
    const res = await pushChanges(db, b.ctx, { ...emptyPush(), patients: [{ ...p, updatedBy: b.nurse.id, givenName: "Hacked", updatedAt: new Date(Date.now() + 1000).toISOString() }] });
    expect(res.rejected[0]).toMatchObject({ id: p.id, reason: "other_facility" });
    expect((await db.patient.findUniqueOrThrow({ where: { id: p.id } })).givenName).toBe("Marie");
    // And B's pull never contains A's patient.
    const pull = await pullChanges(db, b.ctx.facilityId, null);
    expect(pull.changes.patients).toEqual([]);
  });

  it("resolves patient edits by last-write-wins", async () => {
    const { nurse, doctor, ctx } = await setup();
    const base = patient(nurse.id);
    await pushChanges(db, ctx, { ...emptyPush(), patients: [base] });
    const t1 = new Date(Date.parse(base.updatedAt) + 60_000).toISOString();
    const t0 = new Date(Date.parse(base.updatedAt) + 30_000).toISOString();
    await pushChanges(db, ctx, { ...emptyPush(), patients: [{ ...base, bed: "9", updatedAt: t1, updatedBy: doctor.id }] });
    // An older edit arriving late (device was offline) does not overwrite the newer one, but is still accepted.
    const late = await pushChanges(db, ctx, { ...emptyPush(), patients: [{ ...base, bed: "5", updatedAt: t0 }] });
    expect(late.accepted).toEqual([base.id]);
    expect((await db.patient.findUniqueOrThrow({ where: { id: base.id } })).bed).toBe("9");
  });

  it("re-sends the newer copy to a device whose older edit lost", async () => {
    const { nurse, ctx } = await setup();
    const base = patient(nurse.id);
    await pushChanges(db, ctx, { ...emptyPush(), patients: [base] });
    const newer = new Date(Date.parse(base.updatedAt) + 60_000).toISOString();
    await pushChanges(db, ctx, { ...emptyPush(), patients: [{ ...base, bed: "9", updatedAt: newer }] });
    const cursor = (await pullChanges(db, ctx.facilityId, null)).cursor;
    // A device past that cursor sends an older edit; the server keeps "9" but moves the row
    // forward so the device pulls it back instead of keeping its own stale copy forever.
    await pushChanges(db, ctx, { ...emptyPush(), patients: [{ ...base, bed: "5" }] });
    const next = await pullChanges(db, ctx.facilityId, cursor);
    expect(next.changes.patients.map((p) => p.bed)).toEqual(["9"]);
  });

  it("does not let a device clock in the future win every later edit", async () => {
    const { nurse, ctx } = await setup();
    const base = patient(nurse.id);
    const farFuture = new Date(Date.now() + 365 * 86_400_000).toISOString();
    await pushChanges(db, ctx, { ...emptyPush(), patients: [{ ...base, bed: "future", updatedAt: farFuture }] });
    const stored = await db.patient.findUniqueOrThrow({ where: { id: base.id } });
    expect(stored.updatedAt.getTime()).toBeLessThan(Date.now() + 10 * 60_000);
    // An honest edit made 10 minutes later wins.
    await pushChanges(db, ctx, { ...emptyPush(), patients: [{ ...base, bed: "honest", updatedAt: new Date(Date.now() + 10 * 60_000).toISOString() }] });
    expect((await db.patient.findUniqueOrThrow({ where: { id: base.id } })).bed).toBe("honest");
  });

  it("pages pulls by cursor without skipping or repeating rows", async () => {
    const { nurse, ctx } = await setup();
    const patients = Array.from({ length: 7 }, () => patient(nurse.id));
    await pushChanges(db, ctx, { ...emptyPush(), patients });
    const obs = patients.flatMap((p) => [observation(p.id, nurse.id), observation(p.id, nurse.id)]);
    await pushChanges(db, ctx, { ...emptyPush(), observations: obs });

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    for (;;) {
      const page = await pullChanges(db, ctx.facilityId, cursor, 4);
      seen.push(...page.changes.patients.map((p) => p.id), ...page.changes.observations.map((o) => o.id));
      cursor = page.cursor;
      pages++;
      if (!page.hasMore) break;
    }
    expect(pages).toBe(6); // 21 rows / 4 per page
    expect(new Set(seen).size).toBe(21);
    expect(seen).toHaveLength(21);
    // Nothing new → empty page, same cursor.
    const empty = await pullChanges(db, ctx.facilityId, cursor);
    expect(empty.changes.observations).toEqual([]);
    expect(empty.cursor).toBe(cursor);
    // An edit moves the row to the end of the stream so other devices receive it.
    await pushChanges(db, ctx, { ...emptyPush(), patients: [{ ...patients[0]!, bed: "12", updatedAt: new Date(Date.now() + 5000).toISOString() }] });
    const next = await pullChanges(db, ctx.facilityId, cursor);
    expect(next.changes.patients.map((p) => p.bed)).toEqual(["12"]);
  });

  it("never lets a pull skip a row from a slow concurrent write", async () => {
    const { nurse, ctx } = await setup();
    const p = patient(nurse.id);
    await pushChanges(db, ctx, { ...emptyPush(), patients: [p] });
    const first = await pullChanges(db, ctx.facilityId, null);

    // A slow writer holds the facility lock with an uncommitted row...
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slowObs = observation(p.id, nurse.id);
    const slow = withFacilityLock(db, ctx.facilityId, async (tx) => {
      await tx.observation.create({
        data: { ...slowObs, facilityId: ctx.facilityId, recordedAt: new Date(slowObs.recordedAt), mewsTotal: 0, mewsLevel: "low", mewsComplete: true },
      });
      await gate;
    });
    await new Promise((r) => setTimeout(r, 100));
    // ...a fast writer must wait for it (same facility lock)...
    const fastObs = observation(p.id, nurse.id);
    const fast = pushChanges(db, ctx, { ...emptyPush(), observations: [fastObs] });
    await new Promise((r) => setTimeout(r, 100));
    // ...so a pull right now sees neither, and its cursor stays put.
    const mid = await pullChanges(db, ctx.facilityId, first.cursor);
    expect(mid.changes.observations).toEqual([]);
    release();
    await slow;
    await fast;
    const after = await pullChanges(db, ctx.facilityId, mid.cursor);
    expect(after.changes.observations.map((o) => o.id).sort()).toEqual([slowObs.id, fastObs.id].sort());
  });

  it("records which instrument and whether the wristband was scanned, ignoring unknown instruments", async () => {
    const { nurse, ctx } = await setup();
    const oxi = await db.equipment.create({ data: { id: randomUUID(), facilityId: ctx.facilityId, code: "OXI-01", name: "Oximeter 1", kind: "oximeter", updatedAt: new Date() } });
    const p = patient(nurse.id);
    await pushChanges(db, ctx, { ...emptyPush(), patients: [p] });
    const o = observation(p.id, nurse.id, { patientScanned: true, equipment: { spo2: oxi.id, hr: oxi.id, tempC: randomUUID() } });
    await pushChanges(db, ctx, { ...emptyPush(), observations: [o] });
    const stored = await db.observation.findUniqueOrThrow({ where: { id: o.id } });
    expect(stored.patientScanned).toBe(true);
    expect(stored.equipment).toEqual({ spo2: oxi.id, hr: oxi.id });
    const pulled = await pullChanges(db, ctx.facilityId, null);
    expect(pulled.changes.equipment.map((e) => e.code)).toEqual(["OXI-01"]);
    expect(pulled.changes.observations[0]).toMatchObject({ patientScanned: true, equipment: { spo2: oxi.id } });
  });

  it("includes the facility's MEWS rules in every pull", async () => {
    const { facility, ctx } = await setup();
    await db.facility.update({ where: { id: facility.id }, data: { mewsConfig: { custom: true } } });
    const res = await pullChanges(db, ctx.facilityId, null);
    expect(res.facility.mewsConfig).toEqual({ custom: true });
    expect(res.staff.length).toBe(2);
  });
});

suite("cabinet door sensor", () => {
  let db: Db;
  beforeAll(() => {
    db = testDb();
  });
  afterAll(() => db.$disconnect());

  it("records buffered events in order and tracks door state", async () => {
    const { facility } = await makeFacility(db);
    const { id, token } = await createCabinet(db, facility.id, "Pharmacy cabinet", "Sal A");
    const res = await recordCabinetEvents(db, token, {
      events: [
        { type: "door_close", agoMs: 1_000 },
        { type: "door_open", agoMs: 60_000 },
        { type: "heartbeat", agoMs: 0 },
      ],
    });
    expect(res).toEqual({ stored: 2, doorOpen: false });
    const events = await db.cabinetEvent.findMany({ where: { cabinetId: id }, orderBy: { at: "asc" } });
    expect(events.map((e) => e.type)).toEqual(["door_open", "door_close"]);
    await expect(recordCabinetEvents(db, "wrong", { events: [{ type: "heartbeat", agoMs: 0 }] })).rejects.toBeInstanceOf(HttpError);
  });
});

suite("registration and visits", () => {
  let db: Db;
  beforeAll(() => {
    db = testDb();
  });
  afterAll(() => db.$disconnect());

  const visit = (patientId: string, by: string, over: Record<string, unknown> = {}) => {
    const t = now();
    return {
      id: randomUUID(), patientId, kind: "outpatient" as const, service: "Konsiltasyon jeneral", status: "waiting" as const,
      scheduledFor: null, arrivedAt: t, endedAt: null, triageColor: null, chiefComplaint: "Lafyèv", assignedTo: null, note: null,
      createdAt: t, createdBy: by, updatedAt: t, updatedBy: by, ...over,
    };
  };

  it("stores full identity and issues patient numbers in the facility's series, never twice", async () => {
    const { facility, nurse } = await makeFacility(db, "Hôpital Universitaire de Lamesine");
    const ctx = { facilityId: facility.id, deviceId: randomUUID() };
    const a = patient(nurse.id, { ward: "", otherNames: "Marie Joseph", phone: "+509 3712 4455", motherName: "Rose", commune: "Mirebalais", birthDatePrecision: "year" });
    const b = patient(nurse.id, { ward: "" });
    // Two tablets push at the same time.
    await Promise.all([pushChanges(db, ctx, { ...emptyPush(), patients: [a] }), pushChanges(db, { ...ctx, deviceId: randomUUID() }, { ...emptyPush(), patients: [b] })]);
    const rows = await db.patient.findMany({ where: { facilityId: facility.id }, orderBy: { number: "asc" } });
    expect(rows.map((r) => r.number)).toEqual(["HUL-000001", "HUL-000002"]);
    expect(rows.find((r) => r.id === a.id)).toMatchObject({ otherNames: "Marie Joseph", phone: "+509 3712 4455", commune: "Mirebalais" });

    // A device edit never changes or clears the number.
    const numberA = rows.find((r) => r.id === a.id)!.number;
    await pushChanges(db, ctx, { ...emptyPush(), patients: [{ ...a, number: "HACKED", bed: "3", updatedAt: new Date(Date.now() + 1000).toISOString() }] });
    expect((await db.patient.findUniqueOrThrow({ where: { id: a.id } })).number).toBe(numberA);

    // The number reaches every device.
    const pulled = await pullChanges(db, facility.id, null);
    expect(pulled.changes.patients.find((p) => p.id === a.id)?.number).toBe(numberA);
  });

  it("syncs visits with last-write-wins and links triage vitals to the visit", async () => {
    const { facility, nurse } = await makeFacility(db);
    const ctx = { facilityId: facility.id, deviceId: randomUUID() };
    const p = patient(nurse.id, { ward: "" });
    const v = visit(p.id, nurse.id);
    // Visit arrives before its patient: retry later.
    const early = await pushChanges(db, ctx, { ...emptyPush(), visits: [v] });
    expect(early.rejected).toEqual([{ id: v.id, reason: "unknown_patient", retryable: true }]);

    const o = { ...observation(p.id, nurse.id), visitId: v.id };
    const res = await pushChanges(db, ctx, { ...emptyPush(), patients: [p], visits: [v], observations: [o] });
    expect(res.rejected).toEqual([]);
    expect((await db.observation.findUniqueOrThrow({ where: { id: o.id } })).visitId).toBe(v.id);

    // Triage on one tablet, an older edit from another tablet loses.
    const later = new Date(Date.now() + 2000).toISOString();
    await pushChanges(db, ctx, { ...emptyPush(), visits: [{ ...v, status: "triaged", triageColor: "orange", updatedAt: later }] });
    await pushChanges(db, ctx, { ...emptyPush(), visits: [{ ...v, status: "left", updatedAt: v.updatedAt }] });
    expect(await db.visit.findUniqueOrThrow({ where: { id: v.id } })).toMatchObject({ status: "triaged", triageColor: "orange" });

    const pulled = await pullChanges(db, facility.id, null);
    expect(pulled.changes.visits).toHaveLength(1);
    expect(pulled.changes.visits[0]).toMatchObject({ id: v.id, status: "triaged", chiefComplaint: "Lafyèv" });
    expect(pulled.changes.observations[0]?.visitId).toBe(v.id);
  });

  it("refuses a visit for another facility's patient and drops a foreign visit link", async () => {
    const one = await makeFacility(db);
    const two = await makeFacility(db);
    const p = patient(one.nurse.id, { ward: "" });
    await pushChanges(db, { facilityId: one.facility.id, deviceId: randomUUID() }, { ...emptyPush(), patients: [p] });
    const v = visit(p.id, two.nurse.id);
    const res = await pushChanges(db, { facilityId: two.facility.id, deviceId: randomUUID() }, { ...emptyPush(), visits: [v] });
    expect(res.rejected[0]?.reason).toBe("unknown_patient");

    const own = visit(p.id, one.nurse.id);
    await pushChanges(db, { facilityId: one.facility.id, deviceId: randomUUID() }, { ...emptyPush(), visits: [own] });
    const p2 = patient(one.nurse.id, { ward: "" });
    const o = { ...observation(p2.id, one.nurse.id), visitId: own.id }; // visit of a different patient
    await pushChanges(db, { facilityId: one.facility.id, deviceId: randomUUID() }, { ...emptyPush(), patients: [p2], observations: [o] });
    expect((await db.observation.findUniqueOrThrow({ where: { id: o.id } })).visitId).toBeNull();
  });
});

suite("billing", () => {
  let db: Db;
  beforeAll(() => {
    db = testDb();
  });
  afterAll(() => db.$disconnect());

  const charge = (patientId: string, by: string, over: Record<string, unknown> = {}) => ({
    id: randomUUID(), patientId, visitId: null, priceId: null, itemId: null, code: "CONS-GEN", description: "Konsiltasyon jeneral",
    quantity: 1, unitPrice: 50000, amount: 50000, source: "checkin" as const, voidsId: null, reason: null, createdAt: now(), createdBy: by, ...over,
  });
  const payment = (patientId: string, by: string, over: Record<string, unknown> = {}) => ({
    id: randomUUID(), patientId, visitId: null, amount: 50000, method: "cash" as const, reference: null, receiptNo: "R-TEST-00001",
    voidsId: null, reason: null, createdAt: now(), createdBy: by, ...over,
  });

  it("stores charges, payments and closings once, and sends them and the price list to every tablet", async () => {
    const { facility, nurse } = await makeFacility(db);
    const ctx = { facilityId: facility.id, deviceId: randomUUID() };
    const price = await db.servicePrice.create({ data: { id: randomUUID(), facilityId: facility.id, code: "CONS-GEN", name: "Konsiltasyon jeneral", category: "consultation", price: 50000, updatedAt: new Date() } });
    const p = patient(nurse.id, { ward: "" });
    const c = charge(p.id, nurse.id, { priceId: price.id });
    const pay = payment(p.id, nurse.id, { amount: 20000, method: "moncash", reference: "MC-778899" });
    const closing = { id: randomUUID(), from: now(), to: now(), expected: { cash: 0, moncash: 20000 }, countedCash: 0, note: null, createdAt: now(), createdBy: nurse.id };
    const body = { ...emptyPush(), patients: [p], charges: [c], payments: [pay], closings: [closing] };
    expect((await pushChanges(db, ctx, body)).rejected).toEqual([]);
    // Sent twice (lost reply): still stored once.
    expect((await pushChanges(db, ctx, body)).rejected).toEqual([]);
    expect(await db.charge.count({ where: { facilityId: facility.id } })).toBe(1);
    expect(await db.payment.count({ where: { facilityId: facility.id } })).toBe(1);

    const pulled = await pullChanges(db, facility.id, null);
    expect(pulled.changes.prices?.[0]).toMatchObject({ code: "CONS-GEN", price: 50000 });
    expect(pulled.changes.charges?.[0]).toMatchObject({ id: c.id, amount: 50000 });
    expect(pulled.changes.payments?.[0]).toMatchObject({ id: pay.id, reference: "MC-778899" });
    expect(pulled.changes.closings?.[0]).toMatchObject({ id: closing.id, expected: { moncash: 20000 } });
  });

  it("cancels a line only once, for its exact amount, with a reason", async () => {
    const { facility, nurse } = await makeFacility(db);
    const ctx = { facilityId: facility.id, deviceId: randomUUID() };
    const p = patient(nurse.id, { ward: "" });
    const c = charge(p.id, nurse.id);
    const voidLine = (over: Record<string, unknown>) => charge(p.id, nurse.id, { quantity: -1, amount: -50000, voidsId: c.id, reason: "Erè", ...over });

    // The cancellation arrives before the line it cancels: try again later.
    const early = voidLine({});
    expect((await pushChanges(db, ctx, { ...emptyPush(), patients: [p], charges: [early] })).rejected).toEqual([{ id: early.id, reason: "unknown_charge", retryable: true }]);

    const noReason = voidLine({ reason: null });
    const wrongAmount = voidLine({ amount: -10000 });
    const res = await pushChanges(db, ctx, { ...emptyPush(), charges: [early, c, noReason, wrongAmount] });
    expect(res.rejected.map((r) => [r.id, r.reason])).toEqual([
      [noReason.id, "bad_void"],
      [wrongAmount.id, "bad_void"],
    ]);
    const twice = voidLine({});
    expect((await pushChanges(db, ctx, { ...emptyPush(), charges: [twice] })).rejected[0]?.reason).toBe("bad_void");
    const lines = await db.charge.findMany({ where: { patientId: p.id } });
    expect(lines.reduce((s, l) => s + l.amount, 0)).toBe(0);
  });

  it("refuses arithmetic that does not add up, waivers without a reason, and mobile money without a number", async () => {
    const { facility, nurse } = await makeFacility(db);
    const ctx = { facilityId: facility.id, deviceId: randomUUID() };
    const p = patient(nurse.id, { ward: "" });
    const badSum = charge(p.id, nurse.id, { quantity: 2, unitPrice: 2500, amount: 9999 });
    const waiver = payment(p.id, nurse.id, { method: "waiver" });
    const mc = payment(p.id, nurse.id, { method: "moncash" });
    const zero = payment(p.id, nurse.id, { amount: 0 });
    const res = await pushChanges(db, ctx, { ...emptyPush(), patients: [p], charges: [badSum], payments: [waiver, mc, zero] });
    expect(res.rejected.map((r) => r.reason)).toEqual(["invalid", "invalid", "invalid", "invalid"]);
    expect(res.rejected.every((r) => !r.retryable)).toBe(true);
  });

  it("keeps money records inside their facility", async () => {
    const one = await makeFacility(db);
    const two = await makeFacility(db);
    const p = patient(one.nurse.id, { ward: "" });
    await pushChanges(db, { facilityId: one.facility.id, deviceId: randomUUID() }, { ...emptyPush(), patients: [p] });
    const res = await pushChanges(db, { facilityId: two.facility.id, deviceId: randomUUID() }, { ...emptyPush(), charges: [charge(p.id, two.nurse.id)], payments: [payment(p.id, two.nurse.id)] });
    expect(res.rejected.map((r) => r.reason)).toEqual(["unknown_patient", "unknown_patient"]);
  });

  it("a device edit of an item never changes its price", async () => {
    const { facility, nurse } = await makeFacility(db);
    const ctx = { facilityId: facility.id, deviceId: randomUUID() };
    const item = await db.item.create({ data: { id: randomUUID(), facilityId: facility.id, code: "AMOX", nameHt: "Amoksisilin", nameFr: "Amoxicilline", unit: "kapsil", price: 2500, updatedAt: new Date(Date.now() - 60_000) } });
    await pushChanges(db, ctx, { ...emptyPush(), items: [{ id: item.id, code: "AMOX", nameHt: "Amoksisilin 500", nameFr: "Amoxicilline 500", unit: "kapsil", category: null, minStock: 10, active: true, price: 1, updatedAt: now() }] });
    expect(await db.item.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ nameHt: "Amoksisilin 500", price: 2500 });
    void nurse;
  });
});

suite("consultation", () => {
  let db: Db;
  beforeAll(() => {
    db = testDb();
  });
  afterAll(() => db.$disconnect());
  const t = () => new Date().toISOString();

  it("accepts a doctor's note and diagnoses, refuses them from a nurse, and lets anyone clinical record an allergy", async () => {
    const { facility, nurse, doctor } = await makeFacility(db);
    const ctx = { facilityId: facility.id, deviceId: randomUUID() };
    const p = patient(nurse.id, { ward: "" });
    await pushChanges(db, ctx, { patients: [p] });
    const note = { id: randomUUID(), patientId: p.id, kind: "consultation" as const, history: "Lafyèv 3 jou", exam: "T 39", assessment: "Malarya?", plan: "TDR", createdAt: t(), createdBy: doctor.id };
    const dx = { id: randomUUID(), patientId: p.id, code: "b54", label: "Malarya", primary: true, certainty: "suspected" as const, createdAt: t(), createdBy: doctor.id };
    const nurseNote = { ...note, id: randomUUID(), createdBy: nurse.id };
    const nurseDx = { ...dx, id: randomUUID(), createdBy: nurse.id };
    const nursingNote = { ...note, id: randomUUID(), kind: "nursing" as const, createdBy: nurse.id };
    const allergy = { id: randomUUID(), patientId: p.id, substance: "Penisilin", severity: "severe" as const, createdAt: t(), createdBy: nurse.id };
    const res = await pushChanges(db, ctx, { notes: [note, nurseNote, nursingNote], diagnoses: [dx, nurseDx], allergies: [allergy] });
    expect(res.rejected.map((r) => [r.id, r.reason])).toEqual([
      [nurseNote.id, "not_allowed"],
      [nurseDx.id, "not_allowed"],
    ]);
    expect((await db.diagnosis.findUniqueOrThrow({ where: { id: dx.id } })).code).toBe("B54");

    const pulled = await pullChanges(db, facility.id, null);
    expect(pulled.changes.notes?.map((n) => n.id).sort()).toEqual([note.id, nursingNote.id].sort());
    expect(pulled.changes.diagnoses?.[0]).toMatchObject({ code: "B54", certainty: "suspected", primary: true });
    expect(pulled.changes.allergies?.[0]).toMatchObject({ substance: "Penisilin", severity: "severe" });
  });

  it("removes a diagnosis only by pointing at one of the same patient", async () => {
    const { facility, nurse, doctor } = await makeFacility(db);
    const ctx = { facilityId: facility.id, deviceId: randomUUID() };
    const a = patient(nurse.id, { ward: "" });
    const b = patient(nurse.id, { ward: "" });
    const dx = { id: randomUUID(), patientId: a.id, code: "I10", label: "Tansyon wo", certainty: "confirmed" as const, chronic: true, createdAt: t(), createdBy: doctor.id };
    await pushChanges(db, ctx, { patients: [a, b], diagnoses: [dx] });
    const wrongPatient = { ...dx, id: randomUUID(), patientId: b.id, removed: true, supersedesId: dx.id };
    const noTarget = { ...dx, id: randomUUID(), removed: true, supersedesId: null };
    const ok = { ...dx, id: randomUUID(), removed: true, supersedesId: dx.id };
    const later = { ...dx, id: randomUUID(), removed: true, supersedesId: randomUUID() };
    const res = await pushChanges(db, ctx, { diagnoses: [wrongPatient, noTarget, ok, later] });
    expect(res.rejected.map((r) => [r.id, r.reason, r.retryable])).toEqual([
      [noTarget.id, "invalid", false],
      [wrongPatient.id, "invalid", false],
      [later.id, "unknown_observation", true],
    ]);
    // A second tablet removing the same diagnosis while offline: refused.
    const twice = { ...dx, id: randomUUID(), removed: true, supersedesId: dx.id };
    expect((await pushChanges(db, ctx, { diagnoses: [twice] })).rejected[0]?.reason).toBe("invalid");
  });
});

suite("prescriptions", () => {
  let db: Db;
  beforeAll(() => {
    db = testDb();
  });
  afterAll(() => db.$disconnect());
  const t = () => new Date().toISOString();

  it("accepts prescriptions only from doctors, links dispenses to them, and lets the latest edit win", async () => {
    const { facility, nurse, doctor } = await makeFacility(db);
    const ctx = { facilityId: facility.id, deviceId: randomUUID() };
    const p = patient(nurse.id, { ward: "" });
    const item = await db.item.create({ data: { id: randomUUID(), facilityId: facility.id, code: "PARA", nameHt: "Parasetamòl", nameFr: "Paracétamol", unit: "konprime", updatedAt: new Date() } });
    const rx = {
      id: randomUUID(), patientId: p.id, itemId: item.id, drug: "Parasetamòl 500 mg", dose: "1", route: "po" as const, frequency: "tid" as const,
      durationDays: 5, quantity: 15, createdAt: t(), createdBy: doctor.id, updatedAt: t(), updatedBy: doctor.id,
    };
    const byNurse = { ...rx, id: randomUUID(), createdBy: nurse.id, updatedBy: nurse.id };
    const give = { id: randomUUID(), itemId: item.id, type: "dispense" as const, quantity: 15, patientId: p.id, prescriptionId: rx.id, at: t(), by: nurse.id };
    const wrongPatient = { ...give, id: randomUUID(), patientId: randomUUID() };
    const res = await pushChanges(db, ctx, { patients: [p], prescriptions: [rx, byNurse], movements: [give, wrongPatient] });
    expect(res.rejected.map((r) => [r.id, r.reason])).toEqual([[byNurse.id, "not_allowed"]]);
    expect((await db.stockMovement.findUniqueOrThrow({ where: { id: give.id } })).prescriptionId).toBe(rx.id);
    expect((await db.stockMovement.findUniqueOrThrow({ where: { id: wrongPatient.id } })).prescriptionId).toBeNull();

    // The doctor cancels later; an older copy from another tablet does not undo it.
    const later = new Date(Date.now() + 2000).toISOString();
    await pushChanges(db, ctx, { prescriptions: [{ ...rx, cancelledAt: later, cancelReason: "Pa bezwen", updatedAt: later }] });
    await pushChanges(db, ctx, { prescriptions: [rx] });
    expect((await db.prescription.findUniqueOrThrow({ where: { id: rx.id } })).cancelReason).toBe("Pa bezwen");
    // A nurse cannot cancel it either.
    const res2 = await pushChanges(db, ctx, { prescriptions: [{ ...rx, cancelledAt: null, updatedAt: new Date(Date.now() + 5000).toISOString(), updatedBy: nurse.id }] });
    expect(res2.rejected[0]?.reason).toBe("not_allowed");

    const pulled = await pullChanges(db, facility.id, null);
    expect(pulled.changes.prescriptions?.[0]).toMatchObject({ id: rx.id, quantity: 15, frequency: "tid" });
    expect(pulled.changes.movements.find((m) => m.id === give.id)?.prescriptionId).toBe(rx.id);
  });
});

suite("surveillance", () => {
  let db: Db;
  beforeAll(() => {
    db = testDb();
  });
  afterAll(() => db.$disconnect());
  const t = () => new Date().toISOString();

  it("opens cases from clinicians, keeps steps on their own case, and lets only doctors or the focal point report and close", async () => {
    const { facility, nurse, doctor } = await makeFacility(db);
    const cashier = await db.staff.create({ data: { facilityId: facility.id, name: "Kès", role: "cashier", pinHash: "x" } });
    const focal = await db.staff.create({ data: { facilityId: facility.id, name: "Fokal", role: "focal", pinHash: "x" } });
    const ctx = { facilityId: facility.id, deviceId: randomUUID() };
    const p = patient(nurse.id, { ward: "" });
    const other = patient(nurse.id, { ward: "" });
    const caseId = randomUUID();
    const opened = { id: randomUUID(), caseId, patientId: p.id, kind: "opened" as const, trigger: "a00.9", label: "Kolera", createdAt: t(), createdBy: doctor.id };
    // Steps can arrive in the same batch before their "opened".
    const declared = { id: randomUUID(), caseId, patientId: p.id, kind: "declared" as const, createdAt: t(), createdBy: doctor.id };
    const byCashier = { ...opened, id: randomUUID(), caseId: randomUUID(), createdBy: cashier.id };
    const reopen = { ...opened, id: randomUUID() };
    const wrongPatient = { ...declared, id: randomUUID(), patientId: other.id };
    const orphan = { ...declared, id: randomUUID(), caseId: randomUUID() };
    const nurseReports = { ...declared, id: randomUUID(), kind: "mspp_notified" as const, createdBy: nurse.id };
    const focalReports = { ...declared, id: randomUUID(), kind: "mspp_notified" as const, createdBy: focal.id, note: "Rele DSO" };
    const res = await pushChanges(db, ctx, { patients: [p, other], surveillance: [declared, opened, byCashier, reopen, wrongPatient, orphan, nurseReports, focalReports] });
    expect(new Map(res.rejected.map((r) => [r.id, [r.reason, r.retryable]]))).toEqual(
      new Map([
        [byCashier.id, ["not_allowed", false]],
        [reopen.id, ["invalid", false]],
        [wrongPatient.id, ["invalid", false]],
        [orphan.id, ["unknown_observation", true]],
        [nurseReports.id, ["not_allowed", false]],
      ]),
    );
    expect((await db.surveillanceEvent.findUniqueOrThrow({ where: { id: opened.id } })).trigger).toBe("A00.9");
    const sign = { ...opened, id: randomUUID(), caseId: randomUUID(), trigger: "syn:fever_rash" };
    await pushChanges(db, ctx, { surveillance: [sign] });
    expect((await db.surveillanceEvent.findUniqueOrThrow({ where: { id: sign.id } })).trigger).toBe("syn:fever_rash");
    const pulled = await pullChanges(db, facility.id, null);
    expect(pulled.changes.surveillance?.map((e) => e.kind).sort()).toEqual(["declared", "mspp_notified", "opened", "opened"]);
  });
});

suite("lab", () => {
  let db: Db;
  beforeAll(() => {
    db = testDb();
  });
  afterAll(() => db.$disconnect());
  const t = (ms = 0) => new Date(Date.now() + ms).toISOString();

  it("takes orders from doctors and nurses, results from the lab, and works out the flag itself", async () => {
    const { facility, nurse, doctor } = await makeFacility(db);
    const lab = await db.staff.create({ data: { facilityId: facility.id, name: "Lab", role: "lab", pinHash: "x" } });
    const cashier = await db.staff.create({ data: { facilityId: facility.id, name: "Kès", role: "cashier", pinHash: "x" } });
    const ctx = { facilityId: facility.id, deviceId: randomUUID() };
    const p = patient(nurse.id, { ward: "", sex: "F" });
    const order = { id: randomUUID(), patientId: p.id, testCode: "lab-hb", label: "Emoglobin", urgent: true, createdAt: t(), createdBy: doctor.id, updatedAt: t(), updatedBy: doctor.id };
    const byLab = { ...order, id: randomUUID(), createdBy: lab.id, updatedBy: lab.id };
    // The tablet says "normal"; 6.1 g/dL is critically low.
    const result = { id: randomUUID(), orderId: order.id, patientId: p.id, value: "6,1", flag: "normal" as const, createdAt: t(), createdBy: lab.id };
    const byCashier = { ...result, id: randomUUID(), createdBy: cashier.id };
    const orphan = { ...result, id: randomUUID(), orderId: randomUUID() };
    const res = await pushChanges(db, ctx, { patients: [p], labOrders: [order, byLab], labResults: [result, byCashier, orphan] });
    expect(new Map(res.rejected.map((r) => [r.id, r.reason]))).toEqual(
      new Map([
        [byLab.id, "not_allowed"],
        [byCashier.id, "not_allowed"],
        [orphan.id, "unknown_observation"],
      ]),
    );
    expect(await db.labResult.findUniqueOrThrow({ where: { id: result.id } })).toMatchObject({ flag: "critical_low", unit: "g/dL" });
    expect((await db.labOrder.findUniqueOrThrow({ where: { id: order.id } })).testCode).toBe("LAB-HB");

    // The lab marks the sample taken (a later edit wins); a correction replaces the result once.
    await pushChanges(db, ctx, { labOrders: [{ ...order, collectedAt: t(1000), collectedBy: lab.id, updatedAt: t(1000), updatedBy: lab.id }] });
    expect((await db.labOrder.findUniqueOrThrow({ where: { id: order.id } })).collectedBy).toBe(lab.id);
    const fix = { ...result, id: randomUUID(), value: "11.1", supersedesId: result.id };
    const fixAgain = { ...fix, id: randomUUID(), value: "11.2" };
    const res2 = await pushChanges(db, ctx, { labResults: [fix] });
    expect(res2.rejected).toEqual([]);
    expect((await pushChanges(db, ctx, { labResults: [fixAgain] })).rejected[0]?.reason).toBe("invalid");
    expect((await db.labResult.findUniqueOrThrow({ where: { id: fix.id } })).flag).toBe("low");

    const pulled = await pullChanges(db, facility.id, null);
    expect(pulled.changes.labOrders?.[0]).toMatchObject({ id: order.id, urgent: true });
    expect(pulled.changes.labResults?.map((r) => r.flag).sort()).toEqual(["critical_low", "low"]);
  });
});

suite("inpatient", () => {
  let db: Db;
  beforeAll(() => {
    db = testDb();
  });
  afterAll(() => db.$disconnect());
  const t = (ms = 0) => new Date(Date.now() + ms).toISOString();

  it("doctors admit and discharge, nurses move beds and chart doses", async () => {
    const { facility, nurse, doctor } = await makeFacility(db);
    const ctx = { facilityId: facility.id, deviceId: randomUUID() };
    const p = patient(nurse.id, { ward: "" });
    const adm = { id: randomUUID(), patientId: p.id, ward: "Medsin", bed: "3", reason: "Malarya grav", status: "admitted" as const, admittedAt: t(), admittedBy: doctor.id, updatedAt: t(), updatedBy: doctor.id };
    const byNurse = { ...adm, id: randomUUID(), admittedBy: nurse.id, updatedBy: nurse.id };
    const rx = { id: randomUUID(), patientId: p.id, itemId: null, drug: "Atesunat IV", dose: "2.4 mg/kg", route: "iv" as const, frequency: "bid" as const, durationDays: 3, quantity: 0, createdAt: t(), createdBy: doctor.id, updatedAt: t(), updatedBy: doctor.id };
    const dose = { id: randomUUID(), prescriptionId: rx.id, patientId: p.id, scheduledFor: t(), status: "given" as const, createdAt: t(), createdBy: nurse.id };
    const orphanDose = { ...dose, id: randomUUID(), prescriptionId: randomUUID() };
    const res = await pushChanges(db, ctx, { patients: [p], admissions: [adm, byNurse], prescriptions: [rx], medAdmins: [dose, orphanDose] });
    expect(new Map(res.rejected.map((r) => [r.id, r.reason]))).toEqual(new Map([[byNurse.id, "not_allowed"], [orphanDose.id, "unknown_observation"]]));

    // A nurse moves the bed, but cannot discharge.
    const moved = { ...adm, bed: "7", updatedAt: t(1000), updatedBy: nurse.id };
    expect((await pushChanges(db, ctx, { admissions: [moved] })).rejected).toEqual([]);
    const nurseDischarge = { ...moved, status: "discharged" as const, dischargedAt: t(2000), dischargedBy: nurse.id, updatedAt: t(2000), updatedBy: nurse.id };
    expect((await pushChanges(db, ctx, { admissions: [nurseDischarge] })).rejected[0]?.reason).toBe("not_allowed");
    const referred = { ...moved, status: "referred" as const, referTo: "HUEH", referUrgency: "urgent" as const, dischargedAt: t(3000), dischargedBy: doctor.id, updatedAt: t(3000), updatedBy: doctor.id };
    expect((await pushChanges(db, ctx, { admissions: [referred] })).rejected).toEqual([]);
    expect(await db.admission.findUniqueOrThrow({ where: { id: adm.id } })).toMatchObject({ status: "referred", bed: "7", referTo: "HUEH" });
    const pulled = await pullChanges(db, facility.id, null);
    expect(pulled.changes.admissions?.[0]?.status).toBe("referred");
    expect(pulled.changes.medAdmins?.map((m) => m.status)).toEqual(["given"]);
  });
});

suite("death and legal", () => {
  let db: Db;
  beforeAll(() => {
    db = testDb();
  });
  afterAll(() => db.$disconnect());
  const t = (ms = 0) => new Date(Date.now() + ms).toISOString();

  it("only doctors confirm deaths; a body from an unnatural death needs clearance, and leaves once to a named person", async () => {
    const { facility, nurse, doctor } = await makeFacility(db);
    const ctx = { facilityId: facility.id, deviceId: randomUUID() };
    const p = patient(nurse.id, { ward: "" });
    const death = { id: randomUUID(), patientId: p.id, diedAt: t(), place: "emergency" as const, causeImmediate: "Choc emorajik", manner: "homicide" as const, confirmedAt: t(), confirmedBy: doctor.id, updatedAt: t(), updatedBy: doctor.id };
    const byNurse = { ...death, id: randomUUID(), confirmedBy: nurse.id, updatedBy: nurse.id };
    const ev = (kind: string, over: object = {}) => ({ id: randomUUID(), caseId: death.id, patientId: p.id, kind, createdAt: t(), createdBy: nurse.id, ...over }) as never;
    const family = ev("family_notified", { personName: "Mari" });
    const early = ev("body_released", { personName: "Mari", createdAt: t(10) });
    const res = await pushChanges(db, ctx, { patients: [p], deaths: [death, byNurse], legalEvents: [family, early] });
    expect(new Map(res.rejected.map((r) => [r.id, r.reason]))).toEqual(new Map([[byNurse.id, "not_allowed"], [(early as { id: string }).id, "invalid"]]));

    const clearanceByNurse = ev("authority_clearance", { createdAt: t(20) });
    const clearance = ev("authority_clearance", { createdBy: doctor.id, reference: "Juj de pè, PV 123", createdAt: t(30) });
    const noName = ev("body_released", { createdAt: t(40) });
    const release = ev("body_released", { personName: "Mari Jozef", personId: "CIN 123", createdAt: t(50) });
    const again = ev("body_released", { personName: "Lòt moun", createdAt: t(60) });
    const res2 = await pushChanges(db, ctx, { legalEvents: [clearanceByNurse, clearance, noName, release, again] });
    expect(new Map(res2.rejected.map((r) => [r.id, r.reason]))).toEqual(
      new Map([
        [(clearanceByNurse as { id: string }).id, "not_allowed"],
        [(noName as { id: string }).id, "invalid"],
        [(again as { id: string }).id, "invalid"],
      ]),
    );

    // Custody case with a restraint check; a check for an unknown case waits.
    const custody = { id: randomUUID(), patientId: p.id, type: "custody" as const, restricted: true, injuries: [], restrictions: ["guard_present", "restrained"] as ("guard_present" | "restrained")[], authority: "PNH Delmas", escortName: "Ajan Pòl", openedAt: t(), openedBy: nurse.id, updatedAt: t(), updatedBy: nurse.id };
    const check = { id: randomUUID(), caseId: custody.id, patientId: p.id, kind: "restraint_check" as const, ok: true, createdAt: t(), createdBy: nurse.id };
    const orphan = { ...check, id: randomUUID(), caseId: randomUUID() };
    const res3 = await pushChanges(db, ctx, { legalCases: [custody], legalEvents: [check, orphan] });
    expect(res3.rejected.map((r) => r.reason)).toEqual(["unknown_observation"]);
    const pulled = await pullChanges(db, facility.id, null);
    expect(pulled.changes.deaths?.[0]?.manner).toBe("homicide");
    expect(pulled.changes.legalCases?.[0]?.restrictions).toEqual(["guard_present", "restrained"]);
    expect(pulled.changes.legalEvents?.map((e) => e.kind).sort()).toEqual(["authority_clearance", "body_released", "family_notified", "restraint_check"]);
  });
});

suite("monthly report and FHIR from the database", () => {
  let db: Db;
  beforeAll(() => {
    db = testDb();
  });
  afterAll(() => db.$disconnect());

  it("builds the month from synced records", async () => {
    const { loadMonthReport, monthBounds } = await import("../src/lib/mspp");
    const { facility, nurse, doctor } = await makeFacility(db);
    const ctx = { facilityId: facility.id, deviceId: randomUUID() };
    const b = monthBounds("2026-11")!;
    const at = new Date(b.from.getTime() + 3 * 86_400_000).toISOString();
    const p = { ...patient(nurse.id, { ward: "", sex: "F" }), birthYear: 2024, createdAt: at, updatedAt: at };
    const visit = { id: randomUUID(), patientId: p.id, kind: "outpatient" as const, service: "Konsiltasyon", status: "done" as const, arrivedAt: at, endedAt: at, createdAt: at, createdBy: nurse.id, updatedAt: at, updatedBy: nurse.id };
    const dx = { id: randomUUID(), patientId: p.id, visitId: visit.id, code: "B54", label: "Malarya", primary: true, certainty: "confirmed" as const, chronic: false, removed: false, createdAt: at, createdBy: doctor.id };
    const res = await pushChanges(db, ctx, { patients: [p], visits: [visit], diagnoses: [dx] });
    expect(res.rejected).toEqual([]);
    const r = await loadMonthReport(db, facility.id, "2026-11");
    expect(r?.consultations.total).toBe(1);
    expect(r?.consultations.grid["1to4"].F).toBe(1);
    expect(r?.topDiagnoses[0]).toMatchObject({ code: "B54", count: 1, notifiable: true });
    expect(await loadMonthReport(db, facility.id, "2026-13")).toBeNull();
    expect((await loadMonthReport(db, facility.id, "2026-10"))?.consultations.total).toBe(0);
  });
});

suite("insurance", () => {
  let db: Db;
  beforeAll(() => {
    db = testDb();
  });
  afterAll(() => db.$disconnect());
  const t = (ms = 0) => new Date(Date.now() + ms).toISOString();

  it("records coverage from the front desk and keeps a valid insurer share on charges", async () => {
    const { facility, nurse } = await makeFacility(db);
    const reception = await db.staff.create({ data: { facilityId: facility.id, name: "Resepsyon", role: "reception", pinHash: "x" } });
    const insurer = await db.insurer.create({ data: { id: randomUUID(), facilityId: facility.id, code: "ASSUR", name: "Asirans Demo", coveragePercent: 80, updatedAt: new Date() } });
    const ctx = { facilityId: facility.id, deviceId: randomUUID() };
    const p = patient(nurse.id, { ward: "" });
    const other = patient(nurse.id, { ward: "" });
    const cov = { id: randomUUID(), patientId: p.id, insurerId: insurer.id, memberNumber: "M-123", relation: "self" as const, active: true, createdAt: t(), createdBy: reception.id, updatedAt: t(), updatedBy: reception.id };
    const byNurse = { ...cov, id: randomUUID(), createdBy: nurse.id, updatedBy: nurse.id };
    const charge = (over: object) => ({ id: randomUUID(), patientId: p.id, code: "CONS", description: "Konsiltasyon", quantity: 1, unitPrice: 50_000, amount: 50_000, source: "checkin" as const, createdAt: t(), createdBy: reception.id, ...over });
    const good = charge({ coverageId: cov.id, insurerShare: 40_000 });
    const tooBig = charge({ coverageId: cov.id, insurerShare: 60_000 });
    const notHis = { ...charge({ coverageId: cov.id, insurerShare: 40_000 }), patientId: other.id };
    const res = await pushChanges(db, ctx, { patients: [p, other], coverages: [cov, byNurse], charges: [good, tooBig, notHis] });
    expect(res.rejected.map((r) => [r.id, r.reason])).toEqual([[byNurse.id, "not_allowed"]]);
    const stored = new Map((await db.charge.findMany({ where: { facilityId: facility.id } })).map((c) => [c.id, c]));
    expect(stored.get(good.id)).toMatchObject({ coverageId: cov.id, insurerShare: 40_000 });
    expect(stored.get(tooBig.id)).toMatchObject({ coverageId: null, insurerShare: null }); // the charge stays, the share goes
    expect(stored.get(notHis.id)).toMatchObject({ coverageId: null, insurerShare: null });

    // A cancellation takes back exactly the share of the line it cancels, whatever the tablet sent.
    const cancel = charge({ quantity: -1, amount: -50_000, voidsId: good.id, reason: "Erè", coverageId: null, insurerShare: null });
    expect((await pushChanges(db, ctx, { charges: [cancel] })).rejected).toEqual([]);
    expect(await db.charge.findUniqueOrThrow({ where: { id: cancel.id } })).toMatchObject({ coverageId: cov.id, insurerShare: -40_000 });

    const pulled = await pullChanges(db, facility.id, null);
    expect(pulled.changes.insurers?.map((i) => i.code)).toEqual(["ASSUR"]);
    expect(pulled.changes.coverages?.map((c) => c.memberNumber)).toEqual(["M-123"]);
    expect(pulled.changes.charges?.find((c) => c.id === good.id)?.insurerShare).toBe(40_000);
  });
});
