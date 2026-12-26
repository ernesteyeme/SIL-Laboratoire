import { z } from 'zod';
import type { Role } from '../enums';

/** Pourcentage de bonnes réponses nécessaire pour réussir une leçon. */
export const TRAINING_PASS_PERCENT = 80;
/** Durée de validité d'une leçon réussie et d'une habilitation. */
export const TRAINING_VALIDITY_MONTHS = 12;
/** Rôles qui suivent la formation du personnel et délivrent les habilitations. */
export const TRAINING_MANAGE_ROLES = ['ADMIN', 'QUALITE'] as const satisfies readonly Role[];

export const TRAINING_LESSON_STATUSES = ['TODO', 'FAILED', 'PASSED', 'RENEW'] as const;
export type TrainingLessonStatus = (typeof TRAINING_LESSON_STATUSES)[number];
export const TRAINING_LESSON_STATUS_LABELS: Record<TrainingLessonStatus, string> = {
  TODO: 'À faire',
  FAILED: 'Quiz à refaire',
  PASSED: 'Réussie',
  RENEW: 'À renouveler',
};

export const TRAINING_AUTHORIZATION_STATUSES = ['NONE', 'VALID', 'EXPIRED', 'REVOKED', 'ROLE_CHANGED'] as const;
export type TrainingAuthorizationStatus = (typeof TRAINING_AUTHORIZATION_STATUSES)[number];
export const TRAINING_AUTHORIZATION_STATUS_LABELS: Record<TrainingAuthorizationStatus, string> = {
  NONE: 'Non habilité',
  VALID: 'Habilité',
  EXPIRED: 'Expirée',
  REVOKED: 'Retirée',
  ROLE_CHANGED: 'Rôle changé',
};

export const trainingAttemptSchema = z.object({ answers: z.array(z.number().int().min(0).max(9)).min(1).max(30) }).strict();
export type TrainingAttemptInput = z.infer<typeof trainingAttemptSchema>;

export const trainingAuthorizationSchema = z
  .object({ note: z.string().trim().min(5, 'Décrivez l’exercice pratique observé (5 caractères au moins).').max(500) })
  .strict();
export type TrainingAuthorizationInput = z.infer<typeof trainingAuthorizationSchema>;

export const trainingRevokeSchema = z.object({ reason: z.string().trim().min(5, 'Motif obligatoire (5 caractères au moins).').max(500) }).strict();
export type TrainingRevokeInput = z.infer<typeof trainingRevokeSchema>;

/** Ajoute des mois à une date ; le dernier jour du mois est respecté (31 août + 6 mois = 28 ou 29 février). */
export function addMonths(date: Date, months: number): Date {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

// ---------------------------------------------------------------------------
// DTO
// ---------------------------------------------------------------------------

export interface TrainingStep {
  title: string;
  items: string[];
}

export interface TrainingLessonDto {
  id: string;
  title: string;
  minutes: number;
  /** Leçon exigée par les rôles du compte */
  required: boolean;
  /** Rôles concernés ; null = tout le personnel */
  roles: Role[] | null;
  steps: TrainingStep[];
  warning: string;
  practice: string;
  link: { to: string; label: string } | null;
  /** Questions sans les bonnes réponses */
  quiz: { question: string; options: string[] }[];
  status: TrainingLessonStatus;
  attempts: number;
  lastScore: { score: number; total: number; takenAt: string } | null;
  validUntil: string | null;
}

export interface TrainingAuthorizationDto {
  id: string;
  user: { id: string; fullName: string; username: string };
  roles: Role[];
  sections: string[];
  note: string;
  lessons: string[];
  grantedBy: string;
  grantedAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokeReason: string | null;
}

export interface MyTrainingDto {
  lessons: TrainingLessonDto[];
  required: number;
  passed: number;
  authorizationStatus: TrainingAuthorizationStatus;
  authorization: TrainingAuthorizationDto | null;
}

export interface TrainingAttemptResultDto {
  score: number;
  total: number;
  passed: boolean;
  /** Une entrée par question ; la bonne réponse et l'explication ne sont données qu'après réussite. */
  corrections: { correct: boolean; answer: number | null; why: string | null }[];
}

export interface TrainingProgressDto {
  user: { id: string; fullName: string; username: string };
  roles: Role[];
  sections: string[];
  required: number;
  passed: number;
  missing: string[];
  authorizationStatus: TrainingAuthorizationStatus;
  authorization: TrainingAuthorizationDto | null;
  /** L'habilitation peut être délivrée par la personne connectée */
  canAuthorize: boolean;
}
