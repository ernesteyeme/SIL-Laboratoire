import { z } from 'zod';
import { optionalText, reasonSchema } from './common';
import { PATIENT_CODE_RESETS, patientCodePatternError, type PatientCodeReset } from '../patient-code';

/** Liste d'options : sans vide ni doublon (casse ignorée), 100 caractères et 100 valeurs au plus. */
const optionList = z
  .array(z.string().trim().max(100, '100 caractères au plus par valeur.'))
  .max(100, '100 valeurs au plus.')
  .transform((list) => {
    const seen = new Set<string>();
    return list.filter((v) => v !== '' && !seen.has(v.toLowerCase()) && seen.add(v.toLowerCase()));
  });

export const labSettingsSchema = z
  .object({
    name: z.string().trim().min(2, 'Le nom du laboratoire est obligatoire.').max(200),
    shortName: optionalText(50),
    /** Organisme de tutelle, imprimé au-dessus du nom du laboratoire (absent = inchangé) */
    parentOrganization: optionalText(200),
    address: optionalText(300),
    city: optionalText(100),
    country: optionalText(100),
    phone: optionalText(50),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(254)
      .nullish()
      .transform((v) => (v === undefined ? undefined : v === null || v === '' ? null : v))
      .refine((v) => v == null || z.string().email().safeParse(v).success, 'Adresse e-mail invalide.'),
    accreditationNumber: optionalText(100),
    accreditationBody: optionalText(200),
    directorName: optionalText(200),
    reportFooter: optionalText(2000),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, 'Code devise ISO 4217 attendu (ex. CDF, USD).'),
    timezone: z.string().trim().min(3).max(64),
    /** Si vrai, un échantillon ne peut être prélevé qu'après paiement complet (sauf demande urgente). */
    requirePaymentBeforeCollection: z.boolean().default(false),
    /** Caisse bi-devise CDF/USD : la devise de base (tarifs, comptabilité) est `currency`, l'autre est acceptée au taux du jour. */
    secondaryCurrencyEnabled: z.boolean().default(false),
    /**
     * Devise de saisie des tarifs du catalogue (absent = inchangée). Si c'est la devise secondaire (ex. USD),
     * les tarifs sont convertis en devise de base au taux du jour à l'enregistrement de la demande.
     */
    priceCurrency: z.enum(['CDF', 'USD']).nullable().optional(),
    /** Format du code patient automatique (absent = inchangé) */
    patientCodePattern: z.string().trim().toUpperCase().max(40).optional(),
    /** Remise à zéro du numéro d'ordre (absent = inchangée) */
    patientCodeReset: z.enum(PATIENT_CODE_RESETS).optional(),
    /** Listes déroulantes de la fiche patient (absentes = inchangées) */
    professionOptions: optionList.optional(),
    samplingPlaceOptions: optionList.optional(),
    patientCategoryOptions: optionList.optional(),
    /** Champ calculé renvoyé par l'API (prochain code) : accepté et ignoré lors d'un renvoi tel quel */
    nextPatientCode: z.string().max(40).optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.patientCodePattern === undefined && d.patientCodeReset === undefined) return;
    if (d.patientCodePattern === undefined || d.patientCodeReset === undefined) {
      ctx.addIssue({ code: 'custom', path: ['patientCodePattern'], message: 'Format et remise à zéro vont ensemble.' });
      return;
    }
    const error = patientCodePatternError(d.patientCodePattern, d.patientCodeReset);
    if (error) ctx.addIssue({ code: 'custom', path: ['patientCodePattern'], message: error });
  })
  .refine((d) => !d.secondaryCurrencyEnabled || d.currency === 'CDF' || d.currency === 'USD', {
    message: 'La caisse bi-devise exige une devise de base CDF ou USD.',
    path: ['secondaryCurrencyEnabled'],
  })
  .refine((d) => !d.priceCurrency || d.priceCurrency === d.currency || (d.secondaryCurrencyEnabled && (d.currency === 'CDF' || d.currency === 'USD')), {
    message: 'Des tarifs dans une autre devise que la devise de base exigent la caisse bi-devise CDF/USD.',
    path: ['priceCurrency'],
  });

