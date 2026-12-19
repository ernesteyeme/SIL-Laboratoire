import { Injectable } from '@nestjs/common';
import type { CreateEquipmentInput, EquipmentDto, UpdateEquipmentInput } from '@lims/shared';
import { AuditService } from '../../core/audit/audit.service';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError, ConflictError, NotFoundError } from '../../core/errors/domain.exception';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';
import { SectionAccessService, SectionNotAuthorizedError } from '../../core/security/section-access.service';

type Row = { id: string; name: string; technique: string; isActive: boolean; section: { id: string; name: string }; _count: { items: number } };
const include = { section: { select: { id: true, name: true } }, _count: { select: { items: true } } } as const;
const toDto = (e: Row): EquipmentDto => ({ id: e.id, section: e.section, name: e.name, technique: e.technique, isActive: e.isActive, usageCount: e._count.items });
const auditView = (e: { name: string; technique: string; isActive: boolean; sectionId?: string }) => ({ name: e.name, technique: e.technique, isActive: e.isActive });

/**
 * Appareils et techniques par service. Les techniciens et biologistes ne voient et ne gèrent que leurs services ;
 * l'administration et la qualité voient tout.
 */
@Injectable()
export class EquipmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sections: SectionAccessService,
    private readonly audit: AuditService,
  ) {}

  async list(actor: RequestUser, sectionId?: string, activeOnly = false): Promise<EquipmentDto[]> {
    const allowed = await this.sections.allowedSections(actor);
    const rows = await this.prisma.labEquipment.findMany({
      where: {
        ...(sectionId ? { sectionId } : {}),
        ...(allowed ? { sectionId: sectionId && allowed.has(sectionId) ? sectionId : { in: [...allowed] } } : {}),
        ...(activeOnly ? { isActive: true } : {}),
      },
      include,
      orderBy: [{ section: { displayOrder: 'asc' } }, { name: 'asc' }],
    });
    return rows.map(toDto);
  }

  private async assertSection(actor: RequestUser, sectionId: string, db: Db = this.prisma): Promise<{ id: string; name: string }> {
    const section = await db.labSection.findUnique({ where: { id: sectionId }, select: { id: true, name: true } });
    if (!section) throw new NotFoundError('Service', sectionId);
    const allowed = await this.sections.allowedSections(actor);
    if (allowed && !allowed.has(section.id)) throw new SectionNotAuthorizedError(section.name, 'gestion des appareils');
    return section;
  }

  async create(input: CreateEquipmentInput, actor: RequestUser): Promise<EquipmentDto> {
    const section = await this.assertSection(actor, input.sectionId);
    if (await this.prisma.labEquipment.findFirst({ where: { sectionId: section.id, name: { equals: input.name, mode: 'insensitive' } } })) {
      throw new ConflictError(`L’appareil « ${input.name} » existe déjà dans le service ${section.name}.`);
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.labEquipment.create({ data: { sectionId: section.id, name: input.name, technique: input.technique }, include });
      await this.audit.record(tx, { action: 'CREATE', entity: 'LabEquipment', entityId: row.id, after: auditView(row), reason: `Service ${section.name}` });
      return toDto(row);
    });
  }

  async update(id: string, input: UpdateEquipmentInput, actor: RequestUser): Promise<EquipmentDto> {
    const current = await this.prisma.labEquipment.findUnique({ where: { id } });
    if (!current) throw new NotFoundError('Appareil', id);
    const section = await this.assertSection(actor, current.sectionId);
    if (input.isActive !== undefined && input.isActive !== current.isActive && !input.reason) {
      throw new BusinessRuleError('REASON_REQUIRED', 'Un motif est obligatoire pour activer ou désactiver un appareil.');
    }
    if (input.name && input.name.toLowerCase() !== current.name.toLowerCase()) {
      const clash = await this.prisma.labEquipment.findFirst({ where: { sectionId: current.sectionId, name: { equals: input.name, mode: 'insensitive' }, id: { not: id } } });
      if (clash) throw new ConflictError(`L’appareil « ${input.name} » existe déjà dans le service ${section.name}.`);
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.labEquipment.update({
        where: { id },
        data: { name: input.name, technique: input.technique, isActive: input.isActive },
        include,
      });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'LabEquipment',
        entityId: id,
        before: auditView(current),
        after: auditView(row),
        reason: input.reason ?? `Service ${section.name}`,
      });
      return toDto(row);
    });
  }
}
