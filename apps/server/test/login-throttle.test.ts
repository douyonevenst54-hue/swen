import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clientIp } from "../src/lib/client-ip";
import type { Db } from "../src/lib/db";
import {
  clearLoginFailures,
  GLOBAL_KEY,
  LOGIN_LOCK_MINUTES,
  LOGIN_MAX_GLOBAL,
  LOGIN_MAX_PER_IP,
  LOGIN_WINDOW_MINUTES,
  loginLockedFor,
  recordLoginFailure,
} from "../src/lib/login-throttle";
import { TEST_DB_URL, testDb } from "./helpers";

describe("clientIp", () => {
  const h = (init: Record<string, string>) => new Headers(init);
  it("takes the first x-forwarded-for entry, then x-real-ip", () => {
    expect(clientIp(h({ "x-forwarded-for": " 203.0.113.7 , 10.0.0.1" }))).toBe("203.0.113.7");
    expect(clientIp(h({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientIp(h({}))).toBeNull();
    expect(clientIp(h({ "x-forwarded-for": "x".repeat(200) }))!.length).toBe(64);
  });
});

const suite = TEST_DB_URL ? describe : describe.skip;

suite("dashboard login brake", () => {
  let db: Db;
  const t0 = new Date("2026-12-18T12:00:00Z");
  const at = (minutes: number) => new Date(t0.getTime() + minutes * 60_000);
  const fail = async (ip: string | null, times: number, now = t0) => {
    for (let i = 0; i < times; i++) await recordLoginFailure(db, ip, now);
  };

  beforeAll(() => {
    db = testDb();
  });
  beforeEach(async () => {
    await db.loginThrottle.deleteMany();
  });
  afterAll(() => db.$disconnect());

  it("locks one IP after too many failures, not the others", async () => {
    await fail("1.1.1.1", LOGIN_MAX_PER_IP - 1);
    expect(await loginLockedFor(db, "1.1.1.1", t0)).toBe(0);
    await fail("1.1.1.1", 1);
    expect(await loginLockedFor(db, "1.1.1.1", t0)).toBe(LOGIN_LOCK_MINUTES * 60_000);
    expect(await loginLockedFor(db, "2.2.2.2", t0)).toBe(0);
    expect(await loginLockedFor(db, "1.1.1.1", at(LOGIN_LOCK_MINUTES))).toBe(0);
  });

  it("forgets failures outside the window", async () => {
    await fail("1.1.1.1", LOGIN_MAX_PER_IP - 1);
    await fail("1.1.1.1", 1, at(LOGIN_WINDOW_MINUTES + 1));
    expect(await loginLockedFor(db, "1.1.1.1", at(LOGIN_WINDOW_MINUTES + 1))).toBe(0);
  });

  it("a correct password clears the IP's count", async () => {
    await fail("1.1.1.1", LOGIN_MAX_PER_IP - 1);
    await clearLoginFailures(db, "1.1.1.1");
    await fail("1.1.1.1", 1);
    expect(await loginLockedFor(db, "1.1.1.1", t0)).toBe(0);
  });

  it("locks everyone after many failures spread over IPs", async () => {
    for (let i = 0; i < LOGIN_MAX_GLOBAL; i++) await recordLoginFailure(db, `10.0.0.${i}`, t0);
    expect(await loginLockedFor(db, "192.0.2.1", t0)).toBe(LOGIN_LOCK_MINUTES * 60_000);
    expect(await loginLockedFor(db, null, at(LOGIN_LOCK_MINUTES))).toBe(0);
  });

  it("counts failures from several server instances in parallel", async () => {
    await Promise.all(Array.from({ length: LOGIN_MAX_PER_IP }, () => recordLoginFailure(db, "3.3.3.3", t0)));
    expect(await loginLockedFor(db, "3.3.3.3", t0)).toBeGreaterThan(0);
    const global = await db.loginThrottle.findUniqueOrThrow({ where: { key: GLOBAL_KEY } });
    expect(global.failures).toBe(LOGIN_MAX_PER_IP);
  });

  it("deletes stale rows", async () => {
    await fail("4.4.4.4", 1);
    await fail("5.5.5.5", 1, at(25 * 60));
    expect(await db.loginThrottle.count({ where: { key: "ip:4.4.4.4" } })).toBe(0);
    expect(await db.loginThrottle.count({ where: { key: "ip:5.5.5.5" } })).toBe(1);
  });
});
