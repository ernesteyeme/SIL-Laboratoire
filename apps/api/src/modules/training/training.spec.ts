import { addMonths, ROLES } from '@lims/shared';
import { TRAINING_LESSONS } from './training.content';
import { authorizationStatus, grade, isRequired, lessonStatus } from './training.rules';

const now = new Date('2026-12-26T09:00:00Z');
const lesson = { id: 'x', version: 2, quiz: TRAINING_LESSONS[0].quiz };
const right = lesson.quiz.map((q) => q.answer);
const attempt = (passed: boolean, takenAt: string, lessonVersion = 2) => ({ lessonId: 'x', lessonVersion, passed, takenAt: new Date(takenAt) });

describe('Contenu de la formation', () => {
  it('identifiants uniques, cinq questions par leçon, bonnes réponses existantes', () => {
    expect(new Set(TRAINING_LESSONS.map((l) => l.id)).size).toBe(TRAINING_LESSONS.length);
    for (const l of TRAINING_LESSONS) {
      expect(l.id.length).toBeLessThanOrEqual(40);
      expect(l.quiz).toHaveLength(5);
      for (const q of l.quiz) {
        expect(q.options[q.answer]).toBeDefined();
        expect(new Set(q.options).size).toBe(q.options.length);
      }
    }
  });
  it('chaque rôle a au moins une leçon de son métier', () => {
    for (const role of ROLES) expect(TRAINING_LESSONS.some((l) => l.roles && isRequired(l, [role]))).toBe(true);
  });
});

describe('Quiz', () => {
  it('réussi à partir de 80 %', () => {
    expect(grade(lesson, right)).toEqual({ score: 5, total: 5, passed: true });
    const wrong = (n: number) => right.map((a, i) => (i < n ? (a + 1) % 3 : a));
    expect(grade(lesson, wrong(1)).passed).toBe(true);
    expect(grade(lesson, wrong(2)).passed).toBe(false);
  });
});

describe('État d’une leçon', () => {
  it('à faire, à refaire, réussie', () => {
    expect(lessonStatus(lesson, [], now).status).toBe('TODO');
    expect(lessonStatus(lesson, [attempt(false, '2026-12-01')], now).status).toBe('FAILED');
    expect(lessonStatus(lesson, [attempt(false, '2026-12-20'), attempt(true, '2026-12-01')], now).status).toBe('PASSED');
  });
  it('à renouveler après 12 mois ou si le contenu a changé', () => {
    expect(lessonStatus(lesson, [attempt(true, '2025-12-26T08:00:00Z')], now).status).toBe('RENEW');
    expect(lessonStatus(lesson, [attempt(true, '2026-12-01', 1)], now).status).toBe('RENEW');
  });
  it('mois ajoutés sans déborder', () => {
    expect(addMonths(new Date('2026-08-31T00:00:00Z'), 6).toISOString()).toBe('2027-02-28T00:00:00.000Z');
    expect(addMonths(new Date('2024-02-29T00:00:00Z'), 12).toISOString()).toBe('2025-02-28T00:00:00.000Z');
  });
});

describe('Habilitation', () => {
  const granted = { roles: ['TECHNICIEN' as const], sections: ['Hématologie'], expiresAt: new Date('2027-06-01'), revokedAt: null };
  const current = { roles: ['TECHNICIEN' as const], sections: ['Hématologie'] };
  it('valide, expirée, retirée ou absente', () => {
    expect(authorizationStatus(granted, current, now)).toBe('VALID');
    expect(authorizationStatus({ ...granted, expiresAt: now }, current, now)).toBe('EXPIRED');
    expect(authorizationStatus({ ...granted, revokedAt: now }, current, now)).toBe('REVOKED');
    expect(authorizationStatus(null, current, now)).toBe('NONE');
  });
  it('ne couvre ni un nouveau rôle ni un nouveau service', () => {
    expect(authorizationStatus(granted, { ...current, roles: ['TECHNICIEN', 'BIOLOGISTE'] }, now)).toBe('ROLE_CHANGED');
    expect(authorizationStatus(granted, { ...current, sections: ['Hématologie', 'Biochimie'] }, now)).toBe('ROLE_CHANGED');
  });
});
