import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  computeSlip,
  distributeBonus,
  formatPayrollMonth,
  fromCents,
  latestScale,
  payrollConvert,
  payrollMonthBounds,
  repaymentInAdvanceCurrency,
  secondaryCurrencyFor,
  toCents,
  type ClosePayrollPeriodInput,
  type CreatePayrollPeriodInput,
  type PayrollOverviewDto,
  type PayrollPeriodDto,
  type UpdatePayrollPeriodInput,
  type UpdatePayrollSlipInput,
} from '@lims/shared';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import { LabContextService } from '../../core/common/lab-context.service';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError, ConflictError, NotFoundError } from '../../core/errors/domain.exception';
import { labPeriods, NumberingService } from '../../core/numbering/numbering.service';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';
import { cents, isoDay, periodAuditView, repaidCents, toPeriodDto } from './payroll.mapper';
import { PayrollRepository, type AgentRow, type PeriodRow } from './payroll.repository';

/** Les deux devises d'une paie : celle du laboratoire d'abord, puis l'autre. */
function payrollCurrencies(labCurrency: string): [string, string] {
  return labCurrency === 'USD' ? ['USD', 'CDF'] : ['CDF', 'USD'];
}

/** Devise où une avance est retenue : la sienne si la paie en a une enveloppe, sinon l'autre. */
function withheldIn(advanceCurrency: string, p: PeriodRow): string {
  const funded = [...(Number(p.bonusEnvelope) > 0 ? [p.currency] : []), ...(p.secondaryCurrency && Number(p.secondaryEnvelope) > 0 ? [p.secondaryCurrency] : [])];
  return funded.includes(advanceCurrency) ? advanceCurrency : (funded[0] ?? advanceCurrency);
}

/** Agents en service pendant le mois (au moins un jour). */
const inService = (a: AgentRow, month: { start: string; end: string }) => isoDay(a.hiredOn) <= month.end && (!a.leftOn || isoDay(a.leftOn) >= month.start);

/**
 * Paie mensuelle. Un brouillon est toujours recalculé avec les pourcentages en vigueur ; seules les saisies
 * du brouillon (absences, sanction, retenues imposées) sont conservées. À la clôture, les bulletins sont
 * numérotés et figés : la base refuse ensuite toute modification (triggers de la migration « paie »).
 */
