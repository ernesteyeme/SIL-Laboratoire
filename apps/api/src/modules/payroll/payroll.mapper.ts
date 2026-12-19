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
  type PayrollAmountsDto,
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

type PeriodCurrencies = Pick<PeriodRow, 'period' | 'status' | 'currency' | 'secondaryCurrency' | 'cdfPerUsd'>;

/** Montants d'un bulletin dans la devise principale, puis dans la seconde. */
function amountsOf(s: SlipRow, p: PeriodCurrencies): PayrollAmountsDto[] {
  const main: PayrollAmountsDto = {
    currency: p.currency,
    base: s.baseSalary.toFixed(2),
    otherGain: s.otherGain.toFixed(2),
    bonus: s.bonus.toFixed(2),
    gross: s.gross.toFixed(2),
    absence: s.absenceDeduction.toFixed(2),
    sanction: s.sanction.toFixed(2),
    advances: s.advanceRepayment.toFixed(2),
    deductions: s.totalDeductions.toFixed(2),
    net: s.net.toFixed(2),
  };
  if (!p.secondaryCurrency) return [main];
  return [
    main,
    {
      currency: p.secondaryCurrency,
      base: '0.00',
      otherGain: '0.00',
      bonus: s.secondaryBonus.toFixed(2),
      gross: s.secondaryBonus.toFixed(2),
      absence: s.secondaryAbsenceDeduction.toFixed(2),
      sanction: s.secondarySanction.toFixed(2),
      advances: s.secondaryAdvanceRepayment.toFixed(2),
      deductions: fromCents(cents(s.secondaryBonus) - cents(s.secondaryNet)),
      net: s.secondaryNet.toFixed(2),
    },
  ];
}

/** Total des nets converti dans une devise, au taux du mois ; null sans taux (ou pour un net négatif de brouillon). */
function equivalent(amounts: PayrollAmountsDto[], target: string | null, rate: Dec | null): string | null {
  if (!target || !rate) return null;
  const converted = amounts.map((a) => (toCents(a.net) < 0 ? null : payrollConvert(toCents(a.net), a.currency, target, rate.toFixed(4))));
  return converted.some((c) => c === null) ? null : fromCents(sum(converted as number[]));
}

function toSlipDto(s: SlipRow, p: PeriodCurrencies, currencies: string[], equivalentCurrency: string | null): PayrollSlipDto {
  const amounts = amountsOf(s, p).filter((a) => currencies.includes(a.currency));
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
    otherGainLabel: s.otherGainLabel,
    bonusPercent: s.bonusPercent.toFixed(2),
    absenceDays: s.absenceDays.toFixed(1),
    sanctionLabel: s.sanctionLabel,
    amounts,
    netEquivalent: equivalent(amounts, equivalentCurrency, p.cdfPerUsd),
    repayments: s.repayments.map((r) => ({
      advanceId: r.advanceId,
      advanceNumber: r.advance.number,
      kind: r.advance.kind,
      amount: r.amount.toFixed(2),
      currency: r.currency,
      isManual: r.isManual,
      advanceCurrency: r.advance.currency,
      advanceAmount: r.advanceAmount.toFixed(2),
      // Solde après ce bulletin. Les mois suivants ne doivent pas changer un bulletin réimprimé plus tard.
      balanceAfter: fromCents(cents(r.advance.amount) - repaidCents(r.advance, p.period) - (p.status === 'CLOSED' ? 0 : cents(r.advanceAmount))),
    })),
  };
}

const AMOUNT_KEYS = ['base', 'otherGain', 'bonus', 'gross', 'absence', 'sanction', 'advances', 'deductions', 'net'] as const;

