import { Injectable } from '@nestjs/common';
import {
  fromCents,
  type AuditLogDto,
  type CreatePayrollAdvanceInput,
  type CreatePayrollAgentInput,
  type Paginated,
  type PaginationQuery,
  type PayrollAdvanceDto,
  type PayrollAgentDto,
  type PayrollGradeDto,
  type PayrollGradeInput,
  type PayrollLinkableUserDto,
  type PayrollPointValueDto,
  type PayrollPointValueInput,
  type PayrollScaleDto,
  type PayrollScaleInput,
  type UpdatePayrollAgentInput,
} from '@lims/shared';
import { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import { LabContextService } from '../../core/common/lab-context.service';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError, ConflictError, NotFoundError } from '../../core/errors/domain.exception';
import { NumberingService } from '../../core/numbering/numbering.service';
import type { Db } from '../../core/prisma/prisma.service';
import { agentAuditView, repaidCents, toAdvanceDto, toAgentDto, toGradeDto, toPointValueDto, toScaleDto } from './payroll.mapper';
import { PayrollPeriodsService } from './payroll-periods.service';
import { PayrollRepository, scaleInclude } from './payroll.repository';

const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** Agents, grades, barèmes historisés, avances et prêts. Chaque changement met à jour le brouillon ouvert, jamais une paie clôturée. */
@Injectable()
export class PayrollSettingsService {
  constructor(
    private readonly repo: PayrollRepository,
    private readonly periods: PayrollPeriodsService,
    private readonly numbering: NumberingService,
    private readonly lab: LabContextService,
    private readonly audit: AuditService,
  ) {}

  // --- Agents -------------------------------------------------------------------------------

  async agents(): Promise<PayrollAgentDto[]> {
    const today = await this.periods.today();
    return (await this.repo.agents()).map((a) => toAgentDto(a, today));
  }

  linkableUsers(): Promise<PayrollLinkableUserDto[]> {
    return this.repo.linkableUsers();
  }

  private async checkUser(userId: string | null | undefined, agentId: string | null, db: Db): Promise<void> {
    if (!userId) return;
    const user = await db.user.findUnique({ where: { id: userId }, select: { isServiceAccount: true, payrollAgent: { select: { id: true, matricule: true } } } });
    if (!user || user.isServiceAccount) throw new BusinessRuleError('USER_NOT_LINKABLE', 'Compte utilisateur introuvable ou technique.');
    if (user.payrollAgent && user.payrollAgent.id !== agentId) throw new ConflictError(`Ce compte est déjà relié à l’agent ${user.payrollAgent.matricule}.`);
  }

  private async checkGrade(gradeId: string | null | undefined, db: Db): Promise<void> {
    if (!gradeId) return;
    const grade = await db.payrollGrade.findUnique({ where: { id: gradeId } });
    if (!grade || !grade.isActive) throw new BusinessRuleError('GRADE_INACTIVE', 'Grade inconnu ou désactivé.');
  }

