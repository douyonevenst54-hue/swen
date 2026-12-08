/**
 * Disease surveillance: which diagnoses and warning signs open a case, how fast
 * each must be reported, which isolation applies, and the alert ladder when
 * nobody acts (doctor → focal point after 2 h → director after 6 h).
 *
 * The lists follow WHO syndromic surveillance and common MSPP notifiable
 * diseases; they are to be confirmed with MSPP / the facility's clinical lead.
 */
import type { SurveillanceEvent, SurveillanceOutcome } from "./schemas";

export type Priority = "immediate" | "weekly";
export type Isolation = "standard" | "contact" | "droplet" | "airborne" | "enteric" | "vector";
export type LadderLevel = "doctor" | "focal" | "director";

export interface SurveillanceRule {
  priority: Priority;
  isolation: Isolation;
}

/** Notifiable ICD-10 codes (see icd10.ts, notifiable: true). */
export const DISEASE_RULES: Record<string, SurveillanceRule> = {
  "A00.9": { priority: "immediate", isolation: "enteric" }, // cholera
  "A01.0": { priority: "weekly", isolation: "enteric" }, // typhoid
  "A15.0": { priority: "weekly", isolation: "airborne" }, // TB confirmed
  "A16.2": { priority: "weekly", isolation: "airborne" }, // TB not confirmed
  "A27.9": { priority: "weekly", isolation: "standard" }, // leptospirosis
  A33: { priority: "immediate", isolation: "standard" }, // neonatal tetanus
  A35: { priority: "weekly", isolation: "standard" }, // tetanus
  "A36.9": { priority: "immediate", isolation: "droplet" }, // diphtheria
  "A37.9": { priority: "immediate", isolation: "droplet" }, // whooping cough
  "A39.0": { priority: "immediate", isolation: "droplet" }, // meningococcal meningitis
  "G03.9": { priority: "immediate", isolation: "droplet" }, // meningitis
  "A82.9": { priority: "immediate", isolation: "standard" }, // rabies
  A90: { priority: "weekly", isolation: "vector" }, // dengue
  A91: { priority: "immediate", isolation: "vector" }, // dengue haemorrhagic
  "A92.0": { priority: "weekly", isolation: "vector" }, // chikungunya
  "A92.5": { priority: "weekly", isolation: "vector" }, // zika
  "B05.9": { priority: "immediate", isolation: "airborne" }, // measles
  "B06.9": { priority: "immediate", isolation: "droplet" }, // rubella
  "A80.9": { priority: "immediate", isolation: "contact" }, // polio
  "B50.9": { priority: "weekly", isolation: "vector" }, // falciparum malaria
  B54: { priority: "weekly", isolation: "vector" }, // malaria
};

/** Warning signs (WHO syndromes) a doctor can tick when no diagnosis is sure yet. */
export const SYNDROMES = {
  awd: { priority: "immediate", isolation: "enteric" }, // acute watery diarrhoea with dehydration (cholera?)
  fever_rash: { priority: "immediate", isolation: "airborne" }, // measles / rubella?
  afp: { priority: "immediate", isolation: "contact" }, // acute flaccid paralysis (polio?)
  fever_neck: { priority: "immediate", isolation: "droplet" }, // meningitis?
  fever_bleeding: { priority: "immediate", isolation: "contact" }, // haemorrhagic fever?
  animal_bite: { priority: "immediate", isolation: "standard" }, // rabies exposure
  chronic_cough: { priority: "weekly", isolation: "airborne" }, // cough > 2 weeks (TB?)
} as const satisfies Record<string, SurveillanceRule>;
export type SyndromeKey = keyof typeof SYNDROMES;
export const SYNDROME_KEYS = Object.keys(SYNDROMES) as SyndromeKey[];

export const syndromeTrigger = (k: SyndromeKey) => `syn:${k}`;

/** The rule for a trigger ("B54", "syn:awd"), or null when it is not under surveillance. */
export function surveillanceRule(trigger: string | null | undefined): SurveillanceRule | null {
  if (!trigger) return null;
  if (trigger.startsWith("syn:")) return (SYNDROMES as Record<string, SurveillanceRule>)[trigger.slice(4)] ?? null;
  return DISEASE_RULES[trigger.toUpperCase()] ?? null;
}

export const FOCAL_AFTER_MIN = 120;
export const DIRECTOR_AFTER_MIN = 360;

export interface SurveillanceCase {
  caseId: string;
  patientId: string;
  visitId: string | null;
  trigger: string;
  label: string;
  priority: Priority;
  isolation: Isolation;
  openedAt: string;
  openedBy: string;
  declaredAt: string | null;
  isolated: boolean;
  sampleTaken: boolean;
  focalInformedAt: string | null;
  msppNotifiedAt: string | null;
  closedAt: string | null;
  outcome: SurveillanceOutcome | null;
  /** Who must act now: null once declared or closed. */
  level: LadderLevel | null;
  /** Immediate disease not yet reported to MSPP (and not ruled out). */
  msppDue: boolean;
  minutesOpen: number;
  events: SurveillanceEvent[];
}

