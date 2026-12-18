import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createCabinet, recordCabinetEvents } from "../src/lib/cabinets";
import type { Db } from "../src/lib/db";
import { createSetupCode, enrollDevice } from "../src/lib/devices";
import { loginLockedFor } from "../src/lib/login-throttle";
import { CABINET_POLICY, ENROLL_POLICY, lockedFor, recordFailure, throttled } from "../src/lib/throttle";
import { KEK, makeFacility, TEST_DB_URL, testDb } from "./helpers";

const suite = TEST_DB_URL ? describe : describe.skip;

suite("device endpoint throttling", () => {
  let db: Db;
  let facilityId: string;
  const enroll = (ip: string, code: string) =>
    throttled(db, ENROLL_POLICY, ip, ["invalid_code"], () => enrollDevice(db, KEK, { code, deviceName: "Tablet" }), { clearOnSuccess: true });
  const cabinet = (ip: string, token: string) =>
    throttled(db, CABINET_POLICY, ip, ["unauthorized"], () => recordCabinetEvents(db, token, { events: [{ type: "heartbeat", agoMs: 0 }] }));

  beforeAll(async () => {
    db = testDb();
    facilityId = (await makeFacility(db)).facility.id;
  });
  beforeEach(async () => {
    await db.loginThrottle.deleteMany();
  });
  afterAll(() => db.$disconnect());

  it("locks an IP that guesses setup codes, even for a correct code, then lets it in after the lock", async () => {
    for (let i = 0; i < ENROLL_POLICY.maxPerIp; i++) {
      await expect(enroll("7.7.7.7", "AAAA-AAAA")).rejects.toMatchObject({ code: "invalid_code" });
    }
    const { code } = await createSetupCode(db, facilityId);
    await expect(enroll("7.7.7.7", code)).rejects.toMatchObject({ status: 429, code: "too_many_attempts", extra: { retryAt: expect.any(String) } });
    // Another network is not affected.
    await expect(enroll("8.8.8.8", code)).resolves.toMatchObject({ facility: { id: facilityId } });
    // The lock ends.
    const later = new Date(Date.now() + ENROLL_POLICY.lockMinutes * 60_000 + 1000);
    expect(await lockedFor(db, ENROLL_POLICY, "7.7.7.7", later)).toBe(0);
  });

  it("a successful enrollment clears that IP's count", async () => {
    for (let i = 0; i < ENROLL_POLICY.maxPerIp - 1; i++) await enroll("6.6.6.6", "BBBB-BBBB").catch(() => {});
    const { code } = await createSetupCode(db, facilityId);
    await enroll("6.6.6.6", code);
    await enroll("6.6.6.6", "BBBB-BBBB").catch(() => {});
    expect(await lockedFor(db, ENROLL_POLICY, "6.6.6.6")).toBe(0);
  });

  it("locks enrollment for everyone after guessing spread over many IPs", async () => {
    for (let i = 0; i < ENROLL_POLICY.maxGlobal!; i++) await recordFailure(db, ENROLL_POLICY, `10.1.0.${i}`);
    expect(await lockedFor(db, ENROLL_POLICY, "192.0.2.9")).toBeGreaterThan(0);
  });

  it("caps bad cabinet tokens per IP but never locks other cabinets", async () => {
    const { token } = await createCabinet(db, facilityId, "Armwa A", null);
    for (let i = 0; i < CABINET_POLICY.maxPerIp; i++) {
      await expect(cabinet("9.9.9.9", "bad-token")).rejects.toMatchObject({ code: "unauthorized" });
    }
    await expect(cabinet("9.9.9.9", token)).rejects.toMatchObject({ status: 429, code: "too_many_attempts" });
    await expect(cabinet("9.9.9.10", token)).resolves.toMatchObject({ stored: 0 });
    // No global lock for cabinets, even after failures from many IPs.
    for (let i = 0; i < 100; i++) await recordFailure(db, CABINET_POLICY, `10.2.0.${i}`);
    expect(await lockedFor(db, CABINET_POLICY, "9.9.9.11")).toBe(0);
  });

  it("keeps each entry point's counts apart", async () => {
    for (let i = 0; i < ENROLL_POLICY.maxPerIp; i++) await recordFailure(db, ENROLL_POLICY, "5.5.5.5");
    expect(await lockedFor(db, ENROLL_POLICY, "5.5.5.5")).toBeGreaterThan(0);
    expect(await loginLockedFor(db, "5.5.5.5")).toBe(0);
    expect(await lockedFor(db, CABINET_POLICY, "5.5.5.5")).toBe(0);
  });
});
