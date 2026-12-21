import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODES, fromCents, toCents, type CreatePanelInput, type PanelDto, type UpdatePanelInput } from '@lims/shared';
import { AuditService } from '../../core/audit/audit.service';
import { changedFields } from '../../core/audit/audit-serializer';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError, ConflictError, DomainException, NotFoundError } from '../../core/errors/domain.exception';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';
import { PanelsRepository, type PanelRow } from './panels.repository';

const money = (d: { toFixed(dp: number): string }) => d.toFixed(2);

export function toPanelDto(p: PanelRow, showPrices: boolean): PanelDto {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    price: showPrices ? money(p.price) : null,
    displayOrder: p.displayOrder,
    isActive: p.isActive,
    exams: p.items.map((i) => ({
      id: i.exam.id,
      code: i.exam.code,
      name: i.exam.name,
      isActive: i.exam.isActive,
      section: i.exam.section.name,
      sampleType: i.exam.sampleType.name,
      turnaroundHours: i.exam.turnaroundHours,
    })),
    examsTotal: showPrices ? fromCents(p.items.reduce((s, i) => s + toCents(money(i.exam.price)), 0)) : null,
    updatedAt: p.updatedAt.toISOString(),
  };
}

function panelAuditView(p: PanelRow) {
  return {
    code: p.code,
    name: p.name,
    price: money(p.price),
    displayOrder: p.displayOrder,
    isActive: p.isActive,
    exams: p.items.map((i) => i.exam.code).join(', '),
  };
}

/**
 * Bilans (profils) : groupes d'examens demandés en une fois à la réception, à prix forfaitaire.
 * À l'enregistrement d'une demande, chaque examen du bilan devient un examen distinct (voir OrdersService).
 */
@Injectable()
export class PanelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: PanelsRepository,
    private readonly audit: AuditService,
  ) {}

  async list(status: 'active' | 'inactive' | 'all', showPrices: boolean): Promise<PanelDto[]> {
    return (await this.repo.list(status)).map((p) => toPanelDto(p, showPrices));
  }

  async get(id: string, showPrices: boolean): Promise<PanelDto> {
    const p = await this.repo.find(id);
    if (!p) throw new NotFoundError('Bilan', id);
    return toPanelDto(p, showPrices);
  }

  async create(input: CreatePanelInput): Promise<PanelDto> {
    if (await this.repo.findByCode(input.code)) {
      throw new ConflictError(`Le code de bilan « ${input.code} » existe déjà.`, [{ path: 'code', message: 'Code déjà utilisé.' }]);
    }
    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertExamsExist(input.examIds, tx);
      const panel = await this.repo.create(
        { code: input.code, name: input.name, price: input.price, displayOrder: input.displayOrder, examIds: input.examIds },
        tx,
      );
      await this.audit.record(tx, { action: 'CREATE', entity: 'ExamPanel', entityId: panel.id, after: panelAuditView(panel) });
      return panel;
    });
    return toPanelDto(created, true);
  }

  async update(id: string, input: UpdatePanelInput, actor: RequestUser): Promise<PanelDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.repo.lock(id, tx);
      const current = await this.repo.find(id, tx);
      if (!current) throw new NotFoundError('Bilan', id);

      // Comme pour les examens, le tarif relève de l'administration (impact financier).
      if (input.price !== undefined && money(current.price) !== Number(input.price).toFixed(2) && !actor.roles.includes('ADMIN')) {
        throw new DomainException(HttpStatus.FORBIDDEN, ERROR_CODES.ACCESS_DENIED, 'Seul un administrateur peut modifier le tarif d’un bilan.', {
          rule: 'PRICE_CHANGE_ADMIN_ONLY',
        });
      }
      if (input.isActive === current.isActive) {
        throw new BusinessRuleError('STATUS_UNCHANGED', current.isActive ? 'Ce bilan est déjà actif.' : 'Ce bilan est déjà inactif.');
      }
      if (input.examIds) await this.assertExamsExist(input.examIds, tx);

      const next = await this.repo.update(
        id,
        { name: input.name, price: input.price, displayOrder: input.displayOrder, isActive: input.isActive, examIds: input.examIds },
        tx,
      );
      const before = panelAuditView(current);
      const after = panelAuditView(next);
      const fields = changedFields(before, after);
      if (fields.length > 0) {
        await this.audit.record(tx, {
          action: input.isActive === false ? 'DELETE' : input.isActive === true ? 'RESTORE' : 'UPDATE',
          entity: 'ExamPanel',
          entityId: id,
          before,
          after,
          reason: input.reason ?? `Champs modifiés : ${fields.join(', ')}`,
        });
      }
      return next;
    });
    return toPanelDto(updated, true);
  }

  private async assertExamsExist(examIds: string[], db: Db): Promise<void> {
    const exams = await this.repo.examsByIds(examIds, db);
    const missing = examIds.filter((id) => !exams.some((e) => e.id === id));
    if (missing.length > 0) {
      throw new BusinessRuleError('EXAM_NOT_FOUND', `${missing.length} examen(s) du bilan n’existent pas. Actualisez la sélection.`);
    }
  }
}
