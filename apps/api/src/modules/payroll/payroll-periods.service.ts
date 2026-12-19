import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  baseSalaryCents,
  computeSlip,
  distributeBonus,
  formatPayrollMonth,
  fromCents,
  payrollMonthBounds,
  scaleForPeriod,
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
import { cents, isoDay, periodAuditView, repaidCents, toPeriodDto, toPointValueDto } from './payroll.mapper';
import { PayrollRepository, type AgentRow, type PeriodRow } from './payroll.repository';

/** Agents en service pendant le mois (au moins un jour). */
const inService = (a: AgentRow, month: { start: string; end: string }) => isoDay(a.hiredOn) <= month.end && (!a.leftOn || isoDay(a.leftOn) >= month.start);

/**
 * Paie mensuelle. Un brouillon est toujours recalculé avec les barèmes en vigueur pour son mois ; seules les saisies
 * du brouillon (absences, sanction, autre gain, retenues imposées) sont conservées. À la clôture, les bulletins sont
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

  /** Un barème ou une avance ne peut pas prendre effet sur un mois déjà payé. */
  async assertPeriodOpen(period: string, db: Db): Promise<void> {
    const last = await this.repo.lastClosed(db);
    if (last && period <= last) {
      throw new BusinessRuleError('PAYROLL_PERIOD_LOCKED', `La paie de ${formatPayrollMonth(last)} est clôturée : choisissez un mois suivant.`);
    }
  }

  async overview(): Promise<PayrollOverviewDto> {
    const [settings, rows, points, last] = await Promise.all([this.lab.settings(), this.repo.periodSummaries(), this.repo.pointValues(), this.repo.lastClosed()]);
    const currentPeriod = labPeriods(new Date(), settings.timezone).isoDate.slice(0, 7);
    const point = scaleForPeriod(points, currentPeriod);
    const total = (values: { toFixed(dp: number): string }[]) => fromCents(values.reduce<number>((a, v) => a + cents(v), 0));
    return {
      currency: settings.currency,
      currentPeriod,
      firstOpenPeriod: last ? nextMonth(last) : null,
      pointValue: point ? toPointValueDto(point) : null,
      periods: rows.map((p) => ({
        id: p.id,
        period: p.period,
        status: p.status,
        currency: p.currency,
        agentCount: p.slips.length,
        gross: total(p.slips.map((s) => s.gross)),
        deductions: total(p.slips.map((s) => s.totalDeductions)),
        net: total(p.slips.map((s) => s.net)),
        createdAt: p.createdAt.toISOString(),
        closedAt: p.closedAt?.toISOString() ?? null,
        closedBy: p.closedBy?.fullName ?? null,
      })),
    };
  }

  async get(period: string, db?: Db): Promise<PayrollPeriodDto> {
    const p = await this.repo.period(period, db);
    if (!p) throw new NotFoundError(`Paie de ${formatPayrollMonth(period)}`);
    if (p.status === 'CLOSED') return toPeriodDto(p);
    const month = payrollMonthBounds(period);
    const agents = await this.repo.agents(db);
    return toPeriodDto(
      p,
      agents.filter((a) => inService(a, month) && !scaleForPeriod(a.scales, period)).map((a) => a.fullName),
    );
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
      const settings = await this.lab.settings(tx);
      const current = (await this.today(tx)).slice(0, 7);
      if (input.period > current) throw new BusinessRuleError('PAYROLL_PERIOD_IN_FUTURE', 'La paie d’un mois futur ne peut pas être préparée.');
      const draft = await this.repo.draft(tx);
      if (draft) throw new BusinessRuleError('PAYROLL_DRAFT_OPEN', `Un brouillon est déjà ouvert pour ${formatPayrollMonth(draft.period)} : clôturez-le ou supprimez-le d’abord.`);
      if (await this.repo.period(input.period, tx)) throw new ConflictError(`La paie de ${formatPayrollMonth(input.period)} existe déjà.`);
      await this.assertPeriodOpen(input.period, tx);
      const row = await tx.payrollPeriod.create({
        data: {
          period: input.period,
          currency: settings.currency,
          pointValue: (await this.pointValue(input.period, tx)).value,
          bonusEnvelope: input.bonusEnvelope,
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
      await tx.payrollPeriod.update({ where: { id: p.id }, data: { bonusEnvelope: input.bonusEnvelope, workingDays: input.workingDays, note: input.note ?? null } });
      await this.recalculate(period, tx);
      const after = await this.get(period, tx);
      await this.audit.record(tx, { action: 'UPDATE', entity: 'PayrollPeriod', entityId: p.id, before: periodAuditView(before), after: periodAuditView(after), reason: `Paramètres de la paie de ${formatPayrollMonth(period)}` });
      return after;
    });
  }

  /** Saisies d'un agent dans le brouillon : absences, sanction, autre gain, retenues imposées. */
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
        const balance = cents(advance.amount) - repaidCents(advance);
        if (amount > balance) throw new BusinessRuleError('REPAYMENT_ABOVE_BALANCE', `Retenue supérieure au solde de ${advance.number} (${fromCents(balance)}).`);
        manual.set(r.advanceId, amount);
      }
      // Les montants sont remplacés par le recalcul ; on enregistre ici uniquement les saisies.
      await this.recalculate(period, tx, {
        agentId: slip.agentId,
        absenceDays: input.absenceDays,
        sanctionCents: toCents(input.sanction),
        sanctionLabel: Number(input.sanction) > 0 ? (input.sanctionLabel ?? null) : null,
        otherGainCents: toCents(input.otherGain),
        otherGainLabel: Number(input.otherGain) > 0 ? (input.otherGainLabel ?? null) : null,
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

  /** Met à jour le brouillon ouvert après un changement d'agent, de barème ou d'avance. */
  async refreshDraft(db: Db): Promise<void> {
    const draft = await this.repo.draft(db);
    if (draft) await this.recalculate(draft.period, db);
  }

  private async pointValue(period: string, db: Db) {
    const point = scaleForPeriod(await this.repo.pointValues(db), period);
    if (!point) throw new BusinessRuleError('POINT_VALUE_MISSING', `Aucune valeur du point en vigueur pour ${formatPayrollMonth(period)} : saisissez-la dans Barèmes.`);
    return point;
  }

  private async recalculate(
    period: string,
    db: Db,
    edit?: { agentId: string; absenceDays: string; sanctionCents: number; sanctionLabel: string | null; otherGainCents: number; otherGainLabel: string | null; manual: Map<string, number> },
  ): Promise<void> {
    const p = await this.draft(period, db);
    const month = payrollMonthBounds(period);
    const point = (await this.pointValue(period, db)).value.toFixed(4);
    const advances = await this.repo.advancesDue(period, db);
    const previous = new Map(p.slips.map((s) => [s.agentId, s]));
    const paid = (await this.repo.agents(db))
      .filter((a) => inService(a, month))
      .map((agent) => ({ agent, scale: scaleForPeriod(agent.scales, period) }))
      .filter((x): x is { agent: AgentRow; scale: NonNullable<typeof x.scale> } => x.scale !== null)
      .sort((a, b) => a.agent.matricule.localeCompare(b.agent.matricule));
    const bonuses = distributeBonus(cents(p.bonusEnvelope), paid.map((x) => x.scale.bonusPercent.toFixed(2)));

    const slips: Prisma.PayrollSlipCreateManyInput[] = [];
    const repayments: Prisma.PayrollRepaymentCreateManyInput[] = [];
    paid.forEach(({ agent, scale }, i) => {
      const old = previous.get(agent.id);
      const own = edit?.agentId === agent.id ? edit : null;
      const manual = own?.manual ?? new Map((old?.repayments ?? []).filter((r) => r.isManual).map((r) => [r.advanceId, cents(r.amount)]));
      const entry = {
        absenceDays: own ? own.absenceDays : (old?.absenceDays.toFixed(1) ?? '0'),
        sanctionCents: own ? own.sanctionCents : old ? cents(old.sanction) : 0,
        sanctionLabel: own ? own.sanctionLabel : (old?.sanctionLabel ?? null),
        otherGainCents: own ? own.otherGainCents : old ? cents(old.otherGain) : 0,
        otherGainLabel: own ? own.otherGainLabel : (old?.otherGainLabel ?? null),
      };
      const baseCents = baseSalaryCents(scale.payIndex.toFixed(2), point);
      const r = computeSlip({
        baseCents,
        bonusCents: bonuses[i],
        otherGainCents: entry.otherGainCents,
        absenceDays: entry.absenceDays,
        workingDays: p.workingDays,
        sanctionCents: entry.sanctionCents,
        advances: advances
          .filter((a) => a.agentId === agent.id)
          .map((a) => ({ id: a.id, balanceCents: cents(a.amount) - repaidCents(a), installmentCents: cents(a.installment), manualCents: manual.get(a.id) ?? null }))
          .filter((a) => a.balanceCents > 0),
      });
      const id = old?.id ?? randomUUID();
      slips.push({
        id,
        periodId: p.id,
        agentId: agent.id,
        matricule: agent.matricule,
        fullName: agent.fullName,
        jobTitle: agent.jobTitle,
        gradeLabel: scale.grade?.label ?? null,
        payIndex: scale.payIndex,
        pointValue: point,
        bonusPercent: scale.bonusPercent,
        baseSalary: fromCents(baseCents),
        bonus: fromCents(bonuses[i]),
        otherGain: fromCents(entry.otherGainCents),
        otherGainLabel: entry.otherGainLabel,
        gross: fromCents(r.grossCents),
        absenceDays: entry.absenceDays,
        absenceDeduction: fromCents(r.absenceCents),
        sanction: fromCents(entry.sanctionCents),
        sanctionLabel: entry.sanctionLabel,
        advanceRepayment: fromCents(r.repaymentCents),
        totalDeductions: fromCents(r.deductionCents),
        net: fromCents(r.netCents),
        createdAt: old?.createdAt ?? new Date(),
      });
      for (const x of r.repayments) repayments.push({ slipId: id, advanceId: x.id, amount: fromCents(x.cents), isManual: x.isManual });
    });
    await db.payrollPeriod.update({ where: { id: p.id }, data: { pointValue: point } });
    await this.repo.replaceSlips(p.id, slips, repayments, db);
  }
}

function nextMonth(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
}
