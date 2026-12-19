import { createHash } from 'node:crypto';
import {
  formatPayrollMonth,
  fromCents,
  percentToBasisPoints,
  latestScale,
  payrollConvert,
  secondaryCurrencyFor,
  toCents,
  type PayrollAdvanceDto,
  type PayrollAgentDto,
  type PayrollPeriodDto,
  type PayrollScaleDto,
  type PayrollSlipDto,
} from '@lims/shared';
import type { AdvanceRow, AgentRow, PeriodRow, ScaleRow, SlipRow } from './payroll.repository';

type Dec = { toFixed(dp: number): string };
export const cents = (d: Dec) => toCents(d.toFixed(2));
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

export function toScaleDto(s: ScaleRow): PayrollScaleDto {
  return {
    id: s.id,
    bonusPercent: s.bonusPercent.toFixed(2),
    reason: s.reason,
    createdBy: s.createdBy.fullName,
    createdAt: s.createdAt.toISOString(),
  };
}

/** Pourcentage en vigueur, « 0.00 » si aucun. */
export const percentOf = (a: AgentRow) => latestScale(a.scales)?.bonusPercent.toFixed(2) ?? '0.00';

/** `today` : jour local du laboratoire (AAAA-MM-JJ). */
export function toAgentDto(a: AgentRow, today: string): PayrollAgentDto {
  const leftOn = a.leftOn ? isoDay(a.leftOn) : null;
  return {
    id: a.id,
    matricule: a.matricule,
    fullName: a.fullName,
    jobTitle: a.jobTitle,
    user: a.user,
    hiredOn: isoDay(a.hiredOn),
    leftOn,
    isActive: leftOn === null || leftOn >= today,
    bonusPercent: percentOf(a),
  };
}

export const agentAuditView = (a: AgentRow) => ({
  matricule: a.matricule,
  fullName: a.fullName,
  jobTitle: a.jobTitle,
  userId: a.userId,
  hiredOn: isoDay(a.hiredOn),
  leftOn: a.leftOn ? isoDay(a.leftOn) : null,
});

/** Montant déjà retenu sur les paies clôturées, dans la devise de l'avance (jusqu'au mois `through` inclus si précisé). */
export const repaidCents = (a: AdvanceRow, through?: string) =>
  sum(a.repayments.filter((r) => !through || r.slip.period.period <= through).map((r) => cents(r.advanceAmount)));

export function toAdvanceDto(a: AdvanceRow): PayrollAdvanceDto {
  const repaid = repaidCents(a);
  return {
    id: a.id,
    number: a.number,
    agent: a.agent,
    kind: a.kind,
    currency: a.currency,
    amount: a.amount.toFixed(2),
    installment: a.installment.toFixed(2),
    repaid: fromCents(repaid),
    balance: fromCents(a.status === 'CANCELLED' ? 0 : cents(a.amount) - repaid),
    firstPeriod: a.firstPeriod,
    reason: a.reason,
    status: a.status,
    createdBy: a.createdBy.fullName,
    createdAt: a.createdAt.toISOString(),
    cancellationReason: a.cancellationReason,
  };
}

/** Montant converti dans l'autre devise au taux du mois ; null sans taux (ou pour un net négatif de brouillon). */
function equivalent(value: number, p: { currency: string; cdfPerUsd: Dec | null }): string | null {
  const other = secondaryCurrencyFor(p.currency, true);
  if (!other || !p.cdfPerUsd || value < 0) return null;
  const converted = payrollConvert(value, p.currency, other, p.cdfPerUsd.toFixed(4));
  return converted === null ? null : fromCents(converted);
}

export function toSlipDto(s: SlipRow, period: { period: string; status: string; currency: string; cdfPerUsd: Dec | null }): PayrollSlipDto {
  return {
    id: s.id,
    number: s.number,
    agentId: s.agentId,
    matricule: s.matricule,
    fullName: s.fullName,
    jobTitle: s.jobTitle,
    gradeLabel: s.gradeLabel,
    payIndex: s.payIndex?.toFixed(2) ?? null,
    pointValue: s.pointValue?.toFixed(4) ?? null,
    bonusPercent: s.bonusPercent.toFixed(2),
    baseSalary: s.baseSalary.toFixed(2),
    bonus: s.bonus.toFixed(2),
    otherGain: s.otherGain.toFixed(2),
    otherGainLabel: s.otherGainLabel,
    gross: s.gross.toFixed(2),
    absenceDays: s.absenceDays.toFixed(1),
    absenceDeduction: s.absenceDeduction.toFixed(2),
    sanction: s.sanction.toFixed(2),
    sanctionLabel: s.sanctionLabel,
    advanceRepayment: s.advanceRepayment.toFixed(2),
    totalDeductions: s.totalDeductions.toFixed(2),
    net: s.net.toFixed(2),
    netEquivalent: equivalent(cents(s.net), period),
    repayments: s.repayments.map((r) => ({
      advanceId: r.advanceId,
      advanceNumber: r.advance.number,
      kind: r.advance.kind,
      amount: r.amount.toFixed(2),
      isManual: r.isManual,
      currency: r.advance.currency,
      advanceAmount: r.advanceAmount.toFixed(2),
      // Solde après ce bulletin. Les mois suivants ne doivent pas changer un bulletin réimprimé plus tard.
      balanceAfter: fromCents(cents(r.advance.amount) - repaidCents(r.advance, period.period) - (period.status === 'CLOSED' ? 0 : cents(r.advanceAmount))),
    })),
  };
}