export type LabSettingsInput = z.infer<typeof labSettingsSchema>;
export type LabSettingsFormValues = z.input<typeof labSettingsSchema>;

export interface LabSettingsDto {
  name: string;
  shortName: string | null;
  parentOrganization: string | null;
  address: string | null;
  city: string | null;
  country: string | null;
  phone: string | null;
  email: string | null;
  accreditationNumber: string | null;
  accreditationBody: string | null;
  directorName: string | null;
  reportFooter: string | null;
  currency: string;
  timezone: string;
  requirePaymentBeforeCollection: boolean;
  secondaryCurrencyEnabled: boolean;
  /** Devise secondaire effective (CDF ou USD), null si caisse mono-devise */
  secondaryCurrency: string | null;
  /** Devise de saisie des tarifs du catalogue (devise de base ou devise secondaire) */
  priceCurrency: string;
  patientCodePattern: string;
  patientCodeReset: PatientCodeReset;
  /** Code qui sera attribué au prochain patient enregistré */
  nextPatientCode: string;
  /** Logo du laboratoire enregistré (imprimé en tête des résultats) */
  hasLogo: boolean;
  /** Listes de la fiche patient (listes de départ si aucune n'a été enregistrée) */
  professionOptions: string[];
  samplingPlaceOptions: string[];
  patientCategoryOptions: string[];
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Logo du laboratoire
// ---------------------------------------------------------------------------

export const LAB_LOGO_MIME_TYPES = ['image/png', 'image/jpeg'] as const;
export type LabLogoMimeType = (typeof LAB_LOGO_MIME_TYPES)[number];
/** Taille maximale du fichier image (1 Mo). */
export const LAB_LOGO_MAX_BYTES = 1024 * 1024;

export const labLogoSchema = z
  .object({
    mimeType: z.enum(LAB_LOGO_MIME_TYPES, { message: 'Le logo doit être une image PNG ou JPEG.' }),
    /** Contenu de l'image encodé en base64 (sans préfixe data:) */
    contentBase64: z
      .string()
      .min(1, 'Fichier vide.')
      .max(Math.ceil((LAB_LOGO_MAX_BYTES * 4) / 3) + 4, 'Le logo ne doit pas dépasser 1 Mo.')
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Contenu de l’image illisible.'),
  })
  .strict();
export type LabLogoInput = z.infer<typeof labLogoSchema>;

// ---------------------------------------------------------------------------
// Remise à zéro des données d'activité
// ---------------------------------------------------------------------------

export const ACTIVITY_RESET_WORD = 'VIDER';

export const activityResetSchema = z
  .object({
    confirmation: z.string().refine((v) => v === ACTIVITY_RESET_WORD, `Tapez ${ACTIVITY_RESET_WORD} en majuscules.`),
    reason: reasonSchema,
    password: z.string().min(1, 'Saisissez votre mot de passe.').max(200),
  })
  .strict();
export type ActivityResetInput = z.infer<typeof activityResetSchema>;

/** Nombre de lignes que la remise à zéro supprimerait. */
export interface ActivityCountsDto {
  patients: number;
  orders: number;
  samples: number;
  results: number;
  invoices: number;
  payments: number;
  cashSessions: number;
  cashOperations: number;
  journalEntries: number;
  payrollAdvances: number;
  payrollSlips: number;
  auditEntries: number;
  /** Toutes les tables vidées, y compris celles qui ne sont pas détaillées. */
  total: number;
}

export interface ActivityResetDto {
  /** Schéma PostgreSQL qui garde la copie des données supprimées. */
  archive: string;
  deleted: ActivityCountsDto;
}
