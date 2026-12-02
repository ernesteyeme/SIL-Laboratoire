/**
 * Format du code patient automatique, choisi par l'administrateur.
 *
 * Le format mêle du texte libre (lettres, chiffres, - / _ .) et des balises :
 *   {AAAA} année · {AA} année sur 2 chiffres · {MM} mois · {JJ} jour
 *   {NNNN…} numéro d'ordre complété par des zéros (3 à 10 « N », obligatoire, une seule fois)
 * Exemples : PAT-{NNNNNN} → PAT-000123 · KIN/{AAAA}/{NNNNN} → KIN/2026/00042 · {AA}{MM}{NNNN} → 26120007
 */
export const PATIENT_CODE_RESETS = ['NEVER', 'YEARLY', 'MONTHLY', 'DAILY'] as const;
export type PatientCodeReset = (typeof PATIENT_CODE_RESETS)[number];
export const PATIENT_CODE_RESET_LABELS: Record<PatientCodeReset, string> = {
  NEVER: 'Jamais (numérotation continue)',
  YEARLY: 'Chaque année',
  MONTHLY: 'Chaque mois',
  DAILY: 'Chaque jour',
};

export const DEFAULT_PATIENT_CODE_PATTERN = 'PAT-{NNNNNN}';
/** Longueur maximale d'un code patient (colonne de la base). */
export const PATIENT_CODE_MAX_LENGTH = 20;

const TOKEN = /\{(AAAA|AA|MM|JJ|N+)\}/g;

/** Erreur de format (texte en français) ou null si le format est valide. */
export function patientCodePatternError(pattern: string, reset: PatientCodeReset): string | null {
  const p = pattern.trim();
  if (p.length === 0) return 'Le format est obligatoire.';
  const sequences = [...p.matchAll(/\{(N+)\}/g)];
  if (sequences.length !== 1) return 'Le format doit contenir le numéro d’ordre une fois, par exemple {NNNNNN}.';
  const digits = sequences[0][1].length;
  if (digits < 3 || digits > 10) return 'Le numéro d’ordre compte de 3 à 10 chiffres ({NNN} à {NNNNNNNNNN}).';
  const literal = p.replace(TOKEN, '');
  if (/[{}]/.test(literal)) return 'Balise inconnue : utilisez {AAAA}, {AA}, {MM}, {JJ} et {NNN…}.';
  if (!/^[A-Za-z0-9\-/_.]*$/.test(literal)) return 'Texte autorisé : lettres sans accent, chiffres et - / _ .';
  if (formatPatientCode(p, 1, new Date(Date.UTC(2026, 0, 1))).length > PATIENT_CODE_MAX_LENGTH) {
    return `Le code produit dépasserait ${PATIENT_CODE_MAX_LENGTH} caractères.`;
  }
  const hasYear = /\{(AAAA|AA)\}/.test(p);
  if (reset === 'YEARLY' && !hasYear) return 'Remise à zéro annuelle : ajoutez l’année ({AAAA} ou {AA}) pour que les codes restent uniques.';
  if (reset === 'MONTHLY' && !(hasYear && p.includes('{MM}'))) return 'Remise à zéro mensuelle : ajoutez l’année et le mois ({AA}{MM}).';
  if (reset === 'DAILY' && !(hasYear && p.includes('{MM}') && p.includes('{JJ}'))) return 'Remise à zéro quotidienne : ajoutez l’année, le mois et le jour.';
  return null;
}

/** Date « civile » (jour local du laboratoire) : composants AAAA, MM, JJ. */
export interface CivilDate {
  year: string;
  month: string;
  day: string;
}

function civil(date: Date | CivilDate): CivilDate {
  if (!(date instanceof Date)) return date;
  return {
    year: String(date.getUTCFullYear()),
    month: String(date.getUTCMonth() + 1).padStart(2, '0'),
    day: String(date.getUTCDate()).padStart(2, '0'),
  };
}

/** Code produit par le format pour le numéro d'ordre `sequence` à la date donnée. */
export function formatPatientCode(pattern: string, sequence: number, date: Date | CivilDate): string {
  const d = civil(date);
  return pattern.trim().replace(TOKEN, (_m, token: string) => {
    switch (token) {
      case 'AAAA':
        return d.year;
      case 'AA':
        return d.year.slice(2);
      case 'MM':
        return d.month;
      case 'JJ':
        return d.day;
      default:
        return String(sequence).padStart(token.length, '0');
    }
  }).toUpperCase();
}

/** Période du compteur : la numérotation repart de 1 à chaque nouvelle période. */
export function patientCodePeriod(reset: PatientCodeReset, date: CivilDate): string {
  switch (reset) {
    case 'YEARLY':
      return date.year;
    case 'MONTHLY':
      return `${date.year}-${date.month}`;
    case 'DAILY':
      return `${date.year}-${date.month}-${date.day}`;
    default:
      return 'ALL';
  }
}
