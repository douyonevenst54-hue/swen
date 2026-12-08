/**
 * Lab tests: the catalog of common tests in a Haitian clinic, their result type,
 * units, adult normal ranges and critical (call the doctor now) thresholds, and
 * the flag a result gets. Ranges are typical adult values, to be confirmed by
 * the facility's lab and clinical lead.
 */
import type { LabOrder, LabResult, Sex } from "./schemas";

export type LabFlag = "normal" | "low" | "high" | "critical_low" | "critical_high" | "abnormal";

interface Range {
  low: number;
  high: number;
}

export interface NumericTest {
  code: string;
  kind: "numeric";
  en: string;
  fr: string;
  ht: string;
  unit: string;
  /** By sex when they differ; "U" (unknown) uses the widest. */
  normal: Range | { F: Range; M: Range };
  critical?: { low?: number; high?: number };
  decimals: number;
}

export interface ChoiceTest {
  code: string;
  kind: "choice";
  en: string;
  fr: string;
  ht: string;
  /** Answers; `abnormal` ones are flagged. */
  choices: { value: string; en: string; fr: string; ht: string; abnormal?: boolean }[];
}

export interface TextTest {
  code: string;
  kind: "text";
  en: string;
  fr: string;
  ht: string;
}

export type LabTest = NumericTest | ChoiceTest | TextTest;

const posNeg = (positiveAbnormal = true) => [
  { value: "neg", en: "Negative", fr: "Négatif", ht: "Negatif" },
  { value: "pos", en: "Positive", fr: "Positif", ht: "Pozitif", abnormal: positiveAbnormal },
  { value: "invalid", en: "Invalid (repeat)", fr: "Invalide (refaire)", ht: "Pa valab (refè l)", abnormal: true },
];

/** Codes match the price list (e.g. "LAB-MAL"), so an order is charged at that price. */
export const LAB_TESTS: LabTest[] = [
  { code: "LAB-MAL", kind: "choice", en: "Malaria rapid test", fr: "TDR paludisme", ht: "Tès malarya rapid", choices: posNeg() },
  { code: "LAB-HB", kind: "numeric", en: "Haemoglobin", fr: "Hémoglobine", ht: "Emoglobin", unit: "g/dL", normal: { F: { low: 12, high: 15.5 }, M: { low: 13, high: 17 } }, critical: { low: 7, high: 20 }, decimals: 1 },
  { code: "LAB-HCT", kind: "numeric", en: "Haematocrit", fr: "Hématocrite", ht: "Ematokrit", unit: "%", normal: { F: { low: 36, high: 46 }, M: { low: 40, high: 50 } }, critical: { low: 21, high: 60 }, decimals: 0 },
  { code: "LAB-GLY", kind: "numeric", en: "Blood glucose", fr: "Glycémie", ht: "Sik nan san", unit: "mg/dL", normal: { low: 70, high: 140 }, critical: { low: 54, high: 400 }, decimals: 0 },
  { code: "LAB-WBC", kind: "numeric", en: "White blood cells", fr: "Globules blancs", ht: "Globil blan", unit: "×10³/µL", normal: { low: 4, high: 11 }, critical: { low: 2, high: 30 }, decimals: 1 },
  { code: "LAB-PLT", kind: "numeric", en: "Platelets", fr: "Plaquettes", ht: "Plakèt", unit: "×10³/µL", normal: { low: 150, high: 400 }, critical: { low: 50, high: 1000 }, decimals: 0 },
  { code: "LAB-CREA", kind: "numeric", en: "Creatinine", fr: "Créatinine", ht: "Kreyatinin", unit: "mg/dL", normal: { F: { low: 0.6, high: 1.1 }, M: { low: 0.7, high: 1.3 } }, critical: { high: 5 }, decimals: 2 },
  { code: "LAB-HIV", kind: "choice", en: "HIV rapid test", fr: "Test rapide VIH", ht: "Tès rapid VIH", choices: posNeg() },
  { code: "LAB-SYPH", kind: "choice", en: "Syphilis rapid test", fr: "Test rapide syphilis", ht: "Tès rapid sifilis", choices: posNeg() },
  { code: "LAB-HBS", kind: "choice", en: "Hepatitis B (HBsAg)", fr: "Hépatite B (AgHBs)", ht: "Epatit B (AgHBs)", choices: posNeg() },
  { code: "LAB-TYPH", kind: "choice", en: "Typhoid rapid test", fr: "Test rapide typhoïde", ht: "Tès rapid tifoyid", choices: posNeg() },
  { code: "LAB-CHOL", kind: "choice", en: "Cholera rapid test", fr: "TDR choléra", ht: "Tès rapid kolera", choices: posNeg() },
  { code: "LAB-HCG", kind: "choice", en: "Pregnancy test (urine)", fr: "Test de grossesse (urine)", ht: "Tès gwosès (pipi)", choices: posNeg(false) },
  { code: "LAB-SICK", kind: "choice", en: "Sickle cell test", fr: "Test de falciformation", ht: "Tès drepanositoz", choices: posNeg() },
  {
    code: "LAB-AFB",
    kind: "choice",
    en: "Sputum smear (TB)",
    fr: "Bacilloscopie (TB)",
    ht: "Egzamen krache (TB)",
    choices: [
      { value: "neg", en: "Negative", fr: "Négatif", ht: "Negatif" },
      { value: "scanty", en: "Scanty", fr: "Rares BAAR", ht: "Kèk BAAR", abnormal: true },
      { value: "1+", en: "1+", fr: "1+", ht: "1+", abnormal: true },
      { value: "2+", en: "2+", fr: "2+", ht: "2+", abnormal: true },
      { value: "3+", en: "3+", fr: "3+", ht: "3+", abnormal: true },
    ],
  },
  {
    code: "LAB-ABO",
    kind: "choice",
    en: "Blood group",
    fr: "Groupe sanguin",
    ht: "Gwoup san",
    choices: ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((g) => ({ value: g, en: g, fr: g, ht: g })),
  },
  { code: "LAB-URINE", kind: "text", en: "Urine dipstick", fr: "Bandelette urinaire", ht: "Tès pipi (bandlèt)" },
  { code: "LAB-STOOL", kind: "text", en: "Stool examination", fr: "Examen des selles", ht: "Egzamen poupou" },
];

