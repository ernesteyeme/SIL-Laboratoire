import { formatPayrollMonth, PAYROLL_ADVANCE_KIND_LABELS, type PayrollPeriodDto, type PayrollSlipDto, type ReportDocumentDto, type ReportRow } from '@lims/shared';
import {
  createLabPdf,
  drawBand,
  drawDocTitle,
  drawFooters,
  drawLabHeader,
  drawTable,
  ensureSpace,
  PDF_COLORS,
  PDF_MARGIN,
  pdfToBuffer,
  type LabHeaderInfo,
} from '../../core/pdf/lab-pdf';

const num = (v: string, dp = 2) =>
  new Intl.NumberFormat('fr-FR', { minimumFractionDigits: dp, maximumFractionDigits: Math.max(dp, 4) })
    .format(Number(v))
    // Espaces fines absentes de certaines polices : espace insécable classique.
    .replace(/\u202f/g, '\u00a0');
const frDate = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
const DRAFT = { text: 'BROUILLON — montants provisoires, document sans valeur de bulletin', alert: true };

export interface DocumentContext {
  lab: LabHeaderInfo;
  footer: string | null;
  printedAt: string;
}

function drawSlip(doc: PDFKit.PDFDocument, p: PayrollPeriodDto, s: PayrollSlipDto, ctx: DocumentContext): void {
  const M = PDF_MARGIN;
  const width = doc.page.width - 2 * M;
  const money = (v: string) => `${num(v)} ${p.currency}`;
  drawLabHeader(doc, ctx.lab);
  drawDocTitle(doc, 'BULLETIN DE PAIE', ctx.printedAt, p.status === 'DRAFT' ? DRAFT : { text: `N° ${s.number} — clôturé le ${frDate(p.closedAt!)}` });

  const identity: [string, string][] = [
    ['Mois', formatPayrollMonth(p.period)],
    ['Matricule', s.matricule],
    ['Nom', s.fullName],
    ['Grade', s.gradeLabel ?? '—'],
    ['Fonction', s.jobTitle ?? '—'],
    ['Indice', num(s.payIndex, 0)],
  ];
  const top = doc.y;
  identity.forEach(([label, value], i) => {
    const x = M + (i % 2) * (width / 2);
    const y = top + Math.floor(i / 2) * 18;
    doc.font('R').fontSize(8.5).fillColor(PDF_COLORS.muted).text(label, x, y, { width: 70 });
    doc.font('B').fontSize(9).fillColor(PDF_COLORS.text).text(value, x + 70, y, { width: width / 2 - 80, height: 14, ellipsis: true });
  });
  doc.y = top + 3 * 18 + 8;
  doc.x = M;

  const columns = [
    { label: 'Désignation', weight: 2.5 },
    { label: 'Base de calcul', weight: 5 },
    { label: `Montant (${p.currency})`, weight: 2, align: 'right' as const },
  ];
  drawBand(doc, 'Gains');
  drawTable(doc, columns, [
    { cells: ['Salaire de base', `Indice ${num(s.payIndex, 0)} × point ${num(s.pointValue)}`, num(s.baseSalary)] },
    { cells: ['Prime', `${num(s.bonusPercent, 0)} % de l’enveloppe de ${money(p.bonusEnvelope)}`, num(s.bonus)] },
    ...(Number(s.otherGain) > 0 ? [{ cells: ['Autre gain', s.otherGainLabel ?? '', num(s.otherGain)] }] : []),
    { cells: ['Total brut', '', num(s.gross)], bold: true },
  ]);
  drawBand(doc, 'Retenues');
  drawTable(doc, columns, [
    ...(Number(s.absenceDays) > 0 ? [{ cells: ['Absences', `${num(s.absenceDays, 0)} jour(s) sur ${p.workingDays} jours ouvrés`, num(s.absenceDeduction)] }] : []),
    ...(Number(s.sanction) > 0 ? [{ cells: ['Sanction', s.sanctionLabel ?? '', num(s.sanction)] }] : []),
    ...s.repayments
      .filter((r) => Number(r.amount) > 0)
      .map((r) => ({ cells: [PAYROLL_ADVANCE_KIND_LABELS[r.kind], `${r.advanceNumber}, solde après retenue : ${money(r.balanceAfter)}`, num(r.amount)] })),
    { cells: ['Total des retenues', '', num(s.totalDeductions)], bold: true },
  ]);

  ensureSpace(doc, 130);
  const y = doc.y + 4;
  doc.rect(M, y, width, 30).fill(PDF_COLORS.brand);
  doc.font('B').fontSize(12).fillColor('#ffffff').text('NET À PAYER', M + 10, y + 9, { width: width / 2 });
  doc.text(money(s.net), M + width / 2, y + 9, { width: width / 2 - 10, align: 'right' });
  const sign = y + 50;
  doc.font('R').fontSize(9).fillColor(PDF_COLORS.text).text('Pour le laboratoire', M, sign, { width: width / 2 });
  doc.text('L’agent (date et signature)', M + width / 2, sign, { width: width / 2, align: 'right' });
  doc.y = sign + 20;
}

