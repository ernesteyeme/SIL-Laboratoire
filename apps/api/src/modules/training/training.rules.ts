import {
  addMonths,
  TRAINING_PASS_PERCENT,
  TRAINING_VALIDITY_MONTHS,
  type Role,
  type TrainingAuthorizationStatus,
  type TrainingLessonStatus,
} from '@lims/shared';
import type { TrainingLesson } from './training.content';

export interface AttemptRow {
  lessonId: string;
  lessonVersion: number;
  passed: boolean;
  takenAt: Date;
}

export function isRequired(lesson: Pick<TrainingLesson, 'roles'>, roles: readonly Role[]): boolean {
  return !lesson.roles || lesson.roles.some((r) => roles.includes(r));
}

export function grade(lesson: Pick<TrainingLesson, 'quiz'>, answers: number[]): { score: number; total: number; passed: boolean } {
  const total = lesson.quiz.length;
  const score = lesson.quiz.filter((q, i) => q.answer === answers[i]).length;
  return { score, total, passed: score * 100 >= total * TRAINING_PASS_PERCENT };
}

/** État d'une leçon : la dernière réussite compte, si elle porte sur le contenu actuel et date de moins de 12 mois. */
export function lessonStatus(lesson: Pick<TrainingLesson, 'id' | 'version'>, attempts: AttemptRow[], now: Date): { status: TrainingLessonStatus; validUntil: Date | null } {
  const own = attempts.filter((a) => a.lessonId === lesson.id);
  if (own.length === 0) return { status: 'TODO', validUntil: null };
  const success = own.filter((a) => a.passed).sort((a, b) => b.takenAt.getTime() - a.takenAt.getTime())[0];
  if (!success) return { status: 'FAILED', validUntil: null };
  const validUntil = addMonths(success.takenAt, TRAINING_VALIDITY_MONTHS);
  return { status: success.lessonVersion === lesson.version && validUntil > now ? 'PASSED' : 'RENEW', validUntil };
}

/** Une habilitation ne couvre que les rôles et les services pour lesquels elle a été délivrée. */
export function authorizationStatus(
  latest: { roles: Role[]; sections: string[]; expiresAt: Date; revokedAt: Date | null } | null,
  current: { roles: Role[]; sections: string[] },
  now: Date,
): TrainingAuthorizationStatus {
  if (!latest) return 'NONE';
  if (latest.revokedAt) return 'REVOKED';
  if (latest.expiresAt <= now) return 'EXPIRED';
  const covered = current.roles.every((r) => latest.roles.includes(r)) && current.sections.every((s) => latest.sections.includes(s));
  return covered ? 'VALID' : 'ROLE_CHANGED';
}
