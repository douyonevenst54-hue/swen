/**
 * Inpatient care: dose times on the medication chart, the state of each dose,
 * and length of stay. Times are the tablet's local time (the facility's).
 */
import type { Admission, Frequency, MedAdministration, MedAdminStatus, Prescription } from "./schemas";

/** Hours of the day each frequency is given (local time). "once" is given when prescribed; "prn" has no schedule. */
export const DOSE_HOURS: Record<Frequency, number[]> = {
  once: [],
  daily: [8],
  bid: [8, 20],
  tid: [6, 14, 22],
  qid: [6, 12, 18, 22],
  q6h: [0, 6, 12, 18],
  q8h: [6, 14, 22],
  prn: [],
};

/** A dose is "due" from 60 min before to 60 min after its time, then late. */
export const DOSE_WINDOW_MIN = 60;

export type SlotState = MedAdminStatus | "due" | "late" | "upcoming";

export interface DoseSlot {
  at: string;
  state: SlotState;
  record: Pick<MedAdministration, "id" | "status" | "note" | "createdAt" | "createdBy"> | null;
}

export interface ChartRow {
  prescription: Prescription;
  slots: DoseSlot[];
  /** "As needed" and one-off doses given today. */
  prn: boolean;
  givenToday: MedAdministration[];
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Last moment of the course: start + days, or when it was stopped; null when open-ended. */
export function courseEnd(p: Pick<Prescription, "createdAt" | "durationDays" | "cancelledAt">): Date | null {
  const ends = [p.cancelledAt ? new Date(p.cancelledAt) : null, p.durationDays ? new Date(Date.parse(p.createdAt) + p.durationDays * 86_400_000) : null].filter((x): x is Date => !!x);
  return ends.length ? new Date(Math.min(...ends.map((d) => d.getTime()))) : null;
}

/** Planned dose times of a prescription on a day. */
export function doseTimes(p: Pick<Prescription, "frequency" | "createdAt" | "durationDays" | "cancelledAt">, day: Date): Date[] {
  const start = new Date(p.createdAt);
  const end = courseEnd(p);
  if (p.frequency === "once") {
    const sd = startOfDay(start).getTime();
    return sd === startOfDay(day).getTime() ? [start] : [];
  }
  const d0 = startOfDay(day);
  return DOSE_HOURS[p.frequency]
    .map((h) => new Date(d0.getFullYear(), d0.getMonth(), d0.getDate(), h))
    // The first dose can be up to an hour before the prescription was written (it is given now).
    .filter((t) => t.getTime() >= start.getTime() - DOSE_WINDOW_MIN * 60_000 && (!end || t.getTime() < end.getTime()));
}

export function slotState(at: Date, now: Date): "due" | "late" | "upcoming" {
  const diff = (now.getTime() - at.getTime()) / 60_000;
  return diff > DOSE_WINDOW_MIN ? "late" : diff >= -DOSE_WINDOW_MIN ? "due" : "upcoming";
}

/** The chart for one day: each active prescription with its dose slots and what was done. */
export function chartForDay(prescriptions: Prescription[], given: MedAdministration[], day: Date, now: Date = new Date()): ChartRow[] {
  const byRx = new Map<string, MedAdministration[]>();
  for (const g of given) byRx.set(g.prescriptionId, [...(byRx.get(g.prescriptionId) ?? []), g]);
  const d0 = startOfDay(day).getTime();
  const d1 = d0 + 86_400_000;
  const rows: ChartRow[] = [];
  for (const p of prescriptions) {
    const recs = (byRx.get(p.id) ?? []).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const times = doseTimes(p, day);
    const end = courseEnd(p);
    const activeToday = Date.parse(p.createdAt) < d1 && (!end || end.getTime() > d0);
    if (!times.length && !(p.frequency === "prn" && activeToday)) continue;
    const slots = times.map((t) => {
      const at = t.toISOString();
      const record = [...recs].reverse().find((r) => r.scheduledFor === at) ?? null;
      return { at, state: record ? record.status : slotState(t, now), record } satisfies DoseSlot;
    });
    const givenToday = recs.filter((r) => !r.scheduledFor && Date.parse(r.createdAt) >= d0 && Date.parse(r.createdAt) < d1);
    rows.push({ prescription: p, slots, prn: p.frequency === "prn", givenToday });
  }
  return rows;
}

/** Late doses (not recorded more than an hour after their time) in a chart. */
export function lateDoses(rows: ChartRow[]): number {
  return rows.reduce((n, r) => n + r.slots.filter((s) => s.state === "late").length, 0);
}

/** Day of stay: the day of admission is day 1. */
export function dayOfStay(a: Pick<Admission, "admittedAt">, now: Date = new Date()): number {
  return Math.floor((startOfDay(now).getTime() - startOfDay(new Date(a.admittedAt)).getTime()) / 86_400_000) + 1;
}

/** Prescriptions that belong on the inpatient chart: written from shortly before admission on, not given outside. */
export function chartPrescriptions(all: Prescription[], a: Pick<Admission, "admittedAt">): Prescription[] {
  const from = Date.parse(a.admittedAt) - 6 * 3_600_000;
  return all.filter((p) => Date.parse(p.createdAt) >= from).sort((x, y) => x.createdAt.localeCompare(y.createdAt));
}