type Ev = Pick<SurveillanceEvent, "id" | "caseId" | "patientId" | "kind" | "createdAt" | "createdBy"> & Partial<SurveillanceEvent>;

/** Folds events into cases. Events of a case whose "opened" is missing are ignored. */
export function buildCases(events: Ev[], now: Date = new Date()): SurveillanceCase[] {
  const byCase = new Map<string, Ev[]>();
  for (const e of events) byCase.set(e.caseId, [...(byCase.get(e.caseId) ?? []), e]);
  const out: SurveillanceCase[] = [];
  for (const [caseId, list] of byCase) {
    list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const open = list.find((e) => e.kind === "opened");
    if (!open || !open.trigger) continue;
    const rule = surveillanceRule(open.trigger) ?? { priority: "weekly" as const, isolation: "standard" as const };
    const first = (k: SurveillanceEvent["kind"]) => list.find((e) => e.kind === k) ?? null;
    const closed = first("closed");
    const declared = first("declared");
    const mspp = first("mspp_notified");
    const minutesOpen = Math.max(0, Math.floor((now.getTime() - Date.parse(open.createdAt)) / 60000));
    const level: LadderLevel | null = declared || closed ? null : minutesOpen >= DIRECTOR_AFTER_MIN ? "director" : minutesOpen >= FOCAL_AFTER_MIN ? "focal" : "doctor";
    const outcome = (closed?.outcome ?? null) as SurveillanceOutcome | null;
    out.push({
      caseId,
      patientId: open.patientId,
      visitId: open.visitId ?? null,
      trigger: open.trigger,
      label: open.label ?? open.trigger,
      priority: rule.priority,
      isolation: rule.isolation,
      openedAt: open.createdAt,
      openedBy: open.createdBy,
      declaredAt: declared?.createdAt ?? null,
      isolated: list.some((e) => e.kind === "isolated"),
      sampleTaken: list.some((e) => e.kind === "sample"),
      focalInformedAt: first("focal_informed")?.createdAt ?? null,
      msppNotifiedAt: mspp?.createdAt ?? null,
      closedAt: closed?.createdAt ?? null,
      outcome,
      level,
      msppDue: rule.priority === "immediate" && !mspp && outcome !== "ruled_out",
      minutesOpen,
      events: list as SurveillanceEvent[],
    });
  }
  return out.sort((a, b) => b.openedAt.localeCompare(a.openedAt));
}

/** Cases still needing someone: not declared yet, or an immediate disease not yet reported. */
export function needsAction(c: SurveillanceCase): boolean {
  if (c.outcome === "ruled_out") return false;
  return c.level != null || c.msppDue;
}

export interface Cluster {
  trigger: string;
  label: string;
  count: number;
  since: string;
  caseIds: string[];
}

/**
 * Possible outbreak: several cases of the same disease or sign within `days`.
 * Two are enough for an immediate disease, three for a weekly one.
 */
export function findClusters(cases: SurveillanceCase[], now: Date = new Date(), days = 7): Cluster[] {
  const from = now.getTime() - days * 86_400_000;
  const by = new Map<string, SurveillanceCase[]>();
  for (const c of cases) {
    if (c.outcome === "ruled_out" || Date.parse(c.openedAt) < from) continue;
    by.set(c.trigger, [...(by.get(c.trigger) ?? []), c]);
  }
  const out: Cluster[] = [];
  for (const [trigger, list] of by) {
    // One person counts once (two diagnoses for the same patient are not two cases).
    const people = new Set(list.map((c) => c.patientId));
    const need = (surveillanceRule(trigger)?.priority ?? "weekly") === "immediate" ? 2 : 3;
    if (people.size >= need) {
      out.push({ trigger, label: list[0]!.label, count: people.size, since: list.reduce((m, c) => (c.openedAt < m ? c.openedAt : m), list[0]!.openedAt), caseIds: list.map((c) => c.caseId) });
    }
  }
  return out.sort((a, b) => b.count - a.count);
}

/** ISO week, e.g. "2026-W50" (MSPP weekly reporting uses epidemiological weeks). */
export function epiWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((t.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** The last `n` epi weeks, oldest first. */
export function lastEpiWeeks(n: number, now: Date = new Date()): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(epiWeek(new Date(now.getTime() - i * 7 * 86_400_000)));
  return [...new Set(out)];
}

/** Cases per trigger per epi week (ruled-out cases are left out). */
export function weeklyCounts(cases: SurveillanceCase[], weeks: string[]): { trigger: string; label: string; counts: number[] }[] {
  const idx = new Map(weeks.map((w, i) => [w, i]));
  const by = new Map<string, { label: string; counts: number[] }>();
  for (const c of cases) {
    if (c.outcome === "ruled_out") continue;
    const i = idx.get(epiWeek(new Date(c.openedAt)));
    if (i == null) continue;
    const row = by.get(c.trigger) ?? { label: c.label, counts: weeks.map(() => 0) };
    row.counts[i]! += 1;
    by.set(c.trigger, row);
  }
  return [...by.entries()].map(([trigger, r]) => ({ trigger, ...r })).sort((a, b) => b.counts.reduce((x, y) => x + y, 0) - a.counts.reduce((x, y) => x + y, 0));
}
