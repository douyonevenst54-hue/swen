/**
 * Failure counting kept in the database (table LoginThrottle), so every server
 * instance (e.g. on Vercel) shares the same counts. One policy per entry point:
 * the dashboard login, tablet enrollment (setup codes), and the cabinet door
 * sensors (device tokens).
 *
 * - Per client IP: `maxPerIp` failures within `windowMinutes` lock that IP for
 *   `lockMinutes`.
 * - Globally (optional): `maxGlobal` failures from all clients together lock
 *   the entry point for everyone, against guessing spread over many IPs.
 *   Attempts made while locked are not counted, so one IP alone can never
 *   trigger the global lock.
 */
import type { Db } from "./db";
import { HttpError } from "./http";

export interface ThrottlePolicy {
  /** Key prefix; "" keeps the login's original keys ("ip:…", "global"). */
  prefix: string;
  windowMinutes: number;
  lockMinutes: number;
  maxPerIp: number;
  /** Leave out where a global lock would let one attacker stop every device. */
  maxGlobal?: number;
}

/** Rows untouched for this long and not locked are deleted. */
const STALE_HOURS = 24;

export const ipKeyFor = (p: ThrottlePolicy, ip: string | null) => `${p.prefix}ip:${ip ?? "unknown"}`;
export const globalKeyFor = (p: ThrottlePolicy) => `${p.prefix}global`;

function keysFor(p: ThrottlePolicy, ip: string | null): string[] {
  return p.maxGlobal ? [ipKeyFor(p, ip), globalKeyFor(p)] : [ipKeyFor(p, ip)];
}

/** Milliseconds until this client may try again; 0 when not locked. */
export async function lockedFor(db: Db, p: ThrottlePolicy, ip: string | null, now = new Date()): Promise<number> {
  const rows = await db.loginThrottle.findMany({
    where: { key: { in: keysFor(p, ip) }, lockedUntil: { gt: now } },
    select: { lockedUntil: true },
  });
  return Math.max(0, ...rows.map((r) => r.lockedUntil!.getTime() - now.getTime()));
}

async function countFailure(db: Db, p: ThrottlePolicy, key: string, max: number, now: Date): Promise<void> {
  const windowMs = p.windowMinutes * 60_000;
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
      await tx.loginThrottle.update({ where: { key }, data: { failures: 0, windowStart: now, lockedUntil: new Date(now.getTime() + p.lockMinutes * 60_000), updatedAt: now } });
    } else {
      await tx.loginThrottle.update({ where: { key }, data: { failures, windowStart, updatedAt: now } });
    }
  });
}

/** Counts one failure for this IP and, if the policy has one, globally. */
export async function recordFailure(db: Db, p: ThrottlePolicy, ip: string | null, now = new Date()): Promise<void> {
  await countFailure(db, p, ipKeyFor(p, ip), p.maxPerIp, now);
  if (p.maxGlobal) await countFailure(db, p, globalKeyFor(p), p.maxGlobal, now);
  await db.loginThrottle.deleteMany({
    where: { updatedAt: { lt: new Date(now.getTime() - STALE_HOURS * 3600_000) }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
  });
}

/** A success clears this IP's count (not the global one). */
export async function clearFailures(db: Db, p: ThrottlePolicy, ip: string | null): Promise<void> {
  await db.loginThrottle.deleteMany({ where: { key: ipKeyFor(p, ip) } });
}

/** Tablet enrollment: setup codes are single-use and expire, but guessing is still capped. */
export const ENROLL_POLICY: ThrottlePolicy = { prefix: "enroll:", windowMinutes: 15, lockMinutes: 15, maxPerIp: 10, maxGlobal: 50 };

/**
 * Cabinet door sensors: tokens are 256-bit random, so this caps load from
 * floods of bad tokens rather than guessing. Per IP only: a global lock would
 * let one client silence every cabinet. The firmware queues events and retries,
 * so a cabinet sharing an IP with a flooding client loses nothing, it is only late.
 */
export const CABINET_POLICY: ThrottlePolicy = { prefix: "cabinet:", windowMinutes: 15, lockMinutes: 15, maxPerIp: 20 };

/**
 * Runs `fn` behind a policy: a locked client gets 429 "too_many_attempts"
 * with retryAt; an HttpError whose code is in `failureCodes` counts as a
 * failure. `clearOnSuccess` resets this IP's count after a success.
 */
export async function throttled<T>(
  db: Db,
  p: ThrottlePolicy,
  ip: string | null,
  failureCodes: readonly string[],
  fn: () => Promise<T>,
  opts: { clearOnSuccess?: boolean; now?: Date } = {},
): Promise<T> {
  const now = opts.now ?? new Date();
  const ms = await lockedFor(db, p, ip, now);
  if (ms > 0) throw new HttpError(429, "too_many_attempts", { retryAt: new Date(now.getTime() + ms).toISOString() });
  try {
    const result = await fn();
    if (opts.clearOnSuccess) await clearFailures(db, p, ip);
    return result;
  } catch (e) {
    if (e instanceof HttpError && failureCodes.includes(e.code)) await recordFailure(db, p, ip, now);
    throw e;
  }
}
