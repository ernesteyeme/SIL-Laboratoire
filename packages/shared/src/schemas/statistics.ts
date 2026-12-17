import { z } from 'zod';
import type { ResultFlag, ResultType, Sex } from '../enums';
import { isValidIsoDate, parseIsoDate } from '../clinical';
import { MAX_INDICATOR_PERIOD_DAYS } from './quality';

/**
 * Rapports et statistiques par service (section du laboratoire) : activité, répartition des résultats,
 * délais et registre détaillé. Un technicien ou un biologiste ne consulte que ses services.
 */
export const sectionStatsQuerySchema = z
  .object({
    from: z.string().refine(isValidIsoDate, 'Date invalide (AAAA-MM-JJ).'),
    to: z.string().refine(isValidIsoDate, 'Date invalide (AAAA-MM-JJ).'),
  })
  .refine((v) => v.from <= v.to, { message: 'La date de début doit précéder la date de fin.', path: ['to'] })
  .refine(
    (v) => !isValidIsoDate(v.from) || !isValidIsoDate(v.to) || (parseIsoDate(v.to).getTime() - parseIsoDate(v.from).getTime()) / 86_400_000 < MAX_INDICATOR_PERIOD_DAYS,
    { message: `Période limitée à ${MAX_INDICATOR_PERIOD_DAYS} jours.`, path: ['to'] },
  );
export type SectionStatsQuery = z.infer<typeof sectionStatsQuerySchema>;

export const sectionRegisterQuerySchema = z
  .object({
    from: z.string().refine(isValidIsoDate, 'Date invalide (AAAA-MM-JJ).'),
    to: z.string().refine(isValidIsoDate, 'Date invalide (AAAA-MM-JJ).'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
    /** Recherche : code ou nom du patient, n° de demande, code d'examen ou de paramètre */
    q: z.string().trim().max(100).optional(),
    /** Filtre d'interprétation : anormaux (hors normes) ou critiques seulement */
    flag: z.enum(['ALL', 'ABNORMAL', 'CRITICAL']).default('ALL'),
  })
  .refine((v) => v.from <= v.to, { message: 'La date de début doit précéder la date de fin.', path: ['to'] });
export type SectionRegisterQuery = z.infer<typeof sectionRegisterQuerySchema>;

export interface StatsSectionDto {
  id: string;
  name: string;
}

export interface SectionStatsDto {
  section: StatsSectionDto;
  period: { from: string; to: string };
  generatedAt: string;
  activity: {
    /** Demandes comportant au moins un examen du service, enregistrées sur la période */
    orders: number;
    /** Patients distincts de ces demandes */
    patients: number;
    examsRequested: number;
    examsValidated: number;
    /** Examens du service en cours à l'instant (reçus, non validés) */
    examsPendingNow: number;
    samplesReceived: number;
    samplesRejected: number;
    byExam: { examCode: string; examName: string; requested: number; validated: number; pendingNow: number }[];
    /** Par jour (période ≤ 62 jours) ou par mois (au-delà) : `bucket` = AAAA-MM-JJ ou AAAA-MM */
    byPeriod: { bucket: string; requested: number; validated: number }[];
    granularity: 'day' | 'month';
  };
  results: {
    byParameter: {
      examCode: string;
      parameterCode: string;
      parameterName: string;
      unit: string | null;
      resultType: ResultType;
      total: number;
      normal: number;
      low: number;
      high: number;
      criticalLow: number;
      criticalHigh: number;
      abnormal: number;
      /** Sans interprétation (pas de valeur de référence) */
      notInterpreted: number;
      min: number | null;
      max: number | null;
      mean: number | null;
      median: number | null;
      /** Valeurs qualitatives les plus fréquentes (texte, liste de choix) */
      topValues: { value: string; count: number }[];
    }[];
    criticalAlerts: number;
  };
  delays: {
    overall: { count: number; medianHours: number | null; p90Hours: number | null; withinTargetPercent: number | null };
    byExam: { examCode: string; examName: string; targetHours: number; count: number; medianHours: number | null; p90Hours: number | null; withinTargetPercent: number | null }[];
    overdueNow: number;
    rejectionsByType: { type: string; count: number }[];
  };
}

export interface SectionRegisterRowDto {
  validatedAt: string;
  orderNumber: string;
  patientCode: string;
  patientName: string;
  sex: Sex;
  age: string | null;
  examCode: string;
  examName: string;
  parameterCode: string;
  parameterName: string;
  value: string;
  unit: string | null;
  flag: ResultFlag | null;
  reference: string | null;
  validatedBy: string | null;
}
