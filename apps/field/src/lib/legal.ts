/**
 * Deaths, the body's path, medico-legal cases and custody on the tablet. The
 * log (LegalEvent) is append-only; the same rules as the server apply here so
 * a wrong step is refused before it is even saved.
 */
import { bodyState, custodyState, needsClearance, type Death, type LegalCase, type LegalEvent, type LegalEventKind, type Role } from "@swen/core";
import { localDb, type DeathRow, type LegalCaseRow, type SwenDb } from "./db";
import { closeStayForDeath } from "./inpatient";
import { editTime, nowIso, openVisitFor, placePatient, updateVisit } from "./repo";
import type { Session } from "./session";

export const DEATH_ROLES: ReadonlySet<Role> = new Set(["doctor", "supervisor"]);
/** May see medico-legal and custody details (restricted cases). */
export const LEGAL_ROLES: ReadonlySet<Role> = new Set(["doctor", "supervisor", "nurse"]);
/** May record the body's path (family told, mortuary, release). */
export const BODY_ROLES: ReadonlySet<Role> = new Set(["doctor", "supervisor", "nurse", "reception"]);

const EVENT_ROLES: Record<LegalEventKind, ReadonlySet<Role>> = {
  family_notified: BODY_ROLES, body_to_mortuary: BODY_ROLES, body_released: BODY_ROLES, escort_changed: BODY_ROLES,
  authority_clearance: DEATH_ROLES, evidence_collected: LEGAL_ROLES, evidence_handed: LEGAL_ROLES, authority_notified: LEGAL_ROLES,
  certificate_issued: LEGAL_ROLES, restraint_check: LEGAL_ROLES,
};
export const mayRecord = (role: Role, kind: LegalEventKind) => EVENT_ROLES[kind].has(role);

export type DeathInput = Omit<Death, "id" | "patientId" | "confirmedAt" | "confirmedBy" | "updatedAt" | "updatedBy" | "admissionId" | "visitId">;

const clean = (x?: string | null) => x?.trim() || null;

export async function deathFor(patientId: string, db: SwenDb = localDb()): Promise<DeathRow | null> {
  return (await db.deaths.where("patientId").equals(patientId).first()) ?? null;
}

export async function getDeath(id: string, db: SwenDb = localDb()) {
  return (await db.deaths.get(id)) ?? null;
}

/** Confirms a death: ends the stay and today's visit, takes the patient off the ward. */
export async function confirmDeath(session: Session, patientId: string, input: DeathInput, db: SwenDb = localDb()): Promise<Death | null> {
  if (!DEATH_ROLES.has(session.staff.role) || !input.causeImmediate.trim()) return null;
  const existing = await deathFor(patientId, db);
  if (existing) return existing;
  const at = await nowIso(db);
  const stay = await closeStayForDeath(session, patientId, input.diedAt, db);
  const visit = await openVisitFor(patientId, db);
  if (visit && visit.status !== "booked") await updateVisit(session, visit.id, { status: "done" }, db);
  const d: Death = {
    ...input, id: crypto.randomUUID(), patientId, admissionId: stay?.id ?? null, visitId: visit?.id ?? null,
    causeImmediate: input.causeImmediate.trim(), causeImmediateCode: clean(input.causeImmediateCode), causeDueTo: clean(input.causeDueTo),
    causeUnderlying: clean(input.causeUnderlying), causeUnderlyingCode: clean(input.causeUnderlyingCode), otherConditions: clean(input.otherConditions), note: clean(input.note),
    confirmedAt: at, confirmedBy: session.staff.id, updatedAt: at, updatedBy: session.staff.id,
  };
  await db.deaths.put({ ...d, dirty: 1 });
  await placePatient(session, patientId, { discharged: true }, db);
  return d;
}

export async function updateDeath(session: Session, id: string, change: Partial<DeathInput>, db: SwenDb = localDb()): Promise<Death | null> {
  const row = await db.deaths.get(id);
  if (!row || !DEATH_ROLES.has(session.staff.role)) return null;
  const { dirty: _d, ...d } = row;
  void _d;
  const next: Death = { ...d, ...change, updatedAt: await editTime(d.updatedAt, db), updatedBy: session.staff.id };
  await db.deaths.put({ ...next, dirty: 1 });
  return next;
}

