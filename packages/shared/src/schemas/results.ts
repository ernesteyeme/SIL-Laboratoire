import { z } from 'zod';
import type { AnalysisStatus, OrderPriority, OrderStatus, ReportKind, ResultFlag, ResultSource, ResultType } from '../enums';
import { optionalText, paginationQuerySchema, reasonSchema } from './common';
import { COMPLEMENTARY_FORM_KINDS, type ComplementaryFormKind, type ComplementaryFormStatus } from '../complementary-forms';
import type { IsolateDto } from './antibiogram';
import { sectionStatsQuerySchema } from './statistics';
import type { PatientSummaryDto } from './orders';

export const saveResultsSchema = z
  .object({
    results: z
      .array(
        z
          .object({
            resultId: z.string().uuid(),
            /** Saisie brute : « 12,5 », « <40 », « Positif »… Chaîne vide = effacer. */
            value: z.string().max(500),
            comment: optionalText(500),
          })
          .strict(),
      )
      .min(1, 'Aucun résultat à enregistrer.')
      .max(200),
    /** Appareil utilisé (absent = inchangé, null = aucun) */
    equipmentId: z.string().uuid().nullish(),
  })
  .strict();
export type SaveResultsInput = z.infer<typeof saveResultsSchema>;

/** Validation unique des résultats (il n'y a plus de validation biologique distincte). */
export const validationSchema = z
  .object({
    /** Commentaire d'interprétation (imprimé sur les résultats) */
    comment: optionalText(1000),
  })
  .strict();
export type ValidationInput = z.infer<typeof validationSchema>;

/** Fiche complémentaire : les champs eux-mêmes sont contrôlés par checkComplementaryForm. */
export const saveComplementaryFormSchema = z
  .object({
    data: z.record(z.unknown()),
    /** Révision lue à l'écran : refus si quelqu'un d'autre a enregistré entre-temps */
    revision: z.number().int().min(0),
  })
  .strict();
export type SaveComplementaryFormInput = z.infer<typeof saveComplementaryFormSchema>;

export const exportComplementaryFormsQuerySchema = z.intersection(z.object({ kind: z.enum(COMPLEMENTARY_FORM_KINDS) }), sectionStatsQuerySchema);
export type ExportComplementaryFormsQuery = z.infer<typeof exportComplementaryFormsQuerySchema>;

export const resultReasonSchema = z.object({ reason: reasonSchema }).strict();
export type ResultReasonInput = z.infer<typeof resultReasonSchema>;

export const acknowledgeAlertSchema = z
  .object({
    /** Personne prévenue et moyen : « Dr Kabongo (prescripteur), par téléphone » */
    notifiedTo: z.string().trim().min(3, 'Indiquez la personne prévenue et le moyen utilisé.').max(200),
    note: optionalText(500),
  })
  .strict();
export type AcknowledgeAlertInput = z.infer<typeof acknowledgeAlertSchema>;

/** « ENTERED » inclut les examens validés techniquement avec l'ancien circuit à deux validations. */
export const WORKLIST_STATUSES = ['TO_ENTER', 'ENTERED', 'VALIDATED'] as const;

export const worklistQuerySchema = paginationQuerySchema.extend({
  sectionId: z.string().uuid().optional(),
  status: z.enum(WORKLIST_STATUSES).default('TO_ENTER'),
  q: optionalText(100),
});
export type WorklistQuery = z.infer<typeof worklistQuerySchema>;

/** Liste de transmission des échantillons : période de demande, un service ou tous ceux de la personne. */
export const transmissionListQuerySchema = z.intersection(z.object({ sectionId: z.string().uuid().optional() }), sectionStatsQuerySchema);
export type TransmissionListQuery = z.infer<typeof transmissionListQuerySchema>;

// ---------------------------------------------------------------------------
// DTO
// ---------------------------------------------------------------------------