export function toPeriodDto(p: PeriodRow): PayrollPeriodDto {
  const envelopeOf = (currency: string) => cents(currency === p.currency ? p.bonusEnvelope : p.secondaryEnvelope);
  // Une devise sans enveloppe ni montant n'est pas affichée.
  const all = [p.currency, ...(p.secondaryCurrency ? [p.secondaryCurrency] : [])];
  const used = all.filter(
    (c) => envelopeOf(c) > 0 || p.slips.some((s) => amountsOf(s, p).some((a) => a.currency === c && AMOUNT_KEYS.some((k) => toCents(a[k]) !== 0))),
  );
  const currencies = used.length > 0 ? used : [p.currency];
  const equivalentCurrency = !p.cdfPerUsd ? null : currencies.length > 1 ? 'CDF' : secondaryCurrencyFor(currencies[0], true);

  const slips = p.slips.map((s) => toSlipDto(s, p, currencies, equivalentCurrency));
  const totals = currencies.map((currency, i) => {
    const total = { currency } as PayrollAmountsDto;
    for (const k of AMOUNT_KEYS) total[k] = fromCents(sum(slips.map((s) => toCents(s.amounts[i][k]))));
    return total;
  });
  const basisPoints = sum(slips.map((s) => percentToBasisPoints(s.bonusPercent)));
  const percent = fromCents(basisPoints);
  const envelopes = currencies.map((currency, i) => ({
    currency,
    amount: fromCents(envelopeOf(currency)),
    undistributed: fromCents(Math.max(0, envelopeOf(currency) - toCents(totals[i].bonus))),
  }));

  const blockers: string[] = [];
  const warnings: string[] = [];
  if (p.status === 'DRAFT') {
    if (slips.length === 0) blockers.push('Aucun agent à payer ce mois-ci.');
    if (basisPoints > 10_000) blockers.push(`Le total des pourcentages (${percent.replace('.', ',')} %) dépasse 100 % : les primes dépasseraient l’enveloppe.`);
    const negative = slips.flatMap((s) => s.amounts.filter((a) => toCents(a.net) < 0).map((a) => `${s.fullName} (${a.currency})`));
    if (negative.length > 0) blockers.push(`Net négatif : ${negative.join(', ')}. Réduisez les retenues.`);
    if (!p.cdfPerUsd && slips.some((s) => s.repayments.some((r) => r.advanceCurrency !== r.currency))) {
      blockers.push('Une avance est dans une devise sans enveloppe ce mois-ci : saisissez le taux du mois pour calculer sa retenue.');
    }
    const noPercent = slips.filter((s) => percentToBasisPoints(s.bonusPercent) === 0);
    if (noPercent.length > 0) warnings.push(`Pourcentage à 0, donc sans prime : ${noPercent.map((s) => s.fullName).join(', ')}.`);
    if (envelopes.every((e) => toCents(e.amount) === 0)) warnings.push('Aucune enveloppe de primes : aucune prime ne sera versée.');
    else if (basisPoints < 10_000) warnings.push(`Total des pourcentages : ${percent.replace('.', ',')} %. Une partie de l’enveloppe n’est pas attribuée.`);
  }
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([p.period, envelopes, p.cdfPerUsd?.toFixed(4), p.workingDays, slips.map(({ number: _number, ...s }) => s)]))
    .digest('hex');

  return {
    id: p.id,
    period: p.period,
    status: p.status,
    agentCount: slips.length,
    createdAt: p.createdAt.toISOString(),
    createdBy: p.createdBy.fullName,
    closedAt: p.closedAt?.toISOString() ?? null,
    closedBy: p.closedBy?.fullName ?? null,
    currencies,
    envelopes,
    cdfPerUsd: p.cdfPerUsd?.toFixed(4) ?? null,
    equivalentCurrency,
    netEquivalent: equivalent(totals, equivalentCurrency, p.cdfPerUsd),
    pointValue: p.pointValue?.toFixed(4) ?? null,
    workingDays: p.workingDays,
    note: p.note,
    percent,
    totals,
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
  envelopes: d.envelopes,
  cdfPerUsd: d.cdfPerUsd,
  workingDays: d.workingDays,
  note: d.note,
  totals: d.totals,
  slips: d.slips.map((s) => ({ number: s.number, matricule: s.matricule, fullName: s.fullName, amounts: s.amounts.map((a) => ({ currency: a.currency, gross: a.gross, deductions: a.deductions, net: a.net })) })),
});
