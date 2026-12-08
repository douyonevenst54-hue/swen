/**
 * Consultation records on the tablet: notes (encrypted at rest), diagnoses and
 * allergies. Append-only: a correction or removal is a new record.
 */
import { activeAllergies, activeDiagnoses, effectiveNotes, problemList, type Allergy, type ClinicalNote, type Diagnosis, type NoteKind } from "@swen/core";
import { open, seal } from "./crypto";
import { localDb, type NotePrivate, type NoteRow, type SwenDb } from "./db";
import { nowIso } from "./repo";
import type { Session } from "./session";

export async function sealNote(key: CryptoKey, n: ClinicalNote, dirty: 0 | 1): Promise<NoteRow> {
  const priv: NotePrivate = { history: n.history ?? null, exam: n.exam ?? null, assessment: n.assessment ?? null, plan: n.plan ?? null };
  return {
    id: n.id,
    patientId: n.patientId,
    visitId: n.visitId ?? null,
    kind: n.kind,
    supersedesId: n.supersedesId ?? null,
    createdAt: n.createdAt,
    createdBy: n.createdBy,
    dirty,
    enc: await seal(key, priv),
  };
}

export async function openNote(key: CryptoKey, row: NoteRow): Promise<ClinicalNote & { dirty: NoteRow["dirty"] }> {
  const priv = await open<NotePrivate>(key, row.enc);
  const { enc: _e, ...rest } = row;
  void _e;
  return { ...rest, ...priv };
}

export interface NoteInput {
  patientId: string;
  visitId?: string | null;
  kind: NoteKind;
  history?: string | null;
  exam?: string | null;
  assessment?: string | null;
  plan?: string | null;
  supersedesId?: string | null;
}

const clean = (s?: string | null) => s?.trim() || null;

export async function addNote(session: Session, input: NoteInput, db: SwenDb = localDb()): Promise<ClinicalNote> {
  const n: ClinicalNote = {
    id: crypto.randomUUID(),
    patientId: input.patientId,
    visitId: input.visitId ?? null,
    kind: input.kind,
    history: clean(input.history),
    exam: clean(input.exam),
    assessment: clean(input.assessment),
    plan: clean(input.plan),
    supersedesId: input.supersedesId ?? null,
    createdAt: await nowIso(db),
    createdBy: session.staff.id,
  };
  await db.notes.put(await sealNote(session.key, n, 1));
  return n;
}

/** Notes in force for a patient, newest first (a corrected note shows its correction). */
export async function notesFor(session: Session, patientId: string, db: SwenDb = localDb()): Promise<ClinicalNote[]> {
  const rows = await db.notes.where("patientId").equals(patientId).toArray();
  return effectiveNotes(await Promise.all(rows.map((r) => openNote(session.key, r))));
}

export interface DiagnosisInput {
  code?: string | null;
  label: string;
  primary?: boolean;
  certainty: Diagnosis["certainty"];
  chronic?: boolean;
}

export async function addDiagnoses(session: Session, patientId: string, visitId: string | null, list: DiagnosisInput[], db: SwenDb = localDb()): Promise<Diagnosis[]> {
  const at = await nowIso(db);
  const out: Diagnosis[] = list.map((d) => ({
    id: crypto.randomUUID(),
    patientId,
    visitId,
    code: d.code?.toUpperCase() ?? null,
    label: d.label.trim(),
    primary: !!d.primary,
    certainty: d.certainty,
    chronic: !!d.chronic,
    removed: false,
    supersedesId: null,
    createdAt: at,
    createdBy: session.staff.id,
  }));
  if (out.length) await db.diagnoses.bulkPut(out.map((d) => ({ ...d, dirty: 1 as const })));
  return out;
}

export async function removeDiagnosis(session: Session, id: string, db: SwenDb = localDb()): Promise<Diagnosis | null> {
  const d = await db.diagnoses.get(id);
  if (!d || d.removed) return null;
  // Already removed or replaced by a later record: nothing to do.
  if (await db.diagnoses.where("patientId").equals(d.patientId).filter((x) => x.supersedesId === id).first()) return null;
  const { dirty: _d, ...rest } = d;
  void _d;
  const r: Diagnosis = { ...rest, id: crypto.randomUUID(), removed: true, supersedesId: d.id, createdAt: await nowIso(db), createdBy: session.staff.id };
  await db.diagnoses.put({ ...r, dirty: 1 });
  return r;
}

export async function diagnosesFor(patientId: string, db: SwenDb = localDb()) {
  const all = await db.diagnoses.where("patientId").equals(patientId).toArray();
  return { all, active: activeDiagnoses(all), problems: problemList(all) };
}

export async function addAllergy(session: Session, patientId: string, input: Pick<Allergy, "substance" | "severity"> & { reaction?: string | null }, db: SwenDb = localDb()): Promise<Allergy> {
  const a: Allergy = {
    id: crypto.randomUUID(),
    patientId,
    substance: input.substance.trim(),
    reaction: clean(input.reaction),
    severity: input.severity,
    removed: false,
    supersedesId: null,
    createdAt: await nowIso(db),
    createdBy: session.staff.id,
  };
  await db.allergies.put({ ...a, dirty: 1 });
  return a;
}

export async function removeAllergy(session: Session, id: string, db: SwenDb = localDb()): Promise<Allergy | null> {
  const a = await db.allergies.get(id);
  if (!a || a.removed) return null;
  if (await db.allergies.where("patientId").equals(a.patientId).filter((x) => x.supersedesId === id).first()) return null;
  const { dirty: _d, ...rest } = a;
  void _d;
  const r: Allergy = { ...rest, id: crypto.randomUUID(), removed: true, supersedesId: a.id, createdAt: await nowIso(db), createdBy: session.staff.id };
  await db.allergies.put({ ...r, dirty: 1 });
  return r;
}

export async function allergiesFor(patientId: string, db: SwenDb = localDb()): Promise<Allergy[]> {
  return activeAllergies(await db.allergies.where("patientId").equals(patientId).toArray());
}

/** Roles that see and write clinical content. Reception and the cash desk do not. */
export const CLINICAL_ROLES = new Set(["doctor", "nurse", "supervisor", "pharmacy", "focal"]);
export const DOCTOR_ROLES = new Set(["doctor", "supervisor"]);
