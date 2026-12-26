import { Injectable } from '@nestjs/common';
import { ANTIBIOGRAM_STANDARD_LABELS, resistancePercent, RESISTANCE_MIN_TESTED, type ResistanceQuery, type ResistanceReportDto } from '@lims/shared';
import ExcelJS from 'exceljs';
import { AuditService } from '../../core/audit/audit.service';
import { LabContextService } from '../../core/common/lab-context.service';
import { zonedPeriod } from '../../core/common/time';
import type { RequestUser } from '../../core/context/request-context';
import { createLabPdf, drawBand, drawDocTitle, drawFooters, drawLabHeader, drawTable, ensureSpace, loadLabHeader, PDF_COLORS, PDF_MARGIN, pdfToBuffer } from '../../core/pdf/lab-pdf';
import { PrismaService } from '../../core/prisma/prisma.service';
import { SectionAccessService, SectionNotAuthorizedError } from '../../core/security/section-access.service';
import { aggregateResistance } from './resistance';
import { sheet } from './statistics-xlsx';

const frDate = (iso: string) => iso.split('-').reverse().join('/');
const MODE_LABELS = { FIRST: 'Première souche de chaque patient pour un même germe', ALL: 'Toutes les souches, répétitions comprises' } as const;

/** Notes de lecture, communes à l'Excel et au PDF. */
function notesOf(r: ResistanceReportDto): string[] {
  return [
    `${MODE_LABELS[r.mode]}${r.repeated > 0 ? ` (${r.repeated} souche(s) répétée(s) écartée(s))` : ''}.`,
    '% R = souches résistantes / souches testées. Les souches « I » ne sont pas comptées comme résistantes.',
    `* Moins de ${RESISTANCE_MIN_TESTED} souches testées : pourcentage à interpréter avec prudence.`,
    ...(r.standards.EUCAST > 0 && r.standards.CLSI > 0
      ? [`Deux référentiels sont mélangés (${ANTIBIOGRAM_STANDARD_LABELS.EUCAST} : ${r.standards.EUCAST}, CLSI : ${r.standards.CLSI}) : « I » n’y a pas le même sens.`]
      : []),
  ];
}

