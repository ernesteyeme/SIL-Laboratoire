import { Injectable } from '@nestjs/common';
import type { CatalogImportInput, CatalogImportReportDto } from '@lims/shared';
import { AuditService } from '../../core/audit/audit.service';
import { BusinessRuleError } from '../../core/errors/domain.exception';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';
import { planCatalogImport, type ExistingCatalog, type ExistingParameter } from './catalog-import';
import { buildCatalogTemplate, parseCatalogWorkbook, type CatalogSnapshot } from './catalog-workbook';

const money = (d: { toFixed(dp: number): string }) => d.toFixed(2);
const dec = (d: { toString(): string } | null) => (d === null ? null : d.toString());

/**
 * Import en masse du catalogue depuis un classeur Excel :
 *  - `preview` : contrôle complet, aucun enregistrement ;
 *  - `apply`   : nouveau contrôle puis application du plan dans UNE transaction (tout ou rien),
 *                chaque élément créé ou modifié étant tracé dans la piste d'audit avec le motif.
 */
@Injectable()
export class CatalogImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async template(prefill: boolean): Promise<Buffer> {
    return buildCatalogTemplate(prefill ? await this.snapshot() : null);
  }

  async preview(input: CatalogImportInput): Promise<CatalogImportReportDto> {
    const { report } = planCatalogImport(await this.parse(input), await this.existing(this.prisma), input.mode);
    return { filename: input.filename, applied: false, ...report };
  }

  async apply(input: CatalogImportInput): Promise<CatalogImportReportDto> {
    if (!input.reason) throw new BusinessRuleError('REASON_REQUIRED', 'Indiquez le motif de l’import (consigné dans la piste d’audit).');
    const parsed = await this.parse(input);
    const reason = `Import du catalogue « ${input.filename} » : ${input.reason}`;
    return this.prisma.$transaction(
      async (tx) => {
        // Verrou global : deux imports simultanés sont sérialisés.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('lims_catalog_import'))`;
        const { plan, report } = planCatalogImport(parsed, await this.existing(tx), input.mode);
        if (report.errors.length > 0) return { filename: input.filename, applied: false, ...report };
        const log = (action: 'CREATE' | 'UPDATE' | 'DELETE' | 'RESTORE', entity: 'LabSection' | 'SampleType' | 'Exam' | 'ExamParameter' | 'ReferenceRange' | 'ExamPanel' | 'Antibiotic', entityId: string, after: unknown, before?: unknown) =>
          this.audit.record(tx, { action, entity, entityId, after, before, reason });

        const sectionIds = new Map((await tx.labSection.findMany({ select: { id: true, code: true } })).map((s) => [s.code, s.id]));
        for (const s of plan.sections) {
          if (s.change === 'create') {
            const row = await tx.labSection.create({ data: { code: s.code, ...s.data } });
            sectionIds.set(s.code, row.id);
            await log('CREATE', 'LabSection', row.id, { code: s.code, ...s.data });
          } else if (s.change === 'update') {
            const id = sectionIds.get(s.code)!;
            const before = await tx.labSection.findUnique({ where: { id } });
            await tx.labSection.update({ where: { id }, data: s.data });
            await log('UPDATE', 'LabSection', id, s.data, { name: before?.name, displayOrder: before?.displayOrder, antibiogram: before?.antibiogram });
          }
        }

        const sampleIds = new Map((await tx.sampleType.findMany({ select: { id: true, code: true } })).map((s) => [s.code, s.id]));
        for (const t of plan.sampleTypes) {
          if (t.change === 'create') {
            const row = await tx.sampleType.create({ data: { code: t.code, ...t.data } });
            sampleIds.set(t.code, row.id);
            await log('CREATE', 'SampleType', row.id, { code: t.code, ...t.data });
          } else if (t.change === 'update') {
            const id = sampleIds.get(t.code)!;
            const before = await tx.sampleType.findUnique({ where: { id } });
            await tx.sampleType.update({ where: { id }, data: t.data });
            await log('UPDATE', 'SampleType', id, t.data, { name: before?.name, container: before?.container, instructions: before?.instructions });
          }
        }

        const examIds = new Map((await tx.exam.findMany({ select: { id: true, code: true } })).map((e) => [e.code, e.id]));
        for (const e of plan.exams) {
          const data = {
            name: e.data.name,
            shortName: e.data.shortName,
            sectionId: sectionIds.get(e.data.sectionCode)!,
            sampleTypeId: sampleIds.get(e.data.sampleTypeCode)!,
            price: e.data.price,
            turnaroundHours: e.data.turnaroundHours,
            patientInstructions: e.data.patientInstructions,
            displayOrder: e.data.displayOrder,
          };
          if (e.change === 'create') {
            // Créé inactif ; activé en fin d'import s'il a au moins un paramètre actif.
            const row = await tx.exam.create({ data: { code: e.code, ...data, isActive: false } });
            examIds.set(e.code, row.id);
            await log('CREATE', 'Exam', row.id, { code: e.code, ...e.data });
          } else if (e.change === 'update') {
            const id = examIds.get(e.code)!;
            const before = await tx.exam.findUnique({ where: { id } });
            await tx.exam.update({ where: { id }, data });
            await log('UPDATE', 'Exam', id, e.data, before && { name: before.name, price: money(before.price), turnaroundHours: before.turnaroundHours, sectionId: before.sectionId, sampleTypeId: before.sampleTypeId });
          }
        }

        const paramIds = new Map(
          (await tx.examParameter.findMany({ select: { id: true, code: true, exam: { select: { code: true } } } })).map((p) => [`${p.exam.code}|${p.code}`, p.id]),
        );
        for (const p of plan.parameters) {
          const key = `${p.examCode}|${p.code}`;
          if (p.change === 'create') {
            const row = await tx.examParameter.create({
              data: { examId: examIds.get(p.examCode)!, code: p.code, ...p.data, isActive: p.wantActive !== false },
            });
            paramIds.set(key, row.id);
            await log('CREATE', 'ExamParameter', row.id, { exam: p.examCode, code: p.code, ...p.data });
          } else if (p.change === 'update') {
            const id = paramIds.get(key)!;
            const before = await tx.examParameter.findUnique({ where: { id } });
            await tx.examParameter.update({ where: { id }, data: { ...p.data, isActive: p.wantActive ?? undefined } });
            await log('UPDATE', 'ExamParameter', id, { exam: p.examCode, code: p.code, ...p.data, isActive: p.wantActive ?? before?.isActive }, before && {
              name: before.name,
              resultType: before.resultType,
              unit: before.unit,
              decimals: before.decimals,
              choices: before.choices,
              isActive: before.isActive,
            });
          }
        }

        for (const g of plan.ranges) {
          const parameterId = paramIds.get(`${g.examCode}|${g.parameterCode}`)!;
          if (g.replaces > 0) {
            const old = await tx.referenceRange.findMany({ where: { parameterId } });
            await tx.referenceRange.deleteMany({ where: { parameterId } });
            for (const r of old) {
              await log('DELETE', 'ReferenceRange', r.id, undefined, {
                exam: g.examCode,
                parameter: g.parameterCode,
                sex: r.sex,
                ageMinDays: r.ageMinDays,
                ageMaxDays: r.ageMaxDays,
                low: dec(r.low),
                high: dec(r.high),
                criticalLow: dec(r.criticalLow),
                criticalHigh: dec(r.criticalHigh),
                normalText: r.normalText,
              });
            }
          }
          for (const r of g.ranges) {
            const row = await tx.referenceRange.create({
              data: {
                parameterId,
                sex: r.sex,
                ageMinDays: r.ageMinDays,
                ageMaxDays: r.ageMaxDays,
                low: r.low,
                high: r.high,
                criticalLow: r.criticalLow,
                criticalHigh: r.criticalHigh,
                normalText: r.normalText ?? null,
                comment: r.comment ?? null,
              },
            });
            await log('CREATE', 'ReferenceRange', row.id, { exam: g.examCode, parameter: g.parameterCode, ...r });
          }
        }

        for (const [code, active] of plan.activation) {
          const id = examIds.get(code)!;
          const current = await tx.exam.findUnique({ where: { id }, select: { isActive: true } });
          if (current?.isActive === active) continue;
          await tx.exam.update({ where: { id }, data: { isActive: active } });
          await log(active ? 'RESTORE' : 'DELETE', 'Exam', id, { code, isActive: active }, { code, isActive: current?.isActive });
        }

        for (const p of plan.panels) {
          if (p.change === 'unchanged') continue;
          const { examCodes, ...data } = p.data;
          const items = { create: examCodes.map((c, i) => ({ examId: examIds.get(c)!, displayOrder: i })) };
          const after = { code: p.code, ...data, exams: examCodes.join(', ') };
          const before = await tx.examPanel.findUnique({ where: { code: p.code }, include: { items: { orderBy: { displayOrder: 'asc' }, include: { exam: { select: { code: true } } } } } });
          if (!before) {
            const row = await tx.examPanel.create({ data: { code: p.code, ...data, items } });
            await log('CREATE', 'ExamPanel', row.id, after);
          } else {
            await tx.examPanelItem.deleteMany({ where: { panelId: before.id } });
            await tx.examPanel.update({ where: { id: before.id }, data: { ...data, items } });
            await log('UPDATE', 'ExamPanel', before.id, after, {
              code: before.code,
              name: before.name,
              price: money(before.price),
              displayOrder: before.displayOrder,
              isActive: before.isActive,
              exams: before.items.map((i) => i.exam.code).join(', '),
            });
          }
        }

        for (const a of plan.antibiotics) {
          if (a.change === 'unchanged') continue;
          const before = await tx.antibiotic.findUnique({ where: { code: a.code } });
          if (!before) {
            // Sans ordre indiqué : placé à la suite de sa famille, comme à l'écran.
            const last =
              a.data.displayOrder === undefined
                ? await tx.antibiotic.findFirst({ where: { family: { equals: a.data.family, mode: 'insensitive' } }, orderBy: { displayOrder: 'desc' }, select: { displayOrder: true } })
                : null;
            const row = await tx.antibiotic.create({ data: { code: a.code, ...a.data, displayOrder: a.data.displayOrder ?? last?.displayOrder } });
            await log('CREATE', 'Antibiotic', row.id, { code: a.code, ...a.data });
          } else {
            await tx.antibiotic.update({ where: { id: before.id }, data: a.data });
            await log('UPDATE', 'Antibiotic', before.id, { code: a.code, ...a.data }, {
              code: before.code,
              name: before.name,
              family: before.family,
              displayOrder: before.displayOrder,
              isActive: before.isActive,
            });
          }
        }

        return { filename: input.filename, applied: true, ...report };
      },
      { timeout: 300_000, maxWait: 20_000 },
    );
  }

  private async parse(input: CatalogImportInput) {
    const buffer = Buffer.from(input.contentBase64, 'base64');
    if (buffer.length < 100 || buffer.subarray(0, 2).toString() !== 'PK') {
      throw new BusinessRuleError('INVALID_FILE', 'Le fichier n’est pas un classeur Excel (.xlsx). Enregistrez-le au format « Classeur Excel ».');
    }
    try {
      return await parseCatalogWorkbook(buffer);
    } catch {
      throw new BusinessRuleError('INVALID_FILE', 'Classeur illisible : enregistrez-le au format .xlsx et réessayez.');
    }
  }

  /** Catalogue actuel, sous la forme attendue par le planificateur. */
  private async existing(db: Db): Promise<ExistingCatalog> {
    const [sections, sampleTypes, exams, panels, antibiotics] = await Promise.all([
      db.labSection.findMany(),
      db.sampleType.findMany(),
      db.exam.findMany({
        include: {
          section: { select: { code: true } },
          sampleType: { select: { code: true } },
          parameters: { include: { referenceRanges: true } },
        },
      }),
      db.examPanel.findMany({ include: { items: { orderBy: [{ displayOrder: 'asc' }, { examId: 'asc' }], include: { exam: { select: { code: true } } } } } }),
      db.antibiotic.findMany(),
    ]);
    return {
      sections: new Map(sections.map((s) => [s.code, { id: s.id, name: s.name, displayOrder: s.displayOrder, isActive: s.isActive, antibiogram: s.antibiogram }])),
      sampleTypes: new Map(sampleTypes.map((t) => [t.code, { id: t.id, name: t.name, container: t.container, instructions: t.instructions, isActive: t.isActive }])),
      exams: new Map(
        exams.map((e) => [
          e.code,
          {
            id: e.id,
            name: e.name,
            shortName: e.shortName,
            sectionCode: e.section.code,
            sampleTypeCode: e.sampleType.code,
            price: money(e.price),
            turnaroundHours: e.turnaroundHours,
            patientInstructions: e.patientInstructions,
            displayOrder: e.displayOrder,
            isActive: e.isActive,
            parameters: new Map<string, ExistingParameter>(
              e.parameters.map((p) => [
                p.code,
                {
                  id: p.id,
                  name: p.name,
                  resultType: p.resultType,
                  unit: p.unit,
                  decimals: p.decimals,
                  choices: p.choices,
                  displayOrder: p.displayOrder,
                  isActive: p.isActive,
                  ranges: p.referenceRanges.map((r) => ({
                    sex: r.sex,
                    ageMinDays: r.ageMinDays,
                    ageMaxDays: r.ageMaxDays,
                    normalText: r.normalText,
                    low: r.low === null ? null : Number(r.low),
                    high: r.high === null ? null : Number(r.high),
                    criticalLow: r.criticalLow === null ? null : Number(r.criticalLow),
                    criticalHigh: r.criticalHigh === null ? null : Number(r.criticalHigh),
                    comment: r.comment,
                  })),
                },
              ]),
            ),
          },
        ]),
      ),
      panels: new Map(
        panels.map((p) => [p.code, { name: p.name, price: money(p.price), examCodes: p.items.map((i) => i.exam.code), displayOrder: p.displayOrder, isActive: p.isActive }]),
      ),
      antibiotics: new Map(antibiotics.map((a) => [a.code, { name: a.name, family: a.family, displayOrder: a.displayOrder, isActive: a.isActive }])),
    };
  }

  private async snapshot(): Promise<CatalogSnapshot> {
    const [sections, sampleTypes, exams, panels, antibiotics] = await Promise.all([
      this.prisma.labSection.findMany({ orderBy: [{ displayOrder: 'asc' }, { code: 'asc' }] }),
      this.prisma.sampleType.findMany({ orderBy: { code: 'asc' } }),
      this.prisma.exam.findMany({
        orderBy: [{ section: { displayOrder: 'asc' } }, { displayOrder: 'asc' }, { code: 'asc' }],
        include: {
          section: { select: { code: true } },
          sampleType: { select: { code: true } },
          parameters: {
            orderBy: [{ displayOrder: 'asc' }, { code: 'asc' }],
            include: { referenceRanges: { orderBy: [{ sex: 'asc' }, { ageMinDays: 'asc' }] } },
          },
        },
      }),
      this.prisma.examPanel.findMany({
        orderBy: [{ displayOrder: 'asc' }, { code: 'asc' }],
        include: { items: { orderBy: [{ displayOrder: 'asc' }, { examId: 'asc' }], include: { exam: { select: { code: true } } } } },
      }),
      this.prisma.antibiotic.findMany({ orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }] }),
    ]);
    return {
      sections: sections.map((s) => ({ code: s.code, name: s.name, displayOrder: s.displayOrder, antibiogram: s.antibiogram })),
      sampleTypes: sampleTypes.map((t) => ({ code: t.code, name: t.name, container: t.container, instructions: t.instructions })),
      exams: exams.map((e) => ({
        code: e.code,
        name: e.name,
        shortName: e.shortName,
        section: e.section.code,
        sampleType: e.sampleType.code,
        price: money(e.price),
        turnaroundHours: e.turnaroundHours,
        patientInstructions: e.patientInstructions,
        displayOrder: e.displayOrder,
        isActive: e.isActive,
        parameters: e.parameters.map((p) => ({
          code: p.code,
          name: p.name,
          resultType: p.resultType,
          unit: p.unit,
          decimals: p.decimals,
          choices: p.choices,
          displayOrder: p.displayOrder,
          isActive: p.isActive,
          ranges: p.referenceRanges.map((r) => ({
            sex: r.sex,
            ageMinDays: r.ageMinDays,
            ageMaxDays: r.ageMaxDays,
            low: dec(r.low),
            high: dec(r.high),
            criticalLow: dec(r.criticalLow),
            criticalHigh: dec(r.criticalHigh),
            normalText: r.normalText,
            comment: r.comment,
          })),
        })),
      })),
      panels: panels.map((p) => ({ code: p.code, name: p.name, price: money(p.price), exams: p.items.map((i) => i.exam.code), displayOrder: p.displayOrder, isActive: p.isActive })),
      antibiotics: antibiotics.map((a) => ({ code: a.code, name: a.name, family: a.family, displayOrder: a.displayOrder, isActive: a.isActive })),
    };
  }
}
