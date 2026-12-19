import { formatPayrollMonth, PAYROLL_ADVANCE_KIND_LABELS, type PayrollAmountsDto, type PayrollPeriodDto, type PayrollSlipDto, type ReportDocumentDto, type ReportRow } from '@lims/shared';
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

/** Salaire de base ou autre gain : seulement dans les paies clôturées avec la version 1.37.0. */
const hasLegacyAmounts = (p: PayrollPeriodDto) => p.totals.some((t) => Number(t.base) > 0 || Number(t.otherGain) > 0);

/** « 2 000 000,00 CDF et 500,00 USD » */
const listMoney = (items: { currency: string; amount: string }[]) => items.map((i) => `${num(i.amount)} ${i.currency}`).join(' et ');
const equivalentLabel = (p: PayrollPeriodDto) => `${p.currencies.length > 1 ? 'Total' : 'Net'} en ${p.equivalentCurrency}`;

export interface DocumentContext {
  lab: LabHeaderInfo;
  footer: string | null;
  printedAt: string;
}

function drawSlip(doc: PDFKit.PDFDocument, p: PayrollPeriodDto, s: PayrollSlipDto, ctx: DocumentContext): void {
  const M = PDF_MARGIN;
  const width = doc.page.width - 2 * M;
  drawLabHeader(doc, ctx.lab);
  drawDocTitle(doc, 'BULLETIN DE PAIE', ctx.printedAt, p.status === 'DRAFT' ? DRAFT : { text: `N° ${s.number} — clôturé le ${frDate(p.closedAt!)}` });

  const identity: [string, string][] = [
    ['Mois', formatPayrollMonth(p.period)],
    ['Matricule', s.matricule],
    ['Nom', s.fullName],
    ['Pourcentage', `${num(s.bonusPercent, 0)} %`],
    ['Fonction', s.jobTitle ?? '—'],
    // Paies clôturées avec la version 1.37.0
    ...(s.gradeLabel ? ([['Grade', s.gradeLabel]] as [string, string][]) : []),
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

  // Une colonne de montants par devise de la paie.
  const columns = [
    { label: 'Désignation', weight: 2.2 },
    { label: 'Base de calcul', weight: 4.6 },
    ...p.currencies.map((c) => ({ label: `Montant (${c})`, weight: 1.9, align: 'right' as const })),
  ];
  const amounts = (pick: (a: PayrollAmountsDto) => string) => s.amounts.map((a) => num(pick(a)));
  const some = (pick: (a: PayrollAmountsDto) => string) => s.amounts.some((a) => Number(pick(a)) > 0);
  drawBand(doc, 'Gains');
  drawTable(doc, columns, [
    ...(some((a) => a.base) ? [{ cells: ['Salaire de base', `Indice ${num(s.payIndex ?? '0', 0)} × point ${num(s.pointValue ?? '0')}`, ...amounts((a) => a.base)] }] : []),
    { cells: ['Prime', `${num(s.bonusPercent, 0)} % de l’enveloppe de ${listMoney(p.envelopes)}`, ...amounts((a) => a.bonus)] },
    ...(some((a) => a.otherGain) ? [{ cells: ['Autre gain', s.otherGainLabel ?? '', ...amounts((a) => a.otherGain)] }] : []),
    { cells: ['Total brut', '', ...amounts((a) => a.gross)], bold: true },
  ]);
  drawBand(doc, 'Retenues');
  drawTable(doc, columns, [
    ...(Number(s.absenceDays) > 0 ? [{ cells: ['Absences', `${num(s.absenceDays, 0)} jour(s) sur ${p.workingDays} jours ouvrés`, ...amounts((a) => a.absence)] }] : []),
    ...(some((a) => a.sanction) ? [{ cells: ['Sanction', s.sanctionLabel ?? '', ...amounts((a) => a.sanction)] }] : []),
    ...s.repayments
      .filter((r) => Number(r.amount) > 0)
      .map((r) => ({
        cells: [
          PAYROLL_ADVANCE_KIND_LABELS[r.kind],
          `${r.advanceNumber}, ${r.currency === r.advanceCurrency ? '' : `${num(r.advanceAmount)} ${r.advanceCurrency}, `}solde après retenue : ${num(r.balanceAfter)} ${r.advanceCurrency}`,
          ...p.currencies.map((c) => num(c === r.currency ? r.amount : '0')),
        ],
      })),
    { cells: ['Total des retenues', '', ...amounts((a) => a.deductions)], bold: true },
  ]);

  const boxHeight = 12 + 18 * s.amounts.length;
  ensureSpace(doc, 110 + boxHeight);
  const y = doc.y + 4;
  doc.rect(M, y, width, boxHeight).fill(PDF_COLORS.brand);
  doc.font('B').fontSize(12).fillColor('#ffffff').text('NET À PAYER', M + 10, y + boxHeight / 2 - 6, { width: width / 2 });
  s.amounts.forEach((a, i) => doc.text(`${num(a.net)} ${a.currency}`, M + width / 2, y + 9 + i * 18, { width: width / 2 - 10, align: 'right' }));
  if (s.netEquivalent) {
    doc
      .font('R')
      .fontSize(8.5)
      .fillColor(PDF_COLORS.muted)
      .text(`Soit ${p.currencies.length > 1 ? 'au total ' : ''}${num(s.netEquivalent)} ${p.equivalentCurrency}, au taux de 1 USD = ${num(p.cdfPerUsd!)} CDF`, M, y + boxHeight + 5, { width, align: 'right' });
  }
  const sign = y + boxHeight + 32;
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
        `Enveloppe de primes : ${listMoney(p.envelopes)}${p.cdfPerUsd ? ` · 1 USD = ${num(p.cdfPerUsd)} CDF` : ''}${p.pointValue ? ` · valeur du point ${num(p.pointValue)}` : ''} · ${p.workingDays} jours ouvrés · ${p.agentCount} agent(s)`,
        PDF_MARGIN,
        doc.y,
        { width: doc.page.width - 2 * PDF_MARGIN },
      );
    doc.moveDown(0.6);
    const right = (label: string, weight: number) => ({ label, weight, align: 'right' as const });
    const legacy = hasLegacyAmounts(p);
    // Une ligne par devise ; l'identité de l'agent et le total converti ne sont écrits que sur la première.
    const cells = (a: PayrollAmountsDto) => [
      a.currency,
      ...(legacy ? [num(a.base)] : []),
      num(a.bonus),
      ...(legacy ? [num(a.otherGain)] : []),
      num(a.absence),
      num(a.sanction),
      num(a.advances),
      num(a.net),
    ];
    const converted = (v: string | null, i: number) => (p.equivalentCurrency ? [i > 0 ? '' : v ? num(v) : '—'] : []);
    drawTable(
      doc,
      [
        { label: 'Matricule', weight: 70 },
        { label: 'Agent', weight: 120 },
        { label: 'Fonction', weight: 90 },
        right('%', 36),
        { label: 'Devise', weight: 42 },
        ...(legacy ? [right('Base', 74)] : []),
        right('Prime', 78),
        ...(legacy ? [right('Autre gain', 54)] : []),
        right('Absences', 60),
        right('Sanctions', 60),
        right('Avances, prêts', 64),
        right('Net à payer', 80),
        ...(p.equivalentCurrency ? [right(equivalentLabel(p), 80)] : []),
        { label: 'Signature', weight: 64 },
      ],
      [
        ...p.slips.flatMap((s) =>
          s.amounts.map((a, i) => ({
            cells: [...(i === 0 ? [s.matricule, s.fullName, s.jobTitle ?? '—', num(s.bonusPercent, 0)] : ['', '', '', '']), ...cells(a), ...converted(s.netEquivalent, i), ''],
          })),
        ),
        ...p.totals.map((a, i) => ({
          cells: [...(i === 0 ? ['', 'Total', '', num(p.percent, 0)] : ['', '', '', '']), ...cells(a), ...converted(p.netEquivalent, i), ''],
          bold: true,
        })),
      ],
    );
    drawFooters(doc, ctx.footer, `État de paie ${month}`);
  });
}

