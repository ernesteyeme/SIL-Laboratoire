import { Injectable } from '@nestjs/common';
import type { AntibioticDto, CreateAntibioticInput, UpdateAntibioticInput } from '@lims/shared';
import type { Antibiotic } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError, ConflictError, NotFoundError } from '../../core/errors/domain.exception';
import { PrismaService } from '../../core/prisma/prisma.service';
import { SectionAccessService } from '../../core/security/section-access.service';

const toDto = (a: Antibiotic): AntibioticDto => ({ id: a.id, code: a.code, name: a.name, family: a.family, isActive: a.isActive });
const auditView = (a: Antibiotic) => ({ code: a.code, name: a.name, family: a.family, isActive: a.isActive });

@Injectable()
export class AntibioticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sections: SectionAccessService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<AntibioticDto[]> {
    return (await this.prisma.antibiotic.findMany({ orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }] })).map(toDto);
  }

  /** Un biologiste ne gère la liste que s'il est habilité à un service qui fait des antibiogrammes. */
  private async assertCanManage(actor: RequestUser): Promise<void> {
    const allowed = await this.sections.allowedSections(actor);
    if (!allowed) return;
    const concerned = await this.prisma.labSection.count({ where: { id: { in: [...allowed] }, antibiogram: true } });
    if (concerned === 0) throw new BusinessRuleError('SECTION_NOT_AUTHORIZED', 'La liste des antibiotiques est gérée par les services qui font des antibiogrammes.');
  }

  private async assertFree(name: string, exceptId?: string): Promise<void> {
    const clash = await this.prisma.antibiotic.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) } });
    if (clash) throw new ConflictError(`L’antibiotique « ${clash.name} » existe déjà${clash.isActive ? '' : ' (désactivé)'}.`);
  }

  async create(input: CreateAntibioticInput, actor: RequestUser): Promise<AntibioticDto> {
    await this.assertCanManage(actor);
    if (await this.prisma.antibiotic.findUnique({ where: { code: input.code } })) throw new ConflictError(`Le code « ${input.code} » existe déjà.`);
    await this.assertFree(input.name);
    return this.prisma.$transaction(async (tx) => {
      // Placé à la suite de sa famille.
      const last = await tx.antibiotic.findFirst({ where: { family: { equals: input.family, mode: 'insensitive' } }, orderBy: { displayOrder: 'desc' } });
      const row = await tx.antibiotic.create({ data: { ...input, family: last?.family ?? input.family, ...(last ? { displayOrder: last.displayOrder } : {}) } });
      await this.audit.record(tx, { action: 'CREATE', entity: 'Antibiotic', entityId: row.id, after: auditView(row) });
      return toDto(row);
    });
  }

  async update(id: string, input: UpdateAntibioticInput, actor: RequestUser): Promise<AntibioticDto> {
    await this.assertCanManage(actor);
    const current = await this.prisma.antibiotic.findUnique({ where: { id } });
    if (!current) throw new NotFoundError('Antibiotique', id);
    if (input.isActive !== undefined && input.isActive !== current.isActive && !input.reason) {
      throw new BusinessRuleError('REASON_REQUIRED', 'Un motif est obligatoire pour activer ou désactiver un antibiotique.');
    }
    if (input.name) await this.assertFree(input.name, id);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.antibiotic.update({ where: { id }, data: { name: input.name, family: input.family, isActive: input.isActive } });
      await this.audit.record(tx, { action: 'UPDATE', entity: 'Antibiotic', entityId: id, before: auditView(current), after: auditView(row), reason: input.reason });
      return toDto(row);
    });
  }
}
