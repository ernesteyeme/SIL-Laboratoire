import { z } from 'zod';
import { optionalText, reasonSchema } from './common';
import { sectionStatsQuerySchema } from './statistics';

/** Interprétation d'un antibiotique, donnée par le laboratoire : SmartLIS ne la calcule pas. */
export const ANTIBIOGRAM_INTERPRETATIONS = ['S', 'I', 'R'] as const;
export type AntibiogramInterpretation = (typeof ANTIBIOGRAM_INTERPRETATIONS)[number];

/** Référentiel utilisé pour interpréter : « I » n'y a pas le même sens. */
export const ANTIBIOGRAM_STANDARDS = ['EUCAST', 'CLSI'] as const;
export type AntibiogramStandard = (typeof ANTIBIOGRAM_STANDARDS)[number];
export const ANTIBIOGRAM_STANDARD_LABELS: Record<AntibiogramStandard, string> = { EUCAST: 'CA-SFM / EUCAST', CLSI: 'CLSI' };

export function interpretationLabel(value: AntibiogramInterpretation, standard: AntibiogramStandard): string {
  if (value === 'S') return 'Sensible';
  if (value === 'R') return 'Résistant';
  return standard === 'EUCAST' ? 'Sensible à forte posologie' : 'Intermédiaire';
}

export const ANTIBIOGRAM_MAX_ISOLATES = 5;

/** Suggestions de saisie ; tout autre nom peut être tapé. */
export const GERM_SUGGESTIONS = [
  'Escherichia coli', 'Klebsiella pneumoniae', 'Klebsiella oxytoca', 'Enterobacter cloacae', 'Proteus mirabilis', 'Citrobacter freundii',
  'Serratia marcescens', 'Morganella morganii', 'Pseudomonas aeruginosa', 'Acinetobacter baumannii', 'Salmonella spp.', 'Salmonella Typhi',
  'Shigella spp.', 'Vibrio cholerae', 'Campylobacter spp.', 'Haemophilus influenzae', 'Neisseria gonorrhoeae', 'Neisseria meningitidis',
  'Staphylococcus aureus', 'Staphylocoque à coagulase négative', 'Staphylococcus saprophyticus', 'Streptococcus pneumoniae', 'Streptococcus pyogenes',
  'Streptococcus agalactiae', 'Enterococcus faecalis', 'Enterococcus faecium',
] as const;

// --- Liste des antibiotiques (catalogue) ---------------------------------------

const antibioticFields = {
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,10}$/, 'Code : 2 à 10 lettres ou chiffres.'),
  name: z.string().trim().min(2, 'Indiquez le nom de l’antibiotique.').max(100),
  family: z.string().trim().min(2, 'Indiquez la famille.').max(100),
};
export const createAntibioticSchema = z.object(antibioticFields).strict();
export type CreateAntibioticInput = z.infer<typeof createAntibioticSchema>;

export const updateAntibioticSchema = z
  .object({ name: antibioticFields.name.optional(), family: antibioticFields.family.optional(), isActive: z.boolean().optional(), reason: reasonSchema.optional() })
  .strict()
  .refine((d) => d.name !== undefined || d.family !== undefined || d.isActive !== undefined, 'Aucune modification fournie.');
export type UpdateAntibioticInput = z.infer<typeof updateAntibioticSchema>;

export interface AntibioticDto {
  id: string;
  code: string;
  name: string;
  family: string;
  isActive: boolean;
}

// --- Saisie de l'antibiogramme -------------------------------------------------

/** Diamètre d'inhibition en mm. */
const diameterSchema = z.number().int('Diamètre : nombre entier de mm.').min(0).max(99, 'Diamètre : 99 mm au plus.').nullable();

/** CMI en mg/L : « 0,5 », « ≤0,25 », « >32 ». */
export function normalizeMic(raw: string): string | null {
  const m = /^(<=|>=|≤|≥|<|>)?\s*(\d{1,4}(?:[.,]\d{1,4})?)$/.exec(raw.trim());
  if (!m) return null;
  const sign = m[1] === '<=' ? '≤' : m[1] === '>=' ? '≥' : (m[1] ?? '');
  return `${sign}${m[2].replace('.', ',')}`;
}
const micSchema = z
  .string()
  .trim()
  .max(20)
  .transform((v, ctx) => {
    if (v === '') return null;
    const mic = normalizeMic(v);
    if (mic === null) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'CMI : nombre attendu (ex. 0,5 ou ≤0,25).' });
    return mic;
  })
  .nullable();

