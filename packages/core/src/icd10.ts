/**
 * A short list of ICD-10 (WHO edition) diagnoses common in Haitian outpatient
 * and hospital care, with French, Kreyòl and English names.
 *
 * TO REVIEW before the pilot: the clinical lead checks the list and the
 * Kreyòl wording. Doctors can still record any other diagnosis as free text
 * with an optional code.
 */

export interface IcdEntry {
  code: string;
  en: string;
  fr: string;
  ht: string;
  /** Notifiable or high-risk: feeds disease surveillance (roadmap item 4). */
  notifiable?: boolean;
}

export const ICD10_SHORTLIST: readonly IcdEntry[] = [
  // Infections
  { code: "A00.9", en: "Cholera", fr: "Choléra", ht: "Kolera", notifiable: true },
  { code: "A09", en: "Infectious diarrhoea / gastroenteritis", fr: "Diarrhée / gastro-entérite infectieuse", ht: "Dyare / gastwo-anterit enfeksyon" },
  { code: "A06.9", en: "Amoebiasis", fr: "Amibiase", ht: "Amib" },
  { code: "A07.1", en: "Giardiasis", fr: "Giardiase", ht: "Jiyadyaz" },
  { code: "A01.0", en: "Typhoid fever", fr: "Fièvre typhoïde", ht: "Tifoyid", notifiable: true },
  { code: "A15.0", en: "Pulmonary tuberculosis, confirmed", fr: "Tuberculose pulmonaire confirmée", ht: "Tibèkiloz poumon (konfime)", notifiable: true },
  { code: "A16.2", en: "Pulmonary tuberculosis, not confirmed", fr: "Tuberculose pulmonaire non confirmée", ht: "Tibèkiloz poumon (pa konfime)", notifiable: true },
  { code: "A27.9", en: "Leptospirosis", fr: "Leptospirose", ht: "Leptospiwoz", notifiable: true },
  { code: "A33", en: "Neonatal tetanus", fr: "Tétanos néonatal", ht: "Tetanòs tibebe", notifiable: true },
  { code: "A35", en: "Tetanus", fr: "Tétanos", ht: "Tetanòs", notifiable: true },
  { code: "A36.9", en: "Diphtheria", fr: "Diphtérie", ht: "Difteri", notifiable: true },
  { code: "A37.9", en: "Whooping cough", fr: "Coqueluche", ht: "Koklich", notifiable: true },
  { code: "A39.0", en: "Meningococcal meningitis", fr: "Méningite à méningocoque", ht: "Menenjit menengokòk", notifiable: true },
  { code: "G03.9", en: "Meningitis, unspecified", fr: "Méningite, sans précision", ht: "Menenjit" , notifiable: true },
  { code: "A41.9", en: "Sepsis", fr: "Sepsis", ht: "Sepsis (enfeksyon nan san)" },
  { code: "A53.9", en: "Syphilis", fr: "Syphilis", ht: "Sifilis" },
  { code: "A54.9", en: "Gonorrhoea", fr: "Gonococcie", ht: "Gonore" },
  { code: "A82.9", en: "Rabies", fr: "Rage", ht: "Laraj", notifiable: true },
  { code: "A90", en: "Dengue fever", fr: "Dengue", ht: "Deng", notifiable: true },
  { code: "A91", en: "Dengue haemorrhagic fever", fr: "Dengue hémorragique", ht: "Deng ak senyen", notifiable: true },
  { code: "A92.0", en: "Chikungunya", fr: "Chikungunya", ht: "Chikoungounya", notifiable: true },
  { code: "A92.5", en: "Zika", fr: "Zika", ht: "Zika", notifiable: true },
  { code: "B05.9", en: "Measles", fr: "Rougeole", ht: "Lawoujòl", notifiable: true },
  { code: "B06.9", en: "Rubella", fr: "Rubéole", ht: "Ribeyòl", notifiable: true },
  { code: "A80.9", en: "Acute poliomyelitis", fr: "Poliomyélite aiguë", ht: "Polyo", notifiable: true },
  { code: "B01.9", en: "Chickenpox", fr: "Varicelle", ht: "Saranpyon" },
  { code: "B16.9", en: "Acute hepatitis B", fr: "Hépatite B aiguë", ht: "Epatit B" },
  { code: "B19.9", en: "Viral hepatitis, unspecified", fr: "Hépatite virale", ht: "Epatit viral" },
  { code: "B20", en: "HIV disease", fr: "Maladie à VIH", ht: "Maladi VIH" },
  { code: "Z21", en: "HIV infection without symptoms", fr: "Infection à VIH asymptomatique", ht: "VIH san sentòm" },
  { code: "B50.9", en: "Falciparum malaria", fr: "Paludisme à falciparum", ht: "Malarya falsiparòm", notifiable: true },
  { code: "B54", en: "Malaria, unspecified", fr: "Paludisme, sans précision", ht: "Malarya", notifiable: true },
  { code: "B74.0", en: "Lymphatic filariasis", fr: "Filariose lymphatique", ht: "Filaryoz (gwo pye)" },
  { code: "B77.9", en: "Ascariasis", fr: "Ascaridiose", ht: "Vè (askaris)" },
  { code: "B82.9", en: "Intestinal parasites", fr: "Parasitose intestinale", ht: "Parazit nan trip" },
  { code: "B86", en: "Scabies", fr: "Gale", ht: "Gratèl" },
  { code: "B35.4", en: "Ringworm of the body", fr: "Teigne du corps", ht: "Tiyay / lateng kò" },
  { code: "B37.3", en: "Vaginal candidiasis", fr: "Candidose vaginale", ht: "Enfeksyon chanpiyon nan bouboun" },
  { code: "L03.9", en: "Cellulitis", fr: "Cellulite", ht: "Selilit (enfeksyon po)" },
  { code: "L02.9", en: "Abscess", fr: "Abcès", ht: "Abse" },
  { code: "N39.0", en: "Urinary tract infection", fr: "Infection urinaire", ht: "Enfeksyon pipi" },
  { code: "N73.9", en: "Pelvic inflammatory disease", fr: "Infection génitale haute", ht: "Enfeksyon nan basen" },
  { code: "N76.0", en: "Acute vaginitis", fr: "Vaginite aiguë", ht: "Enfeksyon nan bouboun" },
  // Respiratory
  { code: "J06.9", en: "Upper respiratory infection (cold)", fr: "Infection des voies respiratoires supérieures", ht: "Grip / rim" },
  { code: "J02.9", en: "Sore throat (pharyngitis)", fr: "Pharyngite", ht: "Malgòj" },
  { code: "J03.9", en: "Tonsillitis", fr: "Amygdalite", ht: "Amidal anfle" },
  { code: "H66.9", en: "Otitis media", fr: "Otite moyenne", ht: "Zòrèy fè mal (otit)" },
  { code: "J20.9", en: "Acute bronchitis", fr: "Bronchite aiguë", ht: "Bwonchit" },
  { code: "J18.9", en: "Pneumonia", fr: "Pneumonie", ht: "Nemoni" },
  { code: "J45.9", en: "Asthma", fr: "Asthme", ht: "Opresyon (asm)" },
  { code: "J44.9", en: "Chronic obstructive pulmonary disease", fr: "BPCO", ht: "Maladi poumon kwonik (BPCO)" },
  // Chronic and cardiovascular
  { code: "I10", en: "High blood pressure", fr: "Hypertension artérielle", ht: "Tansyon wo" },
  { code: "I50.9", en: "Heart failure", fr: "Insuffisance cardiaque", ht: "Kè fatige (ensifizans kadyak)" },
  { code: "I21.9", en: "Heart attack", fr: "Infarctus du myocarde", ht: "Atak kè" },
  { code: "I64", en: "Stroke", fr: "Accident vasculaire cérébral", ht: "Kriz (AVC)" },
  { code: "E11.9", en: "Type 2 diabetes", fr: "Diabète de type 2", ht: "Dyabèt tip 2" },
  { code: "E10.9", en: "Type 1 diabetes", fr: "Diabète de type 1", ht: "Dyabèt tip 1" },
  { code: "E86", en: "Dehydration", fr: "Déshydratation", ht: "Dezidratasyon" },
  { code: "N18.9", en: "Chronic kidney disease", fr: "Insuffisance rénale chronique", ht: "Ren fatige (kwonik)" },
  { code: "G40.9", en: "Epilepsy", fr: "Épilepsie", ht: "Malkadi (epilepsi)" },
  { code: "D50.9", en: "Iron-deficiency anaemia", fr: "Anémie ferriprive", ht: "Anemi (mank fè)" },
  { code: "D57.0", en: "Sickle cell disease with crisis", fr: "Drépanocytose avec crise", ht: "Anemi falsifòm ak kriz" },
  { code: "D57.1", en: "Sickle cell disease", fr: "Drépanocytose", ht: "Anemi falsifòm" },
  // Nutrition
  { code: "E43", en: "Severe acute malnutrition", fr: "Malnutrition aiguë sévère", ht: "Malnitrisyon grav" },
  { code: "E44.0", en: "Moderate malnutrition", fr: "Malnutrition modérée", ht: "Malnitrisyon modere" },
  // Digestive
  { code: "K29.7", en: "Gastritis", fr: "Gastrite", ht: "Gastrit" },
  { code: "K35.8", en: "Acute appendicitis", fr: "Appendicite aiguë", ht: "Apendisit" },
  { code: "K59.0", en: "Constipation", fr: "Constipation", ht: "Konstipasyon" },
  { code: "K92.2", en: "Gastrointestinal bleeding", fr: "Hémorragie digestive", ht: "Senyen nan trip" },
  { code: "K02.9", en: "Dental caries", fr: "Carie dentaire", ht: "Dan pike" },
  // Pregnancy, birth and newborn
  { code: "Z34.9", en: "Normal pregnancy follow-up", fr: "Suivi de grossesse normale", ht: "Swivi gwosès nòmal" },
  { code: "O14.9", en: "Pre-eclampsia", fr: "Pré-éclampsie", ht: "Pre-eklanpsi" },
  { code: "O15.9", en: "Eclampsia", fr: "Éclampsie", ht: "Eklanpsi" },
  { code: "O20.0", en: "Threatened miscarriage", fr: "Menace d'avortement", ht: "Menas foskouch" },
  { code: "O03.9", en: "Miscarriage", fr: "Avortement spontané", ht: "Foskouch" },
  { code: "O72.1", en: "Postpartum haemorrhage", fr: "Hémorragie du post-partum", ht: "Senyen apre akouchman" },
  { code: "O85", en: "Puerperal sepsis", fr: "Infection puerpérale", ht: "Enfeksyon apre akouchman" },
  { code: "O80", en: "Normal delivery", fr: "Accouchement normal", ht: "Akouchman nòmal" },
  { code: "P07.3", en: "Preterm newborn", fr: "Nouveau-né prématuré", ht: "Tibebe fèt anvan lè" },
  { code: "P22.9", en: "Newborn respiratory distress", fr: "Détresse respiratoire du nouveau-né", ht: "Tibebe ki pa ka respire byen" },
  { code: "P36.9", en: "Newborn sepsis", fr: "Sepsis néonatal", ht: "Enfeksyon tibebe" },
  { code: "P59.9", en: "Newborn jaundice", fr: "Ictère néonatal", ht: "Lajònis tibebe" },
  // Mental health
  { code: "F32.9", en: "Depression", fr: "Dépression", ht: "Depresyon" },
  { code: "F41.1", en: "Anxiety", fr: "Anxiété généralisée", ht: "Enkyetid (anksyete)" },
  { code: "F43.1", en: "Post-traumatic stress", fr: "Stress post-traumatique", ht: "Chòk apre twomatis" },
  { code: "F20.9", en: "Schizophrenia", fr: "Schizophrénie", ht: "Eskizofreni" },
  // Injuries
  { code: "T14.1", en: "Open wound", fr: "Plaie ouverte", ht: "Blesi ouvè" },
  { code: "T14.2", en: "Fracture", fr: "Fracture", ht: "Zo kase" },
  { code: "S06.0", en: "Concussion", fr: "Commotion cérébrale", ht: "Kou nan tèt (komosyon)" },
  { code: "T30.0", en: "Burn", fr: "Brûlure", ht: "Boule" },
  { code: "T65.9", en: "Poisoning", fr: "Intoxication", ht: "Anpwazonnman" },
  { code: "T14.9", en: "Injury, unspecified", fr: "Traumatisme, sans précision", ht: "Blesi" },
  { code: "T74.1", en: "Physical abuse", fr: "Sévices physiques", ht: "Abi fizik" },
  { code: "T74.2", en: "Sexual abuse", fr: "Sévices sexuels", ht: "Abi seksyèl" },
  // Other common
  { code: "R50.9", en: "Fever, cause not found", fr: "Fièvre d'origine indéterminée", ht: "Lafyèv (koz pa jwenn)" },
  { code: "R51", en: "Headache", fr: "Céphalée", ht: "Tèt fè mal" },
  { code: "R10.4", en: "Abdominal pain", fr: "Douleur abdominale", ht: "Vant fè mal" },
  { code: "M54.5", en: "Low back pain", fr: "Lombalgie", ht: "Ren fè mal (do)" },
  { code: "M19.9", en: "Osteoarthritis", fr: "Arthrose", ht: "Doulè jwenti (atwoz)" },
  { code: "M10.9", en: "Gout", fr: "Goutte", ht: "Gout" },
  { code: "H10.9", en: "Conjunctivitis", fr: "Conjonctivite", ht: "Malozye" },
  { code: "T78.4", en: "Allergy", fr: "Allergie", ht: "Alèji" },
  { code: "Z00.0", en: "General check-up", fr: "Examen général", ht: "Egzamen jeneral" },
  { code: "Z23", en: "Vaccination", fr: "Vaccination", ht: "Vaksen" },
];

const byCode = new Map(ICD10_SHORTLIST.map((e) => [e.code, e]));

export function icdEntry(code: string): IcdEntry | undefined {
  return byCode.get(code.toUpperCase());
}

export function icdLabel(code: string, locale: "ht" | "fr" | "en"): string | null {
  const e = icdEntry(code);
  return e ? e[locale] : null;
}

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** Search the short list by code or by name in any of the three languages. */
export function searchIcd(query: string, limit = 15): IcdEntry[] {
  const q = fold(query.trim());
  if (!q) return [];
  const words = q.split(/\s+/);
  const scored: [IcdEntry, number][] = [];
  for (const e of ICD10_SHORTLIST) {
    const code = e.code.toLowerCase();
    let score = 0;
    if (code === q) score = 100;
    else if (code.startsWith(q)) score = 80;
    else {
      const text = fold(`${e.ht} ${e.fr} ${e.en}`);
      if (words.every((w) => text.includes(w))) score = words.some((w) => text.split(/[\s(/,-]+/).some((t) => t.startsWith(w))) ? 60 : 40;
    }
    if (score) scored.push([e, score]);
  }
  return scored.sort((a, b) => b[1] - a[1]).slice(0, limit).map(([e]) => e);
}