/** Un bulletin par page. */
export function buildSlipsPdf(p: PayrollPeriodDto, slips: PayrollSlipDto[], ctx: DocumentContext): Promise<Buffer> {
  const month = formatPayrollMonth(p.period);
  const doc = createLabPdf({ title: slips.length === 1 ? `Bulletin de paie ${month} — ${slips[0].fullName}` : `Bulletins de paie ${month}`, author: ctx.lab.name, subject: 'Paie' });
  return pdfToBuffer(doc, () => {
    slips.forEach((s, i) => {
      if (i > 0) doc.addPage();
      drawSlip(doc, p, s, ctx);
    });
    drawFooters(doc, ctx.footer, `Paie ${month}`);
  });
}

/** État global de la paie (A4 paysage), avec colonne de signature. */
export function buildPayrollPdf(p: PayrollPeriodDto, ctx: DocumentContext): Promise<Buffer> {
  const month = formatPayrollMonth(p.period);
  const doc = createLabPdf({ title: `État de paie ${month}`, author: ctx.lab.name, subject: 'Paie' }, 'landscape');
  return pdfToBuffer(doc, () => {
    drawLabHeader(doc, ctx.lab);
    drawDocTitle(doc, `ÉTAT DE PAIE — ${month.toUpperCase()}`, ctx.printedAt, p.status === 'DRAFT' ? DRAFT : { text: `Clôturé le ${frDate(p.closedAt!)} par ${p.closedBy}` });
    doc
      .font('R')
      .fontSize(8.5)
      .fillColor(PDF_COLORS.muted)
      .text(
        `Montants en ${p.currency} · valeur du point ${num(p.pointValue)} · enveloppe de primes ${num(p.bonusEnvelope)} · ${p.workingDays} jours ouvrés · ${p.agentCount} agent(s)`,
        PDF_MARGIN,
        doc.y,
        { width: doc.page.width - 2 * PDF_MARGIN },
      );
    doc.moveDown(0.6);
    const right = (label: string, weight: number) => ({ label, weight, align: 'right' as const });
    drawTable(
      doc,
      [
        { label: 'Matricule', weight: 54 },
        { label: 'Agent', weight: 100 },
        { label: 'Grade', weight: 80 },
        right('Indice', 36),
        right('%', 32),
        right('Base', 74),
        right('Prime', 74),
        right('Autre gain', 54),
        right('Absences', 54),
        right('Sanctions', 54),
        right('Avances, prêts', 58),
        right('Net à payer', 76),
        { label: 'Signature', weight: 56 },
      ],
      [
        ...p.slips.map((s) => ({
          cells: [s.matricule, s.fullName, s.gradeLabel ?? '—', num(s.payIndex, 0), num(s.bonusPercent, 0), num(s.baseSalary), num(s.bonus), num(s.otherGain), num(s.absenceDeduction), num(s.sanction), num(s.advanceRepayment), num(s.net), ''],
        })),
        {
          cells: ['', 'Total', '', '', num(p.totals.percent, 0), num(p.totals.base), num(p.totals.bonus), num(p.totals.otherGain), num(p.totals.absence), num(p.totals.sanction), num(p.totals.advances), num(p.totals.net), ''],
          bold: true,
        },
      ],
    );
    drawFooters(doc, ctx.footer, `État de paie ${month}`);
  });
}