export const saveAntibiogramSchema = z
  .object({
    /** Germes affichés au moment de la saisie : refuse d'écraser le travail d'un collègue. */
    baseIds: z.array(z.string().uuid()).max(ANTIBIOGRAM_MAX_ISOLATES),
    isolates: z
      .array(
        z
          .object({
            germ: z.string().trim().min(2, 'Indiquez le germe isolé.').max(150),
            /** Numération : « 10⁵ UFC/mL » */
            count: optionalText(60),
            standard: z.enum(ANTIBIOGRAM_STANDARDS, { errorMap: () => ({ message: 'Choisissez le référentiel d’interprétation.' }) }),
            comment: optionalText(500),
            lines: z
              .array(
                z
                  .object({
                    antibioticId: z.string().uuid(),
                    interpretation: z.enum(ANTIBIOGRAM_INTERPRETATIONS, { errorMap: () => ({ message: 'Choisissez S, I ou R.' }) }),
                    diameter: diameterSchema.default(null),
                    mic: micSchema.default(null),
                  })
                  .strict(),
              )
              .min(1, 'Renseignez au moins un antibiotique.')
              .max(80)
              .refine((l) => new Set(l.map((x) => x.antibioticId)).size === l.length, 'Un antibiotique est saisi deux fois.'),
          })
          .strict(),
      )
      .max(ANTIBIOGRAM_MAX_ISOLATES, `${ANTIBIOGRAM_MAX_ISOLATES} germes au plus.`),
  })
  .strict();
export type SaveAntibiogramInput = z.infer<typeof saveAntibiogramSchema>;
export type SaveAntibiogramBody = z.input<typeof saveAntibiogramSchema>;

export interface IsolateDto {
  id: string;
  germ: string;
  count: string | null;
  standard: AntibiogramStandard;
  comment: string | null;
  enteredBy: string | null;
  enteredAt: string;
  lines: { antibioticId: string; name: string; family: string; interpretation: AntibiogramInterpretation; diameter: number | null; mic: string | null }[];
}

/** « Escherichia coli — S : Imipénème · R : Ampicilline, Ciprofloxacine » */
export function antibiogramSummary(i: { germ: string; lines: { name: string; interpretation: string }[] }): string {
  const groups = ANTIBIOGRAM_INTERPRETATIONS.flatMap((v) => {
    const names = i.lines.filter((l) => l.interpretation === v).map((l) => l.name);
    return names.length > 0 ? [`${v} : ${names.join(', ')}`] : [];
  });
  return `${i.germ} — ${groups.join(' · ')}`;
}

// --- Rapport des résistances ----------------------------------------------------

/** En dessous de cet effectif, un pourcentage de résistance est signalé comme fragile. */
export const RESISTANCE_MIN_TESTED = 30;

export const resistanceQuerySchema = sectionStatsQuerySchema.and(
  z.object({
    /** Vide : tous les services visibles */
    sectionId: z.string().uuid().optional(),
    /** FIRST : première souche de chaque patient pour un même germe ; ALL : toutes les souches */
    isolates: z.enum(['FIRST', 'ALL']).default('FIRST'),
  }),
);
export type ResistanceQuery = z.infer<typeof resistanceQuerySchema>;

export interface ResistanceCell {
  antibioticId: string;
  tested: number;
  s: number;
  i: number;
  r: number;
}

export interface ResistanceReportDto {
  period: { from: string; to: string };
  generatedAt: string;
  sections: { id: string; name: string }[];
  mode: 'FIRST' | 'ALL';
  /** Souches prises en compte */
  isolates: number;
  /** Souches répétées écartées (même patient, même germe) */
  repeated: number;
  patients: number;
  standards: Record<AntibiogramStandard, number>;
  /** Antibiotiques testés au moins une fois, dans l'ordre du catalogue */
  antibiotics: { id: string; code: string; name: string; family: string }[];
  germs: { germ: string; isolates: number; cells: ResistanceCell[] }[];
}

/** % de résistance arrondi à l'unité ; null si l'antibiotique n'a pas été testé. */
export function resistancePercent(c: { tested: number; r: number } | undefined): number | null {
  return c && c.tested > 0 ? Math.round((100 * c.r) / c.tested) : null;
}
