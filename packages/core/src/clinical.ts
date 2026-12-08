/** The patient's clinical picture from append-only records: current diagnoses, problem list, allergies. */
import type { Allergy, ClinicalNote, Diagnosis } from "./schemas";

/** Records still in force: not removed, and not replaced by a later record. */
function current<T extends { id: string; supersedesId?: string | null; removed?: boolean; createdAt: string }>(records: T[]): T[] {
  const replaced = new Set(records.map((r) => r.supersedesId).filter((x): x is string => !!x));
  return records.filter((r) => !replaced.has(r.id) && !r.removed).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export const activeDiagnoses = (all: Diagnosis[]) => current(all);
export const activeAllergies = (all: Allergy[]) => current(all);

/** Long-term conditions, once each (latest record per code or label). */
export function problemList(all: Diagnosis[]): Diagnosis[] {
  const seen = new Map<string, Diagnosis>();
  for (const d of current(all).filter((d) => d.chronic)) seen.set((d.code ?? d.label).toLowerCase(), d);
  return [...seen.values()];
}

/** Notes in force (a corrected note is replaced by its correction), newest first. */
export function effectiveNotes(all: ClinicalNote[]): ClinicalNote[] {
  const replaced = new Set(all.map((n) => n.supersedesId).filter((x): x is string => !!x));
  return all.filter((n) => !replaced.has(n.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Drug families: an allergy to one member warns for all of them. A safety net,
 * not a full interaction database: the prescriber and pharmacist still check.
 */
export const DRUG_FAMILIES: Record<string, string[]> = {
  penicillin: ["penicillin", "penicilline", "penisilin", "amoxicillin", "amoxicilline", "amoksisilin", "ampicillin", "ampicilline", "cloxacillin", "augmentin", "benzathine", "extencilline"],
  cephalosporin: ["cephalosporin", "cefalexin", "cefalexine", "ceftriaxone", "cefixime", "cefuroxime", "cefazolin", "sefalosporin"],
  sulfonamide: ["sulfa", "sulfamide", "sulfonamide", "cotrimoxazole", "cotrimoxazol", "sulfamethoxazole", "bactrim", "sulfadoxine", "fansidar"],
  nsaid: ["nsaid", "ains", "aspirin", "aspirine", "aspirin", "ibuprofen", "ibuprofene", "diclofenac", "naproxen", "indometacin", "ketoprofen"],
  quinolone: ["quinolone", "ciprofloxacin", "ciprofloxacine", "levofloxacin", "norfloxacin", "ofloxacin"],
  macrolide: ["macrolide", "erythromycin", "erythromycine", "azithromycin", "azithromycine", "clarithromycin"],
  tetracycline: ["tetracycline", "doxycycline", "doksisiklin"],
  opioid: ["opioid", "opiace", "morphine", "morfin", "codeine", "tramadol", "pethidine"],
};

function familiesOf(text: string): Set<string> {
  const t = fold(text);
  const out = new Set<string>();
  for (const [family, members] of Object.entries(DRUG_FAMILIES)) if (members.some((m) => t.includes(fold(m))) || t.includes(family)) out.add(family);
  return out;
}

/** Allergies that may concern a medicine: same name, or same drug family. */
export function allergyConflicts(allergies: Allergy[], medicineName: string): Allergy[] {
  const name = fold(medicineName);
  const medFamilies = familiesOf(name);
  return activeAllergies(allergies).filter((a) => {
    const s = fold(a.substance);
    if (s.length >= 3 && (name.includes(s) || (name.length >= 3 && s.includes(name)))) return true;
    for (const f of familiesOf(s)) if (medFamilies.has(f)) return true;
    return false;
  });
}

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