/** Même contenu, au format des rapports (export Excel commun avec la finance). */
export function payrollReportDocument(p: PayrollPeriodDto, lab: ReportDocumentDto['lab'], generatedAt: string): Omit<ReportDocumentDto, 'code'> {
  const month = formatPayrollMonth(p.period);
  const money = (key: string, label: string) => ({ key, label, kind: 'money' as const, width: 16 });
  const row = (s: PayrollSlipDto): ReportRow => ({
    cells: {
      number: s.number,
      matricule: s.matricule,
      fullName: s.fullName,
      jobTitle: s.jobTitle,
      grade: s.gradeLabel,
      payIndex: s.payIndex,
      bonusPercent: s.bonusPercent,
      base: s.baseSalary,
      bonus: s.bonus,
      otherGain: s.otherGain,
      gross: s.gross,
      absenceDays: s.absenceDays,
      absence: s.absenceDeduction,
      sanction: s.sanction,
      advances: s.advanceRepayment,
      deductions: s.totalDeductions,
      net: s.net,
    },
  });
  return {
    title: `État de paie ${month}`,
    subtitle: p.status === 'DRAFT' ? DRAFT.text : `Clôturé le ${frDate(p.closedAt!)} par ${p.closedBy}`,
    from: `${p.period}-01`,
    to: `${p.period}-01`,
    currency: p.currency,
    lab,
    generatedAt,
    kpis: [
      { label: 'Valeur du point', value: p.pointValue, kind: 'money' },
      { label: 'Enveloppe de primes', value: p.bonusEnvelope, kind: 'money' },
      { label: 'Jours ouvrés', value: String(p.workingDays), kind: 'int' },
      { label: 'Net à payer', value: p.net, kind: 'money' },
    ],
    sections: [
      {
        columns: [
          { key: 'matricule', label: 'Matricule', kind: 'text', width: 22 },
          { key: 'fullName', label: 'Agent', kind: 'text', width: 30 },
          { key: 'number', label: 'N° bulletin', kind: 'text', width: 18 },
          { key: 'jobTitle', label: 'Fonction', kind: 'text', width: 22 },
          { key: 'grade', label: 'Grade', kind: 'text', width: 18 },
          money('payIndex', 'Indice'),
          { key: 'bonusPercent', label: 'Pourcentage', kind: 'percent', width: 12 },
          money('base', 'Salaire de base'),
          money('bonus', 'Prime'),
          money('otherGain', 'Autre gain'),
          money('gross', 'Brut'),
          { key: 'absenceDays', label: 'Jours d’absence', kind: 'int', width: 12 },
          money('absence', 'Retenue absences'),
          money('sanction', 'Sanctions'),
          money('advances', 'Avances et prêts'),
          money('deductions', 'Total retenues'),
          money('net', 'Net à payer'),
        ],
        rows: [
          ...p.slips.map(row),
          {
            style: 'total',
            cells: {
              matricule: 'Total',
              bonusPercent: p.totals.percent,
              base: p.totals.base,
              bonus: p.totals.bonus,
              otherGain: p.totals.otherGain,
              gross: p.totals.gross,
              absence: p.totals.absence,
              sanction: p.totals.sanction,
              advances: p.totals.advances,
              deductions: p.totals.deductions,
              net: p.totals.net,
            },
          },
        ],
      },
    ],
    checks: [],
    signatures: [],
  };
}
