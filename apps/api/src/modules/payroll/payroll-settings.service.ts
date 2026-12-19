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
  type PayrollLinkableUserDto,
  type PayrollScaleDto,
  type UpdatePayrollAgentInput,
} from '@lims/shared';
import { changedFields } from '../../core/audit/audit-serializer';
import { AuditService } from '../../core/audit/audit.service';
import { LabContextService } from '../../core/common/lab-context.service';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError, ConflictError, NotFoundError } from '../../core/errors/domain.exception';
import { NumberingService } from '../../core/numbering/numbering.service';
import type { Db } from '../../core/prisma/prisma.service';
import { agentAuditView, percentOf, repaidCents, toAdvanceDto, toAgentDto, toScaleDto } from './payroll.mapper';
import { PayrollPeriodsService } from './payroll-periods.service';
import { PayrollRepository } from './payroll.repository';

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** Agents, pourcentages historisés, avances et prêts. Chaque changement met à jour le brouillon ouvert, jamais une paie clôturée. */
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

  private async checkMatricule(matricule: string, agentId: string | null, db: Db): Promise<void> {
    const owner = await this.repo.matriculeOwner(matricule, db);
    if (owner && owner.id !== agentId) throw new ConflictError(`Le matricule ${matricule} est déjà celui de ${owner.fullName}.`);
  }

  /** Numéro automatique, en sautant les matricules déjà saisis à la main. */
  private async automaticMatricule(db: Db): Promise<string> {
    for (;;) {
      const matricule = await this.numbering.payrollMatricule(db);
      if (!(await this.repo.matriculeOwner(matricule, db))) return matricule;
    }
  }

  async createAgent(input: CreatePayrollAgentInput, actor: RequestUser): Promise<PayrollAgentDto> {
    return this.periods.run(async (tx) => {
      await this.checkUser(input.userId, null, tx);
      if (input.matricule) await this.checkMatricule(input.matricule, null, tx);
      const { id } = await tx.payrollAgent.create({
        data: {
          matricule: input.matricule ?? (await this.automaticMatricule(tx)),
          fullName: input.fullName,
          jobTitle: input.jobTitle ?? null,
          userId: input.userId ?? null,
          hiredOn: day(input.hiredOn),
          scales: {
            create: {
              bonusPercent: input.bonusPercent,
              effectiveFrom: await this.periods.nextPeriod(tx),
              reason: 'Enregistrement de l’agent',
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
        after: { ...agentAuditView(a), bonusPercent: percentOf(a) },
        reason: `Agent ${a.matricule} ${a.fullName}`,
      });
      await this.periods.refreshDraft(tx);
      return toAgentDto(a, await this.periods.today(tx));
    });
  }

  /** Fiche, matricule et pourcentage. Les bulletins déjà clôturés gardent l'ancien matricule et l'ancien pourcentage. */
  async updateAgent(id: string, input: UpdatePayrollAgentInput, actor: RequestUser): Promise<PayrollAgentDto> {
    return this.periods.run(async (tx) => {
      const before = await this.repo.agent(id, tx);
      if (!before) throw new NotFoundError('Agent', id);
      await this.checkUser(input.userId, id, tx);
      await this.checkMatricule(input.matricule, id, tx);
      await tx.payrollAgent.update({
        where: { id },
        data: { matricule: input.matricule, fullName: input.fullName, jobTitle: input.jobTitle ?? null, userId: input.userId ?? null, hiredOn: day(input.hiredOn), leftOn: input.leftOn ? day(input.leftOn) : null },
      });
      const percentChanged = Number(input.bonusPercent) !== Number(percentOf(before)) || before.scales.length === 0;
      if (percentChanged) {
        await tx.payrollScale.create({
          data: { agentId: id, bonusPercent: input.bonusPercent, effectiveFrom: await this.periods.nextPeriod(tx), reason: 'Modification du pourcentage', createdById: actor.id },
        });
      }
      const after = (await this.repo.agent(id, tx))!;
      const label = `${after.matricule} ${after.fullName}`;
      if (changedFields(agentAuditView(before), agentAuditView(after)).length > 0) {
        await this.audit.record(tx, { action: 'UPDATE', entity: 'PayrollAgent', entityId: id, before: agentAuditView(before), after: agentAuditView(after), reason: `Agent ${label}` });
      }
      if (percentChanged) {
        await this.audit.record(tx, { action: 'UPDATE', entity: 'PayrollScale', entityId: id, before: { bonusPercent: percentOf(before) }, after: { bonusPercent: percentOf(after) }, reason: `Pourcentage de ${label}` });
      }
      await this.periods.refreshDraft(tx);
      return toAgentDto(after, await this.periods.today(tx));
    });
  }

  async scaleHistory(agentId: string): Promise<PayrollScaleDto[]> {
    const a = await this.repo.agent(agentId);
    if (!a) throw new NotFoundError('Agent', agentId);
    return [...a.scales].sort((x, y) => Number(y.seq - x.seq)).map(toScaleDto);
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
      if (repaid > 0) throw new BusinessRuleError('ADVANCE_PARTLY_REPAID', `${fromCents(repaid)} ${a.currency} ont déjà été retenus sur des paies clôturées : l’avance ne peut plus être annulée.`);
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