  async createAgent(input: CreatePayrollAgentInput, actor: RequestUser): Promise<PayrollAgentDto> {
    return this.periods.run(async (tx) => {
      await this.checkUser(input.userId, null, tx);
      await this.checkGrade(input.gradeId, tx);
      await this.periods.assertPeriodOpen(input.effectiveFrom, tx);
      const { id } = await tx.payrollAgent.create({
        data: {
          matricule: await this.numbering.payrollMatricule(tx),
          fullName: input.fullName,
          jobTitle: input.jobTitle ?? null,
          userId: input.userId ?? null,
          hiredOn: day(input.hiredOn),
          scales: {
            create: {
              gradeId: input.gradeId ?? null,
              payIndex: input.payIndex,
              bonusPercent: input.bonusPercent,
              effectiveFrom: input.effectiveFrom,
              reason: 'Affectation initiale',
              createdById: actor.id,
            },
          },
        },
      });
      const a = (await this.repo.agent(id, tx))!;
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'PayrollAgent',
        entityId: id,
        after: { ...agentAuditView(a), payIndex: input.payIndex, bonusPercent: input.bonusPercent, effectiveFrom: input.effectiveFrom },
        reason: `Agent ${a.matricule} ${a.fullName}`,
      });
      await this.periods.refreshDraft(tx);
      return toAgentDto(a, await this.periods.today(tx));
    });
  }

  async updateAgent(id: string, input: UpdatePayrollAgentInput): Promise<PayrollAgentDto> {
    return this.periods.run(async (tx) => {
      const before = await this.repo.agent(id, tx);
      if (!before) throw new NotFoundError('Agent', id);
      await this.checkUser(input.userId, id, tx);
      await tx.payrollAgent.update({
        where: { id },
        data: { fullName: input.fullName, jobTitle: input.jobTitle ?? null, userId: input.userId ?? null, hiredOn: day(input.hiredOn), leftOn: input.leftOn ? day(input.leftOn) : null },
      });
      const after = (await this.repo.agent(id, tx))!;
      await this.audit.record(tx, { action: 'UPDATE', entity: 'PayrollAgent', entityId: id, before: agentAuditView(before), after: agentAuditView(after), reason: `Agent ${after.matricule} ${after.fullName}` });
      await this.periods.refreshDraft(tx);
      return toAgentDto(after, await this.periods.today(tx));
    });
  }

  async scaleHistory(agentId: string): Promise<PayrollScaleDto[]> {
    const a = await this.repo.agent(agentId);
    if (!a) throw new NotFoundError('Agent', agentId);
    return [...a.scales].sort((x, y) => y.effectiveFrom.localeCompare(x.effectiveFrom) || Number(y.seq - x.seq)).map(toScaleDto);
  }

  /** Nouvel indice et nouveau pourcentage à partir d'un mois : les lignes précédentes de la grille sont conservées. */
  async assignScale(agentId: string, input: PayrollScaleInput, actor: RequestUser): Promise<PayrollAgentDto> {
    return this.periods.run(async (tx) => {
      const agent = await this.repo.agent(agentId, tx);
      if (!agent) throw new NotFoundError('Agent', agentId);
      await this.checkGrade(input.gradeId, tx);
      await this.periods.assertPeriodOpen(input.effectiveFrom, tx);
      const today = await this.periods.today(tx);
      const before = toAgentDto(agent, today).scale;
      const created = await tx.payrollScale.create({
        data: { agentId, gradeId: input.gradeId ?? null, payIndex: input.payIndex, bonusPercent: input.bonusPercent, effectiveFrom: input.effectiveFrom, reason: input.reason, createdById: actor.id },
        include: scaleInclude,
      });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'PayrollScale',
        entityId: agentId,
        before: before && { grade: before.grade?.label, payIndex: before.payIndex, bonusPercent: before.bonusPercent, effectiveFrom: before.effectiveFrom },
        after: { grade: created.grade?.label, payIndex: created.payIndex.toFixed(2), bonusPercent: created.bonusPercent.toFixed(2), effectiveFrom: created.effectiveFrom },
        reason: `${agent.matricule} ${agent.fullName} : ${input.reason}`,
      });
      await this.periods.refreshDraft(tx);
      return toAgentDto((await this.repo.agent(agentId, tx))!, today);
    });
  }

  // --- Grades et valeur du point --------------------------------------------------------------

  async grades(): Promise<PayrollGradeDto[]> {
    return (await this.repo.grades()).map(toGradeDto);
  }

  async saveGrade(id: string | null, input: PayrollGradeInput): Promise<PayrollGradeDto> {
    try {
      return await this.periods.run(async (tx) => {
        const before = id ? await tx.payrollGrade.findUnique({ where: { id } }) : null;
        if (id && !before) throw new NotFoundError('Grade', id);
        const g = id ? await tx.payrollGrade.update({ where: { id }, data: input }) : await tx.payrollGrade.create({ data: input });
        await this.audit.record(tx, { action: id ? 'UPDATE' : 'CREATE', entity: 'PayrollGrade', entityId: g.id, before: before ? toGradeDto(before) : undefined, after: toGradeDto(g), reason: `Grade ${g.label}` });
        return toGradeDto(g);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError(`Le code ${input.code} est déjà utilisé.`);
      throw err;
    }
  }

  async pointValues(): Promise<PayrollPointValueDto[]> {
    return (await this.repo.pointValues()).map(toPointValueDto);
  }

  async setPointValue(input: PayrollPointValueInput, actor: RequestUser): Promise<PayrollPointValueDto[]> {
    return this.periods.run(async (tx) => {
      await this.periods.assertPeriodOpen(input.effectiveFrom, tx);
      const previous = (await this.repo.pointValues(tx))[0];
      const created = await tx.payrollPointValue.create({ data: { ...input, createdById: actor.id } });
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'PayrollPointValue',
        entityId: created.id,
        before: previous && { value: previous.value.toFixed(4), effectiveFrom: previous.effectiveFrom },
        after: { value: created.value.toFixed(4), effectiveFrom: created.effectiveFrom },
        reason: input.reason,
      });
      await this.periods.refreshDraft(tx);
      return (await this.repo.pointValues(tx)).map(toPointValueDto);
    });
  }

  // --- Avances et prêts -------------------------------------------------------------------------

  async advances(): Promise<PayrollAdvanceDto[]> {
    return (await this.repo.advances()).map(toAdvanceDto);
  }

  async createAdvance(input: CreatePayrollAdvanceInput, actor: RequestUser): Promise<PayrollAdvanceDto> {
    return this.periods.run(async (tx) => {
      const existing = await tx.payrollAdvance.findUnique({ where: { requestKey: input.requestKey }, select: { id: true } });
      if (existing) return toAdvanceDto((await this.repo.advance(existing.id, tx))!); // double envoi
      const agent = await this.repo.agent(input.agentId, tx);
      if (!agent) throw new NotFoundError('Agent', input.agentId);
      const today = await this.periods.today(tx);
      if (!toAgentDto(agent, today).isActive) throw new BusinessRuleError('AGENT_LEFT', `${agent.fullName} ne fait plus partie du personnel.`);
      await this.periods.assertPeriodOpen(input.firstPeriod, tx);
      const settings = await this.lab.settings(tx);
      const { id } = await tx.payrollAdvance.create({ data: { ...input, number: await this.numbering.payrollAdvanceNumber(tx, settings.timezone), createdById: actor.id } });
      const dto = toAdvanceDto((await this.repo.advance(id, tx))!);
      await this.audit.record(tx, { action: 'CREATE', entity: 'PayrollAdvance', entityId: id, after: dto, reason: input.reason });
      await this.periods.refreshDraft(tx);
      return dto;
    });
  }

  async cancelAdvance(id: string, reason: string, actor: RequestUser): Promise<PayrollAdvanceDto> {
    return this.periods.run(async (tx) => {
      const a = await this.repo.advance(id, tx);
      if (!a) throw new NotFoundError('Avance', id);
      if (a.status === 'CANCELLED') throw new BusinessRuleError('ADVANCE_CANCELLED', 'Cette avance est déjà annulée.');
      const repaid = repaidCents(a);
      if (repaid > 0) throw new BusinessRuleError('ADVANCE_PARTLY_REPAID', `${fromCents(repaid)} ont déjà été retenus sur des paies clôturées : l’avance ne peut plus être annulée.`);
      await tx.payrollAdvance.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: actor.id, cancellationReason: reason } });
      const after = toAdvanceDto((await this.repo.advance(id, tx))!);
      await this.audit.record(tx, { action: 'DELETE', entity: 'PayrollAdvance', entityId: id, before: toAdvanceDto(a), after, reason });
      await this.periods.refreshDraft(tx);
      return after;
    });
  }

  // --- Journal ------------------------------------------------------------------------------------

  auditLog(query: PaginationQuery): Promise<Paginated<AuditLogDto>> {
    return this.audit.list(query, 'payroll');
  }
}