export async function eventsFor(caseId: string, db: SwenDb = localDb()): Promise<LegalEvent[]> {
  return (await db.legalEvents.where("caseId").equals(caseId).toArray()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export type EventInput = Partial<Pick<LegalEvent, "item" | "sealNumber" | "personName" | "personRole" | "personId" | "personPhone" | "reference" | "ok" | "note">>;

/** Adds a step to a log. Returns null (nothing saved) when the step is not allowed now. */
export async function addLegalEvent(session: Session, caseId: string, patientId: string, kind: LegalEventKind, input: EventInput = {}, db: SwenDb = localDb()): Promise<LegalEvent | null> {
  if (!mayRecord(session.staff.role, kind)) return null;
  if (kind === "body_released") {
    const death = await db.deaths.get(caseId);
    if (!death || !input.personName?.trim()) return null;
    if (!bodyState(death, await eventsFor(caseId, db)).releasable) return null;
  }
  const e: LegalEvent = {
    id: crypto.randomUUID(), caseId, patientId, kind, item: clean(input.item), sealNumber: clean(input.sealNumber), personName: clean(input.personName), personRole: clean(input.personRole),
    personId: clean(input.personId), personPhone: clean(input.personPhone), reference: clean(input.reference), ok: input.ok ?? null, note: clean(input.note),
    createdAt: await nowIso(db), createdBy: session.staff.id,
  };
  await db.legalEvents.put({ ...e, dirty: 1 });
  return e;
}

export type CaseInput = Partial<Omit<LegalCase, "id" | "patientId" | "type" | "openedAt" | "openedBy" | "updatedAt" | "updatedBy">>;

export async function openLegalCase(session: Session, patientId: string, type: LegalCase["type"], input: CaseInput = {}, db: SwenDb = localDb()): Promise<LegalCase | null> {
  if (!LEGAL_ROLES.has(session.staff.role)) return null;
  const open = (await db.legalCases.where("patientId").equals(patientId).toArray()).find((c) => c.type === type && !c.closedAt);
  if (open) return open;
  const at = await nowIso(db);
  const c: LegalCase = {
    id: crypto.randomUUID(), patientId, visitId: input.visitId ?? null, type, kind: type === "medico_legal" ? (input.kind ?? "other") : null, restricted: input.restricted ?? true,
    circumstances: clean(input.circumstances), injuries: input.injuries ?? [], incapacityDays: input.incapacityDays ?? null, authority: clean(input.authority), reference: clean(input.reference),
    escortName: clean(input.escortName), escortBadge: clean(input.escortBadge), escortPhone: clean(input.escortPhone), restrictions: input.restrictions ?? [],
    openedAt: at, openedBy: session.staff.id, closedAt: null, closedBy: null, updatedAt: at, updatedBy: session.staff.id,
  };
  await db.legalCases.put({ ...c, dirty: 1 });
  return c;
}

export async function updateLegalCase(session: Session, id: string, change: CaseInput, db: SwenDb = localDb()): Promise<LegalCase | null> {
  const row = await db.legalCases.get(id);
  if (!row || !LEGAL_ROLES.has(session.staff.role)) return null;
  const { dirty: _d, ...c } = row;
  void _d;
  const at = await editTime(c.updatedAt, db);
  const next: LegalCase = { ...c, ...change, closedBy: change.closedAt ? session.staff.id : c.closedBy, updatedAt: at, updatedBy: session.staff.id };
  await db.legalCases.put({ ...next, dirty: 1 });
  return next;
}

export async function getLegalCase(id: string, db: SwenDb = localDb()) {
  return (await db.legalCases.get(id)) ?? null;
}

export async function legalCasesFor(patientId: string, db: SwenDb = localDb()): Promise<LegalCaseRow[]> {
  return (await db.legalCases.where("patientId").equals(patientId).toArray()).sort((a, b) => b.openedAt.localeCompare(a.openedAt));
}

/** Is any medico-legal case of this patient restricted and open? */
export async function isRestricted(patientId: string, db: SwenDb = localDb()): Promise<boolean> {
  return (await legalCasesFor(patientId, db)).some((c) => c.type === "medico_legal" && c.restricted && !c.closedAt);
}

/** Bodies still in the facility (ward or mortuary), oldest first, with their state. */
export async function bodiesHere(db: SwenDb = localDb(), now = new Date()) {
  const deaths = await db.deaths.toArray();
  const out = await Promise.all(deaths.map(async (d) => ({ death: d, state: bodyState(d, await eventsFor(d.id, db), now) })));
  return out.filter((x) => x.state.place !== "released").sort((a, b) => a.death.diedAt.localeCompare(b.death.diedAt));
}

export interface LegalAlerts {
  unclaimed: number;
  familyLate: number;
  restraintOverdue: { caseId: string; patientId: string; minutes: number }[];
}

export async function legalAlerts(db: SwenDb = localDb(), now = new Date()): Promise<LegalAlerts> {
  const bodies = await bodiesHere(db, now);
  const custody = (await db.legalCases.where("type").equals("custody").toArray()).filter((c) => !c.closedAt);
  const restraintOverdue: LegalAlerts["restraintOverdue"] = [];
  for (const c of custody) {
    const s = custodyState(c, await eventsFor(c.id, db), now);
    if (s.checkOverdueMin != null) restraintOverdue.push({ caseId: c.id, patientId: c.patientId, minutes: s.checkOverdueMin });
  }
  return { unclaimed: bodies.filter((b) => b.state.unclaimed).length, familyLate: bodies.filter((b) => b.state.familyLate).length, restraintOverdue };
}

export { needsClearance };
