/**
 * Death, the body, medico-legal cases and custody: states derived from the
 * append-only log, and the alerts (unclaimed body, family not told, restraint
 * check overdue).
 */
import type { Death, DeathManner, LegalCase, LegalEvent } from "./schemas";

/** A body still in the facility this long after death raises an alert. */
export const UNCLAIMED_AFTER_H = 72;
/** The family should be told within this time. */
export const FAMILY_NOTICE_H = 24;
/** A restrained patient is checked at least this often. */
export const RESTRAINT_CHECK_MIN = 120;

/** Deaths that need the authorities before the body can be released. */
export const needsClearance = (m: DeathManner) => m !== "natural";

export type BodyPlace = "ward" | "mortuary" | "released";

export interface BodyState {
  place: BodyPlace;
  mortuaryAt: string | null;
  mortuarySpot: string | null;
  familyNotifiedAt: string | null;
  clearedAt: string | null;
  releasedAt: string | null;
  releasedTo: string | null;
  /** May be released now: cleared when the death needs it. */
  releasable: boolean;
  unclaimed: boolean;
  familyLate: boolean;
  hoursSinceDeath: number;
}

export function bodyState(death: Pick<Death, "diedAt" | "manner">, events: Pick<LegalEvent, "kind" | "createdAt" | "item" | "personName">[], now: Date = new Date()): BodyState {
  const ev = [...events].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const last = (k: LegalEvent["kind"]) => [...ev].reverse().find((e) => e.kind === k) ?? null;
  const released = last("body_released");
  const mortuary = last("body_to_mortuary");
  const family = ev.find((e) => e.kind === "family_notified") ?? null;
  const clearance = last("authority_clearance");
  const hours = (now.getTime() - Date.parse(death.diedAt)) / 3_600_000;
  return {
    place: released ? "released" : mortuary ? "mortuary" : "ward",
    mortuaryAt: mortuary?.createdAt ?? null,
    mortuarySpot: mortuary?.item ?? null,
    familyNotifiedAt: family?.createdAt ?? null,
    clearedAt: clearance?.createdAt ?? null,
    releasedAt: released?.createdAt ?? null,
    releasedTo: released?.personName ?? null,
    releasable: !released && (!needsClearance(death.manner) || !!clearance),
    unclaimed: !released && hours >= UNCLAIMED_AFTER_H,
    familyLate: !family && !released && hours >= FAMILY_NOTICE_H,
    hoursSinceDeath: Math.max(0, Math.floor(hours)),
  };
}

export interface EvidenceItem {
  item: string;
  sealNumber: string | null;
  collectedAt: string;
  /** Last person it was handed to, if it left the facility. */
  heldBy: string | null;
  handedAt: string | null;
}

/** The evidence chain: each collected item and who holds it now. */
export function evidenceChain(events: Pick<LegalEvent, "kind" | "item" | "sealNumber" | "personName" | "createdAt">[]): EvidenceItem[] {
  const ev = [...events].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const items: EvidenceItem[] = [];
  for (const e of ev) {
    if (e.kind === "evidence_collected" && e.item) items.push({ item: e.item, sealNumber: e.sealNumber ?? null, collectedAt: e.createdAt, heldBy: null, handedAt: null });
    if (e.kind === "evidence_handed" && e.item) {
      const it = [...items].reverse().find((x) => x.item === e.item && (!e.sealNumber || x.sealNumber === e.sealNumber));
      if (it) {
        it.heldBy = e.personName ?? null;
        it.handedAt = e.createdAt;
      }
    }
  }
  return items;
}

export interface CustodyState {
  open: boolean;
  restrained: boolean;
  lastCheckAt: string | null;
  /** Minutes past the check interval (restrained only); null when not due. */
  checkOverdueMin: number | null;
}

export function custodyState(c: Pick<LegalCase, "restrictions" | "closedAt" | "openedAt">, events: Pick<LegalEvent, "kind" | "createdAt">[], now: Date = new Date()): CustodyState {
  const restrained = c.restrictions.includes("restrained") && !c.closedAt;
  const checks = events.filter((e) => e.kind === "restraint_check").map((e) => e.createdAt).sort();
  const lastCheckAt = checks.at(-1) ?? null;
  const since = lastCheckAt ?? c.openedAt;
  const late = (now.getTime() - Date.parse(since)) / 60_000 - RESTRAINT_CHECK_MIN;
  return { open: !c.closedAt, restrained, lastCheckAt, checkOverdueMin: restrained && late > 0 ? Math.floor(late) : null };
}

/** "DC-2026-3F9A1C": the certificate number printed on the death certificate and the body tag. */
export function certificateNumber(d: Pick<Death, "id" | "diedAt">): string {
  return `DC-${new Date(d.diedAt).getFullYear()}-${d.id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
}