/** Résistances aux antibiotiques, d'après les antibiogrammes validés sur la période (données agrégées, sans patient). */
@Injectable()
export class ResistanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lab: LabContextService,
    private readonly sections: SectionAccessService,
    private readonly audit: AuditService,
  ) {}

  async report(q: ResistanceQuery, actor: RequestUser): Promise<ResistanceReportDto> {
    const allowed = await this.sections.allowedSections(actor);
    // Un service qui n'en fait plus reste consultable pour ses anciens antibiogrammes.
    const concerned = await this.prisma.labSection.findMany({
      where: {
        ...(allowed ? { id: { in: [...allowed] } } : {}),
        OR: [{ antibiogram: true, isActive: true }, { exams: { some: { orderItems: { some: { isolates: { some: {} } } } } } }],
      },
      select: { id: true, name: true },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    });
    if (q.sectionId && allowed && !allowed.has(q.sectionId)) {
      const s = await this.prisma.labSection.findUnique({ where: { id: q.sectionId }, select: { name: true } });
      throw new SectionNotAuthorizedError(s?.name ?? 'demandé', 'consultation du rapport des résistances');
    }
    const { timezone } = await this.lab.settings();
    const { start, end } = zonedPeriod(q.from, q.to, timezone);
    const rows = await this.prisma.antibiogramIsolate.findMany({
      where: {
        orderItem: {
          analysisStatus: 'VALIDATED',
          validatedAt: { gte: start, lt: end },
          order: { status: { not: 'CANCELLED' } },
          exam: { sectionId: { in: q.sectionId ? [q.sectionId] : concerned.map((s) => s.id) } },
        },
      },
      select: {
        germ: true,
        standard: true,
        orderItem: { select: { order: { select: { patientId: true } } } },
        lines: { select: { antibioticId: true, interpretation: true } },
      },
      orderBy: [{ orderItem: { validatedAt: 'asc' } }, { position: 'asc' }],
    });
    const result = aggregateResistance(rows.map((r) => ({ ...r, patientId: r.orderItem.order.patientId })), q.isolates);
    const ids = [...new Set(result.germs.flatMap((g) => g.cells.map((c) => c.antibioticId)))];
    const antibiotics = await this.prisma.antibiotic.findMany({
      where: { id: { in: ids } },
      select: { id: true, code: true, name: true, family: true },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    });
    const rank = new Map(antibiotics.map((a, i) => [a.id, i]));
    for (const g of result.germs) g.cells.sort((a, b) => rank.get(a.antibioticId)! - rank.get(b.antibioticId)!);
    return { period: { from: q.from, to: q.to }, generatedAt: new Date().toISOString(), sections: concerned, mode: q.isolates, ...result, antibiotics };
  }

  private async exportData(q: ResistanceQuery, actor: RequestUser, format: string) {
    const [report, settings] = await Promise.all([this.report(q, actor), this.lab.settings()]);
    const scope = q.sectionId ? (report.sections.find((s) => s.id === q.sectionId)?.name ?? '') : report.sections.map((s) => s.name).join(', ');
    await this.audit.record(this.prisma, {
      action: 'CREATE',
      entity: 'Report',
      entityId: q.sectionId ?? 'resistances',
      after: { report: 'Résistances aux antibiotiques', services: scope, from: q.from, to: q.to, isolates: q.isolates, format },
      reason: `Export ${format} du rapport des résistances (${q.from} → ${q.to})`,
    });
    const printedAt = new Intl.DateTimeFormat('fr-FR', { timeZone: settings.timezone, dateStyle: 'short', timeStyle: 'short' }).format(new Date());
    return { report, settings, scope, printedAt, filename: `resistances-${q.from}_${q.to}` };
  }

  async xlsx(q: ResistanceQuery, actor: RequestUser): Promise<{ filename: string; content: Buffer }> {
    const { report: r, settings, scope, printedAt, filename } = await this.exportData(q, actor, 'Excel');
    const wb = new ExcelJS.Workbook();
    wb.creator = settings.name;
    const label = `du ${frDate(r.period.from)} au ${frDate(r.period.to)}`;
    const syn = wb.addWorksheet('Synthèse');
    syn.getColumn(1).width = 34;
    syn.getColumn(2).width = 80;
    const rows: [string, string | number][] = [
      ['Rapport des résistances aux antibiotiques', settings.name],
      ['Période', label],
      ['Services', scope],
      ['Édité le', printedAt],
      ['Souches prises en compte', r.isolates],
      ['Patients', r.patients],
      ...notesOf(r).map((n, i): [string, string] => [i === 0 ? 'Lecture' : '', n]),
    ];
    rows.forEach(([a, b], i) => {
      syn.getCell(i + 1, 1).value = a;
      syn.getCell(i + 1, 1).font = { bold: true };
      syn.getCell(i + 1, 2).value = b;
      syn.getCell(i + 1, 2).alignment = { horizontal: 'left', wrapText: true };
    });
    sheet(
      wb,
      'Pourcentage de résistance',
      `% de résistance par antibiotique et par germe — ${label} (vide : non testé)`,
      [{ label: 'Antibiotique', width: 44 }, ...r.germs.map((g) => ({ label: `${g.germ} (n = ${g.isolates})`, width: 22 }))],
      r.antibiotics.map((a) => [a.name, ...r.germs.map((g) => resistancePercent(g.cells.find((c) => c.antibioticId === a.id)))]),
    );
    const names = new Map(r.antibiotics.map((a) => [a.id, a]));
    sheet(
      wb,
      'Détail',
      `Souches testées par germe et par antibiotique — ${label}`,
      [
        { label: 'Germe', width: 30 }, { label: 'Souches du germe', width: 16 }, { label: 'Antibiotique', width: 44 }, { label: 'Famille', width: 24 },
        { label: 'Testées', width: 10 }, { label: 'S', width: 8 }, { label: 'I', width: 8 }, { label: 'R', width: 8 }, { label: '% R', width: 8 },
      ],
      r.germs.flatMap((g) => g.cells.map((c) => [g.germ, g.isolates, names.get(c.antibioticId)!.name, names.get(c.antibioticId)!.family, c.tested, c.s, c.i, c.r, resistancePercent(c)])),
    );
    return { filename: `${filename}.xlsx`, content: Buffer.from(await wb.xlsx.writeBuffer()) };
  }

  async pdf(q: ResistanceQuery, actor: RequestUser): Promise<{ filename: string; content: Buffer }> {
    const { report: r, settings, scope, printedAt, filename } = await this.exportData(q, actor, 'PDF');
    const lab = await loadLabHeader(this.prisma, settings);
    const names = new Map(r.antibiotics.map((a) => [a.id, a.name]));
    const doc = createLabPdf({ title: `Résistances aux antibiotiques ${r.period.from} – ${r.period.to}`, author: lab.name, subject: 'Rapports et statistiques' });
    const content = await pdfToBuffer(doc, () => {
      const width = doc.page.width - 2 * PDF_MARGIN;
      drawLabHeader(doc, lab);
      drawDocTitle(doc, 'RÉSISTANCES AUX ANTIBIOTIQUES', printedAt, { text: `Période du ${frDate(r.period.from)} au ${frDate(r.period.to)}` });
      doc.font('B').fontSize(9).fillColor(PDF_COLORS.text).text(`${scope || 'Aucun service'} · ${r.isolates} souche(s) · ${r.patients} patient(s)`, PDF_MARGIN, doc.y, { width });
      doc.moveDown(0.3);
      doc.font('R').fontSize(7.5).fillColor(PDF_COLORS.muted);
      for (const note of notesOf(r)) doc.text(note, PDF_MARGIN, doc.y, { width });
      doc.moveDown(1);
      if (r.germs.length === 0) doc.font('R').fontSize(10).fillColor(PDF_COLORS.text).text('Aucun antibiogramme validé sur la période.', PDF_MARGIN, doc.y, { width });
      for (const g of r.germs) {
        // Le titre d'un germe reste avec ses premières lignes.
        ensureSpace(doc, 100);
        drawBand(doc, `${g.germ} — ${g.isolates} souche(s)`);
        drawTable(
          doc,
          [
            // Répété en haut de page quand le tableau continue : le germe reste visible.
            { label: `Antibiotique (${g.germ})`, weight: 5 },
            { label: 'Testées', weight: 1.1, align: 'right' },
            { label: 'S', weight: 0.8, align: 'right' },
            { label: 'I', weight: 0.8, align: 'right' },
            { label: 'R', weight: 0.8, align: 'right' },
            { label: '% R', weight: 1.2, align: 'right' },
          ],
          g.cells.map((c) => ({
            cells: [names.get(c.antibioticId) ?? '', String(c.tested), String(c.s), String(c.i), String(c.r), `${resistancePercent(c)} %${c.tested < RESISTANCE_MIN_TESTED ? ' *' : ''}`],
          })),
        );
      }
      drawFooters(doc, `Édité le ${printedAt} par ${actor.fullName}. Antibiogrammes validés seulement.`, 'Résistances aux antibiotiques');
    });
    return { filename: `${filename}.pdf`, content };
  }
}
