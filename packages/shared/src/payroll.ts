/**
 * Calcul de la paie en centimes entiers (jamais en virgule flottante).
 *
 *   Prime = enveloppe mensuelle × pourcentage de l'agent
 *   Net   = prime − absences − sanction − avances et prêts
 *
 * Une paie peut avoir une enveloppe en CDF et une autre en USD : chaque devise est calculée séparément.
 * Une avance est retenue dans sa devise si la paie en a une enveloppe, sinon dans l'autre, au taux du mois.
 */
import { convertCents, percentToBasisPoints } from './money';

/** « 250,5 » avec `decimals` = 2 → 25050n. Lève une erreur si le format est invalide. */
function toScaled(value: string | number, decimals: number): bigint {
  const s = String(value).trim().replace(/\s/g, '').replace(',', '.');
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  const fraction = (m?.[2] ?? '').replace(/0+$/, '');
  if (!m || fraction.length > decimals) throw new Error(`Valeur invalide : ${value}`);
  return BigInt(m[1] + fraction.padEnd(decimals, '0'));
}

const divRound = (n: bigint, d: bigint): bigint => (n * 2n + d) / (d * 2n);

/**
 * Répartit l'enveloppe de primes : chaque agent reçoit enveloppe × pourcentage.
 * Les centimes d'arrondi vont aux plus grands restes, pour que la somme des primes soit exactement
 * enveloppe × total des pourcentages (donc l'enveloppe entière si le total vaut 100 %).
 */
export function distributeBonus(envelopeCents: number, percents: (string | number)[]): number[] {
  const env = BigInt(envelopeCents);
  const points = percents.map((p) => BigInt(percentToBasisPoints(p)));
  const shares = points.map((bp, i) => ({ i, cents: (env * bp) / 10_000n, rest: (env * bp) % 10_000n }));
  const target = divRound(env * points.reduce((a, b) => a + b, 0n), 10_000n);
  let missing = target - shares.reduce((a, s) => a + s.cents, 0n);
  for (const s of [...shares].sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1))) {
    if (missing <= 0n) break;
    s.cents += 1n;
    missing -= 1n;
  }
  return shares.map((s) => Number(s.cents));
}

/** Retenue pour absence : prime × jours d'absence / jours ouvrés, au plus la prime. */
export function absenceDeductionCents(bonusCents: number, absenceDays: string | number, workingDays: number): number {
  const tenths = toScaled(absenceDays, 1);
  return Math.min(bonusCents, Number(divRound(BigInt(bonusCents) * tenths, BigInt(workingDays) * 10n)));
}

export interface AdvanceDue {
  id: string;
  balanceCents: number;
  installmentCents: number;
  /** Montant imposé dans le brouillon ; null = retenue automatique */
  manualCents: number | null;
}

/**
 * Retenues sur avances et prêts. Un montant saisi à la main est respecté (au plus le solde) ; une retenue automatique
 * vaut la mensualité, limitée au solde et à ce qui reste disponible pour que le net ne devienne pas négatif.
 */
export function allocateRepayments(availableCents: number, advances: AdvanceDue[]): { id: string; cents: number; isManual: boolean }[] {
  const manual = (a: AdvanceDue) => Math.min(a.manualCents ?? 0, a.balanceCents);
  let left = Math.max(0, availableCents - advances.reduce((s, a) => s + manual(a), 0));
  return advances.map((a) => {
    if (a.manualCents !== null) return { id: a.id, cents: manual(a), isManual: true };
    const cents = Math.min(a.installmentCents, a.balanceCents, left);
    left -= cents;
    return { id: a.id, cents, isManual: false };
  });
}

export interface SlipInput {
  bonusCents: number;
  absenceDays: string | number;
  workingDays: number;
  sanctionCents: number;
  advances: AdvanceDue[];
}

export interface SlipAmounts {
  absenceCents: number;
  repayments: { id: string; cents: number; isManual: boolean }[];
  repaymentCents: number;
  deductionCents: number;
  /** Peut être négatif dans un brouillon : la clôture est alors refusée */
  netCents: number;
}

export function computeSlip(i: SlipInput): SlipAmounts {
  const absenceCents = absenceDeductionCents(i.bonusCents, i.absenceDays, i.workingDays);
  const repayments = allocateRepayments(i.bonusCents - absenceCents - i.sanctionCents, i.advances);
  const repaymentCents = repayments.reduce((s, r) => s + r.cents, 0);
  const deductionCents = absenceCents + i.sanctionCents + repaymentCents;
  return { absenceCents, repayments, repaymentCents, deductionCents, netCents: i.bonusCents - deductionCents };
}

/** Conversion entre CDF et USD ; null si le taux manque. Même devise : montant inchangé. */
export function payrollConvert(cents: number, from: string, to: string, cdfPerUsd: string | null): number | null {
  if (from === to) return cents;
  return cdfPerUsd ? convertCents(cents, from, to, cdfPerUsd) : null;
}

/**
 * Retenue exprimée dans la devise de l'avance. Une retenue qui vaut tout le solde ou la mensualité reprend le montant
 * exact de l'avance, pour qu'un arrondi de change ne laisse pas de reliquat.
 */
export function repaymentInAdvanceCurrency(
  cents: number,
  paid: { balanceCents: number; installmentCents: number },
  advance: { balanceCents: number; installmentCents: number },
  convertBack: (cents: number) => number,
): number {
  if (cents <= 0) return 0;
  if (cents === paid.balanceCents) return advance.balanceCents;
  if (cents === paid.installmentCents) return Math.min(advance.installmentCents, advance.balanceCents);
  return Math.min(convertBack(cents), advance.balanceCents);
}

/** Pourcentage en vigueur : la dernière saisie (les paies clôturées gardent leur propre copie). */
export function latestScale<T extends { seq: bigint | number }>(rows: T[]): T | null {
  return rows.reduce<T | null>((best, r) => (!best || r.seq > best.seq ? r : best), null);
}

/** « 2026-12 » → « 2026-12-01 » et « 2026-12-31 ». */
export function payrollMonthBounds(period: string): { start: string; end: string } {
  const [y, m] = period.split('-').map(Number);
  return { start: `${period}-01`, end: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
/** « 2026-12 » → « décembre 2026 ». */
export function formatPayrollMonth(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}