@Injectable()
export class PayrollPeriodsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: PayrollRepository,
    private readonly numbering: NumberingService,
    private readonly lab: LabContextService,
    private readonly audit: AuditService,
  ) {}

  /** Transaction de paie : verrou unique, délai adapté à un laboratoire de plusieurs centaines d'agents. */
  run<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(
      async (tx) => {
        await this.repo.lock(tx);
        return work(tx);
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
  }

  async today(db?: Db): Promise<string> {
    return labPeriods(new Date(), (await this.lab.settings(db)).timezone).isoDate;
  }

  /** Premier mois que touche un changement de pourcentage : le brouillon, sinon le mois suivant la dernière clôture. */
  async nextPeriod(db: Db): Promise<string> {
    const draft = await this.repo.draft(db);
    if (draft) return draft.period;
    const last = await this.repo.lastClosed(db);
    return last ? nextMonth(last) : (await this.today(db)).slice(0, 7);
  }

  /** Une avance ne peut pas être retenue sur un mois déjà payé. */
  async assertPeriodOpen(period: string, db: Db): Promise<void> {
    const last = await this.repo.lastClosed(db);
    if (last && period <= last) {
      throw new BusinessRuleError('PAYROLL_PERIOD_LOCKED', `La paie de ${formatPayrollMonth(last)} est clôturée : choisissez un mois suivant.`);
    }
  }

  async overview(): Promise<PayrollOverviewDto> {
    const [settings, rows, rate, last] = await Promise.all([this.lab.settings(), this.repo.periodSummaries(), this.repo.lastRate(), this.repo.lastClosed()]);
    const currentPeriod = labPeriods(new Date(), settings.timezone).isoDate.slice(0, 7);
    return {
      currency: settings.currency,
      lastRate: rate ? { cdfPerUsd: rate.cdfPerUsd.toFixed(4), date: rate.effectiveDate.toISOString().slice(0, 10) } : null,
      currentPeriod,
      firstOpenPeriod: last ? nextMonth(last) : null,
      periods: rows.map((p) => ({
        id: p.id,
        period: p.period,
        status: p.status,
        agentCount: p._count.slips,
        closedAt: p.closedAt?.toISOString() ?? null,
        closedBy: p.closedBy?.fullName ?? null,
      })),
    };
  }

  async get(period: string, db?: Db): Promise<PayrollPeriodDto> {
    const p = await this.repo.period(period, db);
    if (!p) throw new NotFoundError(`Paie de ${formatPayrollMonth(period)}`);
    return toPeriodDto(p);
  }

  /**
   * Consultation. Un brouillon commencé avec la version 1.37.0 (salaire de base, autre gain) est d'abord recalculé
   * avec la règle actuelle : prime seule.
   */
  async view(period: string): Promise<PayrollPeriodDto> {
    const dto = await this.get(period);
    const legacy = dto.status === 'DRAFT' && dto.pointValue !== null;
    if (!legacy) return dto;
    return this.run(async (tx) => {
      if ((await this.repo.draft(tx))?.period !== period) return this.get(period, tx);
      const before = await this.get(period, tx);
      await this.recalculate(period, tx);
      const after = await this.get(period, tx);
      await this.audit.record(tx, { action: 'UPDATE', entity: 'PayrollPeriod', entityId: after.id, before: periodAuditView(before), after: periodAuditView(after), reason: 'Brouillon recalculé sans salaire de base ni autre gain (mise à jour 1.38.0)' });
      return after;
    });
  }

  private async draft(period: string, db: Db): Promise<PeriodRow> {
    const p = await this.repo.period(period, db);
    if (!p) throw new NotFoundError(`Paie de ${formatPayrollMonth(period)}`);
    if (p.status === 'CLOSED') throw new BusinessRuleError('PAYROLL_PERIOD_LOCKED', `La paie de ${formatPayrollMonth(period)} est clôturée : elle ne peut plus être modifiée.`);
    return p;
  }

  /** Crée le brouillon du mois : un bulletin par agent en service. */
  async create(input: CreatePayrollPeriodInput, actor: RequestUser): Promise<PayrollPeriodDto> {
    return this.run(async (tx) => {
      const current = (await this.today(tx)).slice(0, 7);
      if (input.period > current) throw new BusinessRuleError('PAYROLL_PERIOD_IN_FUTURE', 'La paie d’un mois futur ne peut pas être préparée.');
      const draft = await this.repo.draft(tx);
      if (draft) throw new BusinessRuleError('PAYROLL_DRAFT_OPEN', `Un brouillon est déjà ouvert pour ${formatPayrollMonth(draft.period)} : clôturez-le ou supprimez-le d’abord.`);
      if (await this.repo.period(input.period, tx)) throw new ConflictError(`La paie de ${formatPayrollMonth(input.period)} existe déjà.`);
      await this.assertPeriodOpen(input.period, tx);
      const [currency, secondaryCurrency] = payrollCurrencies((await this.lab.settings(tx)).currency);
      const row = await tx.payrollPeriod.create({
        data: {
          period: input.period,
          currency,
          secondaryCurrency,
          bonusEnvelope: currency === 'USD' ? input.envelopeUsd : input.envelopeCdf,
          secondaryEnvelope: currency === 'USD' ? input.envelopeCdf : input.envelopeUsd,
          cdfPerUsd: input.cdfPerUsd,
          workingDays: input.workingDays,
          note: input.note ?? null,
          createdById: actor.id,
        },
      });
      await this.recalculate(input.period, tx);
      const dto = await this.get(input.period, tx);
      await this.audit.record(tx, { action: 'CREATE', entity: 'PayrollPeriod', entityId: row.id, after: periodAuditView(dto), reason: `Brouillon de paie de ${formatPayrollMonth(input.period)}` });
      return dto;
    });
  }

  async update(period: string, input: UpdatePayrollPeriodInput): Promise<PayrollPeriodDto> {
    return this.run(async (tx) => {
      const p = await this.draft(period, tx);
      const before = await this.get(period, tx);
      await tx.payrollPeriod.update({
        where: { id: p.id },
        data: {
          secondaryCurrency: secondaryCurrencyFor(p.currency, true),
          bonusEnvelope: p.currency === 'USD' ? input.envelopeUsd : input.envelopeCdf,
          secondaryEnvelope: p.currency === 'USD' ? input.envelopeCdf : input.envelopeUsd,
          cdfPerUsd: input.cdfPerUsd,
          workingDays: input.workingDays,
          note: input.note ?? null,
        },
      });
      await this.recalculate(period, tx);
      const after = await this.get(period, tx);
      await this.audit.record(tx, { action: 'UPDATE', entity: 'PayrollPeriod', entityId: p.id, before: periodAuditView(before), after: periodAuditView(after), reason: `Paramètres de la paie de ${formatPayrollMonth(period)}` });
      return after;
    });
  }

  /** Saisies d'un agent dans le brouillon : absences, sanction, retenues imposées. */
  async updateSlip(period: string, slipId: string, input: UpdatePayrollSlipInput): Promise<PayrollPeriodDto> {
    return this.run(async (tx) => {
      const p = await this.draft(period, tx);
      const slip = p.slips.find((s) => s.id === slipId);
      if (!slip) throw new NotFoundError('Bulletin', slipId);
      const before = (await this.get(period, tx)).slips.find((s) => s.id === slipId);
      const due = new Map((await this.repo.advancesDue(period, tx)).filter((a) => a.agentId === slip.agentId).map((a) => [a.id, a]));
      const manual = new Map<string, number>();
      for (const r of input.repayments) {
        const advance = due.get(r.advanceId);
        if (!advance) throw new BusinessRuleError('ADVANCE_NOT_DUE', 'Cette avance n’est pas à retenir sur ce bulletin.');
        if (r.amount === null) continue;
        const amount = toCents(r.amount);
        const currency = withheldIn(advance.currency, p);
        const balance = payrollConvert(cents(advance.amount) - repaidCents(advance), advance.currency, currency, p.cdfPerUsd?.toFixed(4) ?? null);
        if (balance === null) throw new BusinessRuleError('PAYROLL_RATE_MISSING', `Saisissez le taux du mois : ${advance.number} est en ${advance.currency}.`);
        if (amount > balance) throw new BusinessRuleError('REPAYMENT_ABOVE_BALANCE', `Retenue supérieure au solde de ${advance.number} (${fromCents(balance)} ${currency}).`);
        manual.set(r.advanceId, amount);
      }
      // Les montants sont remplacés par le recalcul ; on enregistre ici uniquement les saisies.
      await this.recalculate(period, tx, {
        agentId: slip.agentId,
        absenceDays: input.absenceDays,
        sanctions: { CDF: toCents(input.sanctionCdf), USD: toCents(input.sanctionUsd) },
        sanctionLabel: Number(input.sanctionCdf) > 0 || Number(input.sanctionUsd) > 0 ? (input.sanctionLabel ?? null) : null,
        manual,
      });
      const dto = await this.get(period, tx);
      const after = dto.slips.find((s) => s.agentId === slip.agentId)!;
      await this.audit.record(tx, { action: 'UPDATE', entity: 'PayrollSlip', entityId: slipId, before, after, reason: `Paie de ${formatPayrollMonth(period)} — ${slip.matricule} ${slip.fullName}` });
      return dto;
    });
  }

  async discard(period: string, reason: string): Promise<void> {
    await this.run(async (tx) => {
      const p = await this.draft(period, tx);
      const before = await this.get(period, tx);
      await tx.payrollPeriod.delete({ where: { id: p.id } });
      await this.audit.record(tx, { action: 'DELETE', entity: 'PayrollPeriod', entityId: p.id, before: periodAuditView(before), reason: `Brouillon de ${formatPayrollMonth(period)} supprimé : ${reason}` });
    });
  }

  /** Clôture définitive : recalcul de contrôle, numérotation des bulletins, verrouillage. */
  async close(period: string, input: ClosePayrollPeriodInput, actor: RequestUser): Promise<PayrollPeriodDto> {
    const result = await this.run(async (tx) => {
      const p = await this.draft(period, tx);
      await this.recalculate(period, tx);
      const dto = await this.get(period, tx);
      // Le recalcul est conservé, pour que l'utilisateur relise les montants à jour avant de confirmer.
      if (dto.fingerprint !== input.fingerprint) return null;
      if (dto.blockers.length > 0) throw new BusinessRuleError('PAYROLL_NOT_READY', dto.blockers.join(' '));
      for (const s of [...dto.slips].sort((a, b) => a.matricule.localeCompare(b.matricule))) {
        await tx.payrollSlip.update({ where: { id: s.id }, data: { number: await this.numbering.payrollSlipNumber(tx, period) } });
      }
      await tx.payrollPeriod.update({ where: { id: p.id }, data: { status: 'CLOSED', closedAt: new Date(), closedById: actor.id } });
      const closed = await this.get(period, tx);
      await this.audit.record(tx, { action: 'UPDATE', entity: 'PayrollPeriod', entityId: p.id, before: { status: 'DRAFT' }, after: periodAuditView(closed), reason: `Clôture de la paie de ${formatPayrollMonth(period)}` });
      return closed;
    });
    if (!result) throw new ConflictError('Le brouillon a changé depuis son affichage. Vérifiez les montants mis à jour, puis clôturez de nouveau.');
    return result;
  }

  /** Met à jour le brouillon ouvert après un changement d'agent, de pourcentage ou d'avance. */
  async refreshDraft(db: Db): Promise<void> {
    const draft = await this.repo.draft(db);
    if (draft) await this.recalculate(draft.period, db);
  }

  private async recalculate(
    period: string,
    db: Db,
    edit?: { agentId: string; absenceDays: string; sanctions: Record<string, number>; sanctionLabel: string | null; manual: Map<string, number> },
  ): Promise<void> {
    const p = await this.draft(period, db);
    const month = payrollMonthBounds(period);
    const rate = p.cdfPerUsd?.toFixed(4) ?? null;
    const advances = await this.repo.advancesDue(period, db);
    const previous = new Map(p.slips.map((s) => [s.agentId, s]));
    const paid = (await this.repo.agents(db))
      .filter((a) => inService(a, month))
      .map((agent) => ({ agent, percent: latestScale(agent.scales)?.bonusPercent.toFixed(2) ?? '0.00' }))
      .sort((a, b) => a.agent.matricule.localeCompare(b.agent.matricule));
    // Chaque devise est calculée séparément : sa prime, ses retenues, son net.
    const secondaryCurrency = p.secondaryCurrency ?? secondaryCurrencyFor(p.currency, true);
    const currencies = [p.currency, ...(secondaryCurrency ? [secondaryCurrency] : [])];
    const percents = paid.map((x) => x.percent);
    const bonuses = [distributeBonus(cents(p.bonusEnvelope), percents), distributeBonus(cents(p.secondaryEnvelope), percents)];

    const slips: Prisma.PayrollSlipCreateManyInput[] = [];
    const repayments: Prisma.PayrollRepaymentCreateManyInput[] = [];
    paid.forEach(({ agent, percent }, i) => {
      const old = previous.get(agent.id);
      const own = edit?.agentId === agent.id ? edit : null;
      const absenceDays = own ? own.absenceDays : (old?.absenceDays.toFixed(1) ?? '0');
      // Une retenue saisie dans une devise ne vaut plus si l'avance est désormais retenue dans l'autre.
      const manualFor = (advanceId: string, currency: string): number | null => {
        if (own) return own.manual.get(advanceId) ?? null;
        const r = old?.repayments.find((x) => x.advanceId === advanceId);
        return r?.isManual && r.currency === currency ? cents(r.amount) : null;
      };
      const parts = currencies.map((currency, k) => {
        const sanctionCents = own ? (own.sanctions[currency] ?? 0) : old ? cents(k === 0 ? old.sanction : old.secondarySanction) : 0;
        // Avances retenues dans cette devise : soldes et mensualités dans la devise de l'avance, puis dans celle-ci.
        const dues = advances
          .filter((a) => a.agentId === agent.id && withheldIn(a.currency, p) === currency)
          .map((a) => {
            const source = { balanceCents: cents(a.amount) - repaidCents(a), installmentCents: cents(a.installment) };
            const convert = (c: number) => payrollConvert(c, a.currency, currency, rate);
            // Sans taux, la retenue est à zéro et la clôture est bloquée (voir toPeriodDto).
            return { id: a.id, currency: a.currency, source, paid: { balanceCents: convert(source.balanceCents) ?? 0, installmentCents: convert(source.installmentCents) ?? 0 } };
          })
          .filter((a) => a.source.balanceCents > 0);
        const result = computeSlip({
          bonusCents: bonuses[k][i],
          absenceDays,
          workingDays: p.workingDays,
          sanctionCents,
          advances: dues.map((a) => ({ id: a.id, ...a.paid, manualCents: manualFor(a.id, currency) })),
        });
        return { currency, bonusCents: bonuses[k][i], sanctionCents, dues, result };
      });
      const [main, second] = parts;
      const id = old?.id ?? randomUUID();
      slips.push({
        id,
        periodId: p.id,
        agentId: agent.id,
        matricule: agent.matricule,
        fullName: agent.fullName,
        jobTitle: agent.jobTitle,
        bonusPercent: percent,
        absenceDays,
        sanctionLabel: own ? own.sanctionLabel : (old?.sanctionLabel ?? null),
        bonus: fromCents(main.bonusCents),
        gross: fromCents(main.bonusCents),
        absenceDeduction: fromCents(main.result.absenceCents),
        sanction: fromCents(main.sanctionCents),
        advanceRepayment: fromCents(main.result.repaymentCents),
        totalDeductions: fromCents(main.result.deductionCents),
        net: fromCents(main.result.netCents),
        secondaryBonus: fromCents(second?.bonusCents ?? 0),
        secondaryAbsenceDeduction: fromCents(second?.result.absenceCents ?? 0),
        secondarySanction: fromCents(second?.sanctionCents ?? 0),
        secondaryAdvanceRepayment: fromCents(second?.result.repaymentCents ?? 0),
        secondaryNet: fromCents(second?.result.netCents ?? 0),
        createdAt: old?.createdAt ?? new Date(),
      });
      for (const part of parts) {
        part.result.repayments.forEach((x, k) => {
          const a = part.dues[k];
          const advanceCents = repaymentInAdvanceCurrency(x.cents, a.paid, a.source, (c) => payrollConvert(c, part.currency, a.currency, rate) ?? 0);
          repayments.push({ slipId: id, advanceId: x.id, amount: fromCents(x.cents), currency: part.currency, advanceAmount: fromCents(advanceCents), isManual: x.isManual });
        });
      }
    });
    await db.payrollPeriod.update({ where: { id: p.id }, data: { pointValue: null, secondaryCurrency } });
    await this.repo.replaceSlips(p.id, slips, repayments, db);
  }
}

function nextMonth(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
}
