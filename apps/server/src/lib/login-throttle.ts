/**
 * Brute-force brake for the dashboard login (see throttle.ts). Keys stay
 * "ip:…" and "global" so counts recorded before the shared throttle still apply.
 */
import type { Db } from "./db";
import { clearFailures, globalKeyFor, ipKeyFor, lockedFor, recordFailure, type ThrottlePolicy } from "./throttle";

export const LOGIN_WINDOW_MINUTES = 15;
export const LOGIN_LOCK_MINUTES = 15;
export const LOGIN_MAX_PER_IP = 5;
export const LOGIN_MAX_GLOBAL = 30;

export const LOGIN_POLICY: ThrottlePolicy = {
  prefix: "",
  windowMinutes: LOGIN_WINDOW_MINUTES,
  lockMinutes: LOGIN_LOCK_MINUTES,
  maxPerIp: LOGIN_MAX_PER_IP,
  maxGlobal: LOGIN_MAX_GLOBAL,
};

export const GLOBAL_KEY = globalKeyFor(LOGIN_POLICY);
export const ipKey = (ip: string | null) => ipKeyFor(LOGIN_POLICY, ip);

/** Milliseconds until this client may try again; 0 when not locked. */
export const loginLockedFor = (db: Db, ip: string | null, now = new Date()) => lockedFor(db, LOGIN_POLICY, ip, now);
/** Counts a wrong password for this IP and globally. */
export const recordLoginFailure = (db: Db, ip: string | null, now = new Date()) => recordFailure(db, LOGIN_POLICY, ip, now);
/** A correct password clears this IP's count (not the global one). */
export const clearLoginFailures = (db: Db, ip: string | null) => clearFailures(db, LOGIN_POLICY, ip);
