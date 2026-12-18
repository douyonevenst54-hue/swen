/**
 * Brute-force brake for the dashboard login, kept in the database so every
 * server instance (e.g. on Vercel) shares the same counts. Testable without HTTP.
 *
 * - Per client IP: LOGIN_MAX_PER_IP failures within LOGIN_WINDOW_MINUTES lock
 *   that IP for LOGIN_LOCK_MINUTES.
 * - Globally: LOGIN_MAX_GLOBAL failures from all clients together within the
 *   window lock the login for everyone, against guessing spread over many IPs.
 *   Attempts made while locked are not counted, so one IP alone can never
 *   trigger the global lock.
 */
import type { Db } from "./db";

export const LOGIN_WINDOW_MINUTES = 15;
export const LOGIN_LOCK_MINUTES = 15;
export const LOGIN_MAX_PER_IP = 5;
export const LOGIN_MAX_GLOBAL = 30;
/** Rows untouched for this long and not locked are deleted. */
const STALE_HOURS = 24;

export const GLOBAL_KEY = "global";
export const ipKey = (ip: string | null) => `ip:${ip ?? "unknown"}`;

/** Milliseconds until this client may try again; 0 when not locked. */
export async function loginLockedFor(db: Db, ip: string | null, now = new Date()): Promise<number> {
  const rows = await db.loginThrottle.findMany({
    where: { key: { in: [ipKey(ip), GLOBAL_KEY] }, lockedUntil: { gt: now } },
    select: { lockedUntil: true },
  });
  return Math.max(0, ...rows.map((r) => r.lockedUntil!.getTime() - now.getTime()));
}

async function countFailure(db: Db, key: string, max: number, now: Date): Promise<void> {
  const windowMs = LOGIN_WINDOW_MINUTES * 60_000;
  await db.$transaction(async (tx) => {
    // Create the row if needed, then lock it so parallel failures all count.
    // Atomic: two failures at the same moment must not both try to create the row.
    await tx.$executeRaw`INSERT INTO "LoginThrottle" ("key", "failures", "windowStart", "updatedAt") VALUES (${key}, 0, ${now}, ${now}) ON CONFLICT ("key") DO NOTHING`;
    await tx.$executeRaw`SELECT 1 FROM "LoginThrottle" WHERE "key" = ${key} FOR UPDATE`;
    const row = await tx.loginThrottle.findUniqueOrThrow({ where: { key } });
    const fresh = row.windowStart.getTime() <= now.getTime() - windowMs;
    const failures = (fresh ? 0 : row.failures) + 1;
    const windowStart = fresh ? now : row.windowStart;
    if (failures >= max) {
      await tx.loginThrottle.update({ where: { key }, data: { failures: 0, windowStart: now, lockedUntil: new Date(now.getTime() + LOGIN_LOCK_MINUTES * 60_000), updatedAt: now } });
    } else {
      await tx.loginThrottle.update({ where: { key }, data: { failures, windowStart, updatedAt: now } });
    }
  });
}

/** Counts a wrong password for this IP and globally. */
export async function recordLoginFailure(db: Db, ip: string | null, now = new Date()): Promise<void> {
  await countFailure(db, ipKey(ip), LOGIN_MAX_PER_IP, now);
  await countFailure(db, GLOBAL_KEY, LOGIN_MAX_GLOBAL, now);
  await db.loginThrottle.deleteMany({
    where: { updatedAt: { lt: new Date(now.getTime() - STALE_HOURS * 3600_000) }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
  });
}

/** A correct password clears this IP's count (not the global one). */
export async function clearLoginFailures(db: Db, ip: string | null): Promise<void> {
  await db.loginThrottle.deleteMany({ where: { key: ipKey(ip) } });
}
