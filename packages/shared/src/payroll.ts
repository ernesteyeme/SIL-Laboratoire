/**
 * Calcul de la paie en centimes entiers (jamais en virgule flottante).
 *
 *   Salaire de base = indice × valeur du point
 *   Prime           = enveloppe mensuelle × pourcentage de l'agent
 *   Net             = base + prime + autre gain − absences − sanction − avances et prêts
 */
import { percentToBasisPoints } from './money';

/** « 250,5 » avec `decimals` = 2 → 25050n. Lève une erreur si le format est invalide. */
function toScaled(value: string | number, decimals: number): bigint {
  const s = String(value).trim().replace(/\s/g, '').replace(',', '.');
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  const fraction = (m?.[2] ?? '').replace(/0+$/, '');
  if (!m || fraction.length > decimals) throw new Error(`Valeur invalide : ${value}`);
  return BigInt(m[1] + fraction.padEnd(decimals, '0'));
}

const divRound = (n: bigint, d: bigint): bigint => (n * 2n + d) / (d * 2n);

/** Indice (2 décimales) × valeur du point (4 décimales), arrondi au centime. */
export function baseSalaryCents(payIndex: string | number, pointValue: string | number): number {
  return Number(divRound(toScaled(payIndex, 2) * toScaled(pointValue, 4), 10_000n));
}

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

/** Retenue pour absence : base × jours d'absence / jours ouvrés, au plus le salaire de base. */
export function absenceDeductionCents(baseCents: number, absenceDays: string | number, workingDays: number): number {
  const tenths = toScaled(absenceDays, 1);
  return Math.min(baseCents, Number(divRound(BigInt(baseCents) * tenths, BigInt(workingDays) * 10n)));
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
  baseCents: number;
  bonusCents: number;
  otherGainCents: number;
  absenceDays: string | number;
  workingDays: number;
  sanctionCents: number;
  advances: AdvanceDue[];
}

export interface SlipAmounts {
  grossCents: number;
  absenceCents: number;
  repayments: { id: string; cents: number; isManual: boolean }[];
  repaymentCents: number;
  deductionCents: number;
  /** Peut être négatif dans un brouillon : la clôture est alors refusée */
  netCents: number;
}

export function computeSlip(i: SlipInput): SlipAmounts {
  const grossCents = i.baseCents + i.bonusCents + i.otherGainCents;
  const absenceCents = absenceDeductionCents(i.baseCents, i.absenceDays, i.workingDays);
  const repayments = allocateRepayments(grossCents - absenceCents - i.sanctionCents, i.advances);
  const repaymentCents = repayments.reduce((s, r) => s + r.cents, 0);
  const deductionCents = absenceCents + i.sanctionCents + repaymentCents;
  return { grossCents, absenceCents, repayments, repaymentCents, deductionCents, netCents: grossCents - deductionCents };
}

/** Barème applicable à un mois : dernière date d'effet ≤ mois ; à date égale, la dernière saisie. */
export function scaleForPeriod<T extends { effectiveFrom: string; seq: bigint | number }>(rows: T[], period: string): T | null {
  let best: T | null = null;
  for (const r of rows) {
    if (r.effectiveFrom > period) continue;
    if (!best || r.effectiveFrom > best.effectiveFrom || (r.effectiveFrom === best.effectiveFrom && r.seq > best.seq)) best = r;
  }
  return best;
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