/** Même contenu, au format des rapports (export Excel commun avec la finance). */
export function payrollReportDocument(p: PayrollPeriodDto, lab: ReportDocumentDto['lab'], generatedAt: string): Omit<ReportDocumentDto, 'code'> {
  const month = formatPayrollMonth(p.period);
  const legacy = hasLegacyAmounts(p);
  const money = (key: string, label: string) => ({ key, label, kind: 'money' as const, width: 16 });
  // Une ligne par agent et par devise, avec l'identité répétée : filtres et tableaux croisés restent possibles.
  const rows = (s: PayrollSlipDto): ReportRow[] =>
    s.amounts.map((a, i) => ({
      cells: {
        number: s.number,
        matricule: s.matricule,
        fullName: s.fullName,
        jobTitle: s.jobTitle,
        bonusPercent: s.bonusPercent,
        absenceDays: s.absenceDays,
        ...a,
        netEquivalent: i === 0 ? s.netEquivalent : null,
      },
    }));
  return {
    title: `État de paie ${month}`,
    subtitle: p.status === 'DRAFT' ? DRAFT.text : `Clôturé le ${frDate(p.closedAt!)} par ${p.closedBy}`,
    from: `${p.period}-01`,
    to: `${p.period}-01`,
    currency: p.currencies.join(' et '),
    lab,
    generatedAt,
    kpis: [
      ...(p.cdfPerUsd ? [{ label: 'Taux (CDF pour 1 USD)', value: p.cdfPerUsd, kind: 'money' as const }] : []),
      ...(p.pointValue ? [{ label: 'Valeur du point', value: p.pointValue, kind: 'money' as const }] : []),
      ...p.envelopes.map((e) => ({ label: `Enveloppe de primes (${e.currency})`, value: e.amount, kind: 'money' as const })),
      { label: 'Jours ouvrés', value: String(p.workingDays), kind: 'int' },
      ...p.totals.map((t) => ({ label: `Net à payer (${t.currency})`, value: t.net, kind: 'money' as const })),
    ],
    sections: [
      {
        columns: [
          { key: 'matricule', label: 'Matricule', kind: 'text', width: 22 },
          { key: 'fullName', label: 'Agent', kind: 'text', width: 30 },
          { key: 'number', label: 'N° bulletin', kind: 'text', width: 18 },
          { key: 'jobTitle', label: 'Fonction', kind: 'text', width: 22 },
          { key: 'bonusPercent', label: 'Pourcentage', kind: 'percent', width: 12 },
          { key: 'currency', label: 'Devise', kind: 'text', width: 9 },
          ...(legacy ? [money('base', 'Salaire de base')] : []),
          money('bonus', 'Prime'),
          ...(legacy ? [money('otherGain', 'Autre gain'), money('gross', 'Brut')] : []),
          { key: 'absenceDays', label: 'Jours d’absence', kind: 'int', width: 12 },
          money('absence', 'Retenue absences'),
          money('sanction', 'Sanctions'),
          money('advances', 'Avances et prêts'),
          money('deductions', 'Total retenues'),
          money('net', 'Net à payer'),
          ...(p.equivalentCurrency ? [money('netEquivalent', equivalentLabel(p))] : []),
        ],
        rows: [
          ...p.slips.flatMap(rows),
          ...p.totals.map((t, i) => ({
            style: 'total' as const,
            cells: { matricule: `Total ${t.currency}`, bonusPercent: i === 0 ? p.percent : null, ...t, netEquivalent: i === 0 ? p.netEquivalent : null },
          })),
        ],
      },
    ],
    checks: [],
    signatures: [],
  };
}