const BY_CODE = new Map(LAB_TESTS.map((t) => [t.code, t]));
export function labTest(code: string | null | undefined): LabTest | null {
  return code ? (BY_CODE.get(code.toUpperCase()) ?? null) : null;
}

export function normalRange(t: NumericTest, sex: Sex | null | undefined): Range {
  if ("low" in t.normal) return t.normal;
  if (sex === "F" || sex === "M") return t.normal[sex];
  return { low: Math.min(t.normal.F.low, t.normal.M.low), high: Math.max(t.normal.F.high, t.normal.M.high) };
}

/** Parses "12,5" or "12.5". */
export function parseLabNumber(raw: string): number | null {
  const s = raw.trim().replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** The flag for a result; null when there is nothing to compare (free text). */
export function labFlag(testCode: string, value: string, sex?: Sex | null): LabFlag | null {
  const t = labTest(testCode);
  if (!t || t.kind === "text") return null;
  if (t.kind === "choice") {
    const c = t.choices.find((x) => x.value === value);
    return c ? (c.abnormal ? "abnormal" : "normal") : null;
  }
  const n = parseLabNumber(value);
  if (n == null) return null;
  if (t.critical?.low != null && n < t.critical.low) return "critical_low";
  if (t.critical?.high != null && n > t.critical.high) return "critical_high";
  const r = normalRange(t, sex);
  return n < r.low ? "low" : n > r.high ? "high" : "normal";
}

export const isCritical = (f: LabFlag | null | undefined) => f === "critical_low" || f === "critical_high";
export const isAbnormal = (f: LabFlag | null | undefined) => !!f && f !== "normal";

export type LabState = "ordered" | "collected" | "resulted" | "cancelled";

/** The latest result of each order (a correction replaces the result it supersedes). */
export function latestResults<R extends Pick<LabResult, "id" | "orderId" | "supersedesId" | "createdAt">>(results: R[]): Map<string, R> {
  const replaced = new Set(results.map((r) => r.supersedesId).filter((x): x is string => !!x));
  const out = new Map<string, R>();
  for (const r of [...results].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (replaced.has(r.id)) continue;
    out.set(r.orderId, r);
  }
  return out;
}

export function labState(o: Pick<LabOrder, "cancelledAt" | "collectedAt">, hasResult: boolean): LabState {
  if (hasResult) return "resulted";
  if (o.cancelledAt) return "cancelled";
  return o.collectedAt ? "collected" : "ordered";
}

/** Minutes from order to result, for turnaround reporting. */
export function turnaroundMinutes(orderedAt: string, resultAt: string): number {
  return Math.max(0, Math.round((Date.parse(resultAt) - Date.parse(orderedAt)) / 60000));
}