export function toPeriodDto(p: PeriodRow): PayrollPeriodDto {
  const slips = p.slips.map((s) => toSlipDto(s, p));
  const total = (key: 'baseSalary' | 'bonus' | 'otherGain' | 'gross' | 'absenceDeduction' | 'sanction' | 'advanceRepayment' | 'totalDeductions' | 'net') =>
    sum(slips.map((s) => toCents(s[key])));
  const basisPoints = sum(slips.map((s) => percentToBasisPoints(s.bonusPercent)));
  const percent = fromCents(basisPoints);
  const envelope = cents(p.bonusEnvelope);
  const remaining = envelope - total('bonus');

  const blockers: string[] = [];
  const warnings: string[] = [];
  if (p.status === 'DRAFT') {
    if (slips.length === 0) blockers.push('Aucun agent à payer ce mois-ci.');
    if (basisPoints > 10_000) blockers.push(`Le total des pourcentages (${percent.replace('.', ',')} %) dépasse 100 % : les primes dépasseraient l’enveloppe.`);
    const negative = slips.filter((s) => toCents(s.net) < 0);
    if (negative.length > 0) blockers.push(`Net négatif : ${negative.map((s) => s.fullName).join(', ')}. Réduisez les retenues.`);
    if (!p.cdfPerUsd && p.slips.some((s) => s.repayments.some((r) => r.advance.currency !== p.currency))) {
      blockers.push('Une avance est dans l’autre devise : saisissez le taux du mois pour calculer sa retenue.');
    }
    const noPercent = slips.filter((s) => percentToBasisPoints(s.bonusPercent) === 0);
    if (noPercent.length > 0) warnings.push(`Pourcentage à 0, donc sans prime : ${noPercent.map((s) => s.fullName).join(', ')}.`);
    if (envelope === 0) warnings.push('Enveloppe de primes à zéro : aucune prime ne sera versée.');
    else if (basisPoints < 10_000 && remaining > 0) warnings.push(`Total des pourcentages : ${percent.replace('.', ',')} %. Une partie de l’enveloppe n’est pas attribuée.`);
  }
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([p.period, p.currency, p.cdfPerUsd?.toFixed(4), p.bonusEnvelope.toFixed(2), p.workingDays, slips.map(({ number: _number, ...s }) => s)]))
    .digest('hex');

  return {
    id: p.id,
    period: p.period,
    status: p.status,
    currency: p.currency,
    agentCount: slips.length,
    gross: fromCents(total('gross')),
    deductions: fromCents(total('totalDeductions')),
    net: fromCents(total('net')),
    createdAt: p.createdAt.toISOString(),
    closedAt: p.closedAt?.toISOString() ?? null,
    closedBy: p.closedBy?.fullName ?? null,
    pointValue: p.pointValue?.toFixed(4) ?? null,
    cdfPerUsd: p.cdfPerUsd?.toFixed(4) ?? null,
    equivalentCurrency: p.cdfPerUsd ? secondaryCurrencyFor(p.currency, true) : null,
    netEquivalent: equivalent(total('net'), p),
    bonusEnvelope: p.bonusEnvelope.toFixed(2),
    workingDays: p.workingDays,
    note: p.note,
    createdBy: p.createdBy.fullName,
    totals: {
      base: fromCents(total('baseSalary')),
      bonus: fromCents(total('bonus')),
      otherGain: fromCents(total('otherGain')),
      gross: fromCents(total('gross')),
      absence: fromCents(total('absenceDeduction')),
      sanction: fromCents(total('sanction')),
      advances: fromCents(total('advanceRepayment')),
      deductions: fromCents(total('totalDeductions')),
      net: fromCents(total('net')),
      percent,
    },
    undistributedBonus: fromCents(Math.max(0, remaining)),
    slips,
    fingerprint,
    blockers,
    warnings,
  };
}

/** Trace d'un mois de paie : paramètres, totaux et net de chaque agent. */
export const periodAuditView = (d: PayrollPeriodDto) => ({
  period: d.period,
  status: d.status,
  currency: d.currency,
  cdfPerUsd: d.cdfPerUsd,
  bonusEnvelope: d.bonusEnvelope,
  workingDays: d.workingDays,
  note: d.note,
  totals: d.totals,
  slips: d.slips.map((s) => ({ number: s.number, matricule: s.matricule, fullName: s.fullName, gross: s.gross, deductions: s.totalDeductions, net: s.net })),
});
