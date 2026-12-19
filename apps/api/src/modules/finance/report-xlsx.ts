import ExcelJS from 'exceljs';
import type { ReportColumn, ReportDocumentDto, ReportRow } from '@lims/shared';

const MONEY_FORMAT = '#,##0.00;[Red]-#,##0.00';
const BRAND = 'FF0F766E';

const toDate = (v: string) => {
  const d = new Date(v.length === 10 ? `${v}T00:00:00Z` : v);
  return Number.isNaN(d.getTime()) ? v : d;
};

function cellValue(col: ReportColumn, raw: ReportRow['cells'][string]): ExcelJS.CellValue {
  if (raw === null || raw === undefined || raw === '') return null;
  switch (col.kind) {
    case 'money':
    case 'percent':
      return typeof raw === 'number' ? raw : Number(raw);
    case 'int':
      return Number(raw);
    case 'date':
    case 'datetime':
      return typeof raw === 'string' ? toDate(raw) : raw;
    default:
      return String(raw);
  }
}

/**
 * Classeur Excel d'un rapport : même contenu que l'écran et l'impression.
 * Une feuille : en-tête du laboratoire, indicateurs, puis chaque tableau avec ses formats (montants, dates).
 */
export async function reportToXlsx(doc: Omit<ReportDocumentDto, 'code'>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SmartLIS';
  wb.created = new Date(doc.generatedAt);
  const ws = wb.addWorksheet(doc.title.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31), {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } },
    views: [{ showGridLines: false }],
  });
  const maxCols = Math.max(4, ...doc.sections.map((s) => s.columns.length));

  const title = ws.addRow([doc.lab.name]);
  title.font = { bold: true, size: 14 };
  const t2 = ws.addRow([doc.title]);
  t2.font = { bold: true, size: 13, color: { argb: BRAND } };
  if (doc.subtitle) ws.addRow([doc.subtitle]).font = { italic: true, color: { argb: 'FF475569' } };
  ws.addRow([`Édité le ${new Date(doc.generatedAt).toLocaleString('fr-FR', { timeZone: 'Africa/Kinshasa' })} — montants en ${doc.currency}`]).font = { size: 9, color: { argb: 'FF64748B' } };
  ws.addRow([]);

  if (doc.kpis.length > 0) {
    for (const k of doc.kpis) {
      const row = ws.addRow([k.label, k.kind === 'money' || k.kind === 'percent' || k.kind === 'int' ? Number(k.value) : k.value, k.hint ?? null]);
      row.getCell(1).font = { bold: true };
      if (k.kind === 'money') row.getCell(2).numFmt = MONEY_FORMAT;
    }
    ws.addRow([]);
  }

  const widths: number[] = new Array(maxCols).fill(10);
  for (const section of doc.sections) {
    if (section.title) {
      const r = ws.addRow([section.title]);
      r.font = { bold: true, size: 12, color: { argb: BRAND } };
    }
    const header = ws.addRow(section.columns.map((c) => c.label));
    header.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND } };
      cell.alignment = { vertical: 'middle', wrapText: true };
      cell.border = { bottom: { style: 'thin' } };
    });
    section.columns.forEach((c, i) => {
      widths[i] = Math.max(widths[i], c.width ?? 12);
    });
    if (section.rows.length === 0 && section.emptyText) ws.addRow([section.emptyText]).font = { italic: true, color: { argb: 'FF64748B' } };
    for (const row of section.rows) {
      const r = ws.addRow(section.columns.map((c) => cellValue(c, row.cells[c.key])));
      section.columns.forEach((c, i) => {
        const cell = r.getCell(i + 1);
        if (c.kind === 'money') cell.numFmt = MONEY_FORMAT;
        if (c.kind === 'percent') cell.numFmt = '0.00" %"';
        if (c.kind === 'date') cell.numFmt = 'dd/mm/yyyy';
        if (c.kind === 'datetime') cell.numFmt = 'dd/mm/yyyy hh:mm';
      });
      if (row.style === 'total' || row.style === 'subtotal' || row.style === 'heading') {
        r.font = { bold: true };
        r.eachCell({ includeEmpty: true }, (cell, col) => {
          if (col > section.columns.length) return;
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: row.style === 'total' ? 'FFE2E8F0' : row.style === 'heading' ? 'FFF1F5F9' : 'FFF8FAFC' } };
          if (row.style === 'total') cell.border = { top: { style: 'thin' } };
        });
      }
      if (row.style === 'muted' || row.style === 'cancelled') r.font = { color: { argb: 'FF64748B' }, strike: row.style === 'cancelled' };
    }
    if (section.note) ws.addRow([section.note]).font = { italic: true, size: 9, color: { argb: 'FF64748B' } };
    ws.addRow([]);
  }

  for (const check of doc.checks) {
    ws.addRow([`${check.ok ? '✔' : '✘'} ${check.label}${check.detail ? ` — ${check.detail}` : ''}`]).font = { color: { argb: check.ok ? 'FF047857' : 'FFB91C1C' } };
  }
  if (doc.footnote) ws.addRow([doc.footnote]).font = { italic: true, size: 9 };

  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = Math.min(w, 80);
  });
  ws.getColumn(1).width = Math.max(ws.getColumn(1).width ?? 10, 14);

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}