export interface ResultDto {
  id: string;
  parameterId: string;
  parameterCode: string;
  parameterName: string;
  unit: string | null;
  resultType: ResultType;
  decimals: number | null;
  choices: string[];
  numericValue: number | null;
  qualifier: '<' | '>' | null;
  textValue: string | null;
  /** Valeur telle qu'affichée (« 12,5 », « <40 », « Positif ») */
  displayValue: string;
  flag: ResultFlag | null;
  reference: {
    low: number | null;
    high: number | null;
    criticalLow: number | null;
    criticalHigh: number | null;
    normalText: string | null;
    comment: string | null;
    /** Population de la plage : « Femmes, ≥ 18 ans » */
    label: string | null;
  } | null;
  comment: string | null;
  enteredBy: string | null;
  enteredAt: string | null;
  /** Dernier résultat validé du patient pour ce paramètre (antériorité) */
  /** Saisie manuelle ou valeur transmise par un automate (« enteredBy » porte alors le nom de l'automate) */
  source: ResultSource;
  previous: { displayValue: string; flag: ResultFlag | null; validatedAt: string } | null;
}

export interface CriticalAlertDto {
  id: string;
  resultId: string;
  parameterName: string;
  valueText: string;
  flag: ResultFlag;
  detectedAt: string;
  detectedBy: string | null;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  notifiedTo: string | null;
  note: string | null;
}

export interface AnalysisItemDto {
  id: string;
  examCode: string;
  examName: string;
  section: { id: string; name: string };
  /** Fiche complémentaire à remplir par le service (le contenu n'est servi qu'à celui-ci) */
  complementaryForm: ComplementaryFormKind | null;
  sampleNumber: string;
  sampleReceivedAt: string | null;
  /** Échéance de rendu : réception + délai de l'examen */
  dueAt: string | null;
  status: AnalysisStatus;
  version: number;
  hasReservation: boolean;
  reservations: string[];
  results: ResultDto[];
  /** Le service peut saisir un antibiogramme */
  antibiogramEnabled: boolean;
  isolates: IsolateDto[];
  alerts: CriticalAlertDto[];
  biologistComment: string | null;
  /** Appareil utilisé et technique (copies figées) */
  equipment: { id: string | null; name: string; technique: string } | null;
  technicalValidatedBy: string | null;
  technicalValidatedAt: string | null;
  validatedBy: string | null;
  validatedAt: string | null;
  amendments: { fromVersion: number; reason: string; amendedBy: string | null; amendedAt: string }[];
}

export interface ReportDto {
  id: string;
  number: string;
  version: number;
  kind: ReportKind;
  sha256: string;
  issuedAt: string;
  issuedBy: string | null;
  examCodes: string[];
  supersedesNumber: string | null;
}

export interface OrderResultsDto {
  order: {
    id: string;
    number: string;
    status: OrderStatus;
    priority: OrderPriority;
    createdAt: string;
    clinicalInfo: string | null;
    prescriberName: string | null;
  };
  patient: PatientSummaryDto;
  items: AnalysisItemDto[];
  /** Examens de la demande masqués car relevant de services où l'utilisateur n'est pas habilité */
  hiddenItems: number;
  reports: ReportDto[];
}

export interface WorklistItemDto {
  orderItemId: string;
  orderId: string;
  orderNumber: string;
  priority: OrderPriority;
  patient: PatientSummaryDto;
  examCode: string;
  examName: string;
  sectionName: string;
  sampleNumber: string;
  receivedAt: string | null;
  dueAt: string | null;
  overdue: boolean;
  status: AnalysisStatus;
  hasCritical: boolean;
  hasReservation: boolean;
  /** Fiche complémentaire ; null si l'examen n'en a pas */
  formStatus: ComplementaryFormStatus | null;
  /** Valeurs saisies (contrôle avant une validation groupée) */
  results: { id: string; parameterName: string; displayValue: string; unit: string | null; flag: ResultFlag | null }[];
  /** Un résumé par germe : « Escherichia coli — S : … · R : … » */
  antibiogram: string[];
}
