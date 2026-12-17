import type { Prisma } from '../../generated/prisma/client';

/**
 * Recherche par code patient : code complet ou partiel, majuscules ou minuscules
 * (« PAT-000123 », « pat-000123 », « 000123 », « 123 », ou une partie d'un format libre « KIN/2026/00012 »).
 * Un seul caractère ne cherche que le code exact, pour ne pas ramener tous les dossiers.
 */
export function patientCodeWhere(q: string): Prisma.PatientWhereInput {
  const term = q.trim();
  return term.length >= 2 ? { code: { contains: term, mode: 'insensitive' } } : { code: { equals: term.toUpperCase() } };
}

/** Met en tête de liste le dossier dont le code est exactement celui recherché. */
export function exactCodeFirst<T extends { code: string }>(rows: T[], q: string | undefined): T[] {
  const term = q?.trim().toUpperCase();
  if (!term) return rows;
  const i = rows.findIndex((r) => r.code.toUpperCase() === term);
  return i > 0 ? [rows[i], ...rows.slice(0, i), ...rows.slice(i + 1)] : rows;
}
