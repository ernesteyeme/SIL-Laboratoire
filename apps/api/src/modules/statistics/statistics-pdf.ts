import { NON_CONFORMITY_TYPE_LABELS, RESULT_FLAG_MARKS, type NonConformityType, type SectionRegisterRowDto, type SectionStatsDto } from '@lims/shared';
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

interface Input {
  lab: LabHeaderInfo;
  footer: string | null;
  stats: SectionStatsDto;
  register: SectionRegisterRowDto[];
  registerTotal: number;
  printedAt: string;
  printedBy: string;
  formatDateTime: (iso: string) => string;
}

const nf = (v: number | null, dp = 1) => (v === null ? '—' : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: dp }).format(v));
const pct = (part: number, whole: number) => (whole > 0 ? `${nf((100 * part) / whole)} %` : '—');
const frDate = (iso: string) => iso.split('-').reverse().join('/');

/** Rapport d'activité d'un service (A4, en-tête du laboratoire) : synthèse, activité, résultats, délais, registre. */
export function buildSectionStatsPdf(i: Input): Promise<Buffer> {
  const s = i.stats;
  const doc = createLabPdf({ title: `Rapport ${s.section.name} ${s.period.from} – ${s.period.to}`, author: i.lab.name, subject: 'Rapports et statistiques' });
  return pdfToBuffer(doc, () => {
    const M = PDF_MARGIN;
    const width = doc.page.width - 2 * M;
    drawLabHeader(doc, i.lab);
    drawDocTitle(doc, `RAPPORT D'ACTIVITÉ — ${s.section.name.toUpperCase()}`, i.printedAt, {
      text: `Période du ${frDate(s.period.from)} au ${frDate(s.period.to)}`,
    });

    // ---------------------------------------------------------------- Synthèse (tuiles)
    const tiles: [string, string][] = [
      ['Demandes', nf(s.activity.orders, 0)],
      ['Patients', nf(s.activity.patients, 0)],
      ['Examens demandés', nf(s.activity.examsRequested, 0)],
      ['Examens validés', nf(s.activity.examsValidated, 0)],
      ['En cours (maintenant)', nf(s.activity.examsPendingNow, 0)],
      ['Échantillons reçus', nf(s.activity.samplesReceived, 0)],
      ['Échantillons refusés', nf(s.activity.samplesRejected, 0)],
      ['Valeurs critiques', nf(s.results.criticalAlerts, 0)],
      ['Délai médian', s.delays.overall.medianHours === null ? '—' : `${nf(s.delays.overall.medianHours)} h`],
      ['Dans le délai cible', s.delays.overall.withinTargetPercent === null ? '—' : `${nf(s.delays.overall.withinTargetPercent)} %`],
      ['Délai 90e centile', s.delays.overall.p90Hours === null ? '—' : `${nf(s.delays.overall.p90Hours)} h`],
      ['En retard (maintenant)', nf(s.delays.overdueNow, 0)],
    ];
    const perRow = 4;
    const gap = 6;
    const tw = (width - gap * (perRow - 1)) / perRow;
    const th = 34;
    const baseY = doc.y;
    tiles.forEach(([label, value], k) => {
      const x = M + (k % perRow) * (tw + gap);
      const y = baseY + Math.floor(k / perRow) * (th + gap);
      doc.rect(x, y, tw, th).fill('#f6f7f9');
      doc.font('R').fontSize(7).fillColor(PDF_COLORS.muted).text(label, x + 6, y + 5, { width: tw - 12 });
      doc.font('B').fontSize(12).fillColor(PDF_COLORS.text).text(value, x + 6, y + 15, { width: tw - 12 });
    });
    doc.y = baseY + Math.ceil(tiles.length / perRow) * (th + gap) + 8;
    doc.x = M;

    // ---------------------------------------------------------------- Activité
    drawBand(doc, 'Activité par examen');
    drawTable(
      doc,
      [
        { label: 'Code', weight: 1 },
        { label: 'Examen', weight: 4 },
        { label: 'Demandés', weight: 1.2, align: 'right' },
        { label: 'Validés', weight: 1.2, align: 'right' },
        { label: 'En cours', weight: 1.2, align: 'right' },
      ],
      s.activity.byExam.length > 0
        ? [
            ...s.activity.byExam.map((r) => ({ cells: [r.examCode, r.examName, nf(r.requested, 0), nf(r.validated, 0), nf(r.pendingNow, 0)] })),
            {
              cells: [
                '',
                'Total',
                nf(s.activity.byExam.reduce((a, r) => a + r.requested, 0), 0),
                nf(s.activity.byExam.reduce((a, r) => a + r.validated, 0), 0),
                nf(s.activity.byExam.reduce((a, r) => a + r.pendingNow, 0), 0),
              ],
              bold: true,
            },
          ]
        : [{ cells: ['', 'Aucune activité sur la période', '', '', ''] }],
    );

    if (s.activity.byPeriod.length > 0) {
      drawBand(doc, s.activity.granularity === 'day' ? 'Activité par jour' : 'Activité par mois');
      const max = Math.max(1, ...s.activity.byPeriod.map((r) => Math.max(r.requested, r.validated)));
      const barW = width - 210;
      for (const r of s.activity.byPeriod) {
        ensureSpace(doc, 14);
        const y = doc.y;
        doc.font('R').fontSize(7.5).fillColor(PDF_COLORS.text).text(s.activity.granularity === 'day' ? frDate(r.bucket) : r.bucket, M, y, { width: 60 });
        doc.rect(M + 64, y + 1, (barW * r.requested) / max, 4).fill('#9ca3af');
        doc.rect(M + 64, y + 6, (barW * r.validated) / max, 4).fill(PDF_COLORS.brand);
        doc.font('R').fontSize(7.5).fillColor(PDF_COLORS.muted).text(`${r.requested} demandés · ${r.validated} validés`, M + 70 + barW, y, { width: 140 });
        doc.y = y + 13;
      }
      doc.font('R').fontSize(7).fillColor(PDF_COLORS.muted).text('Barre grise : examens demandés · barre verte : examens validés.', M, doc.y + 2, { width });
      doc.moveDown(0.8);
    }

    // ---------------------------------------------------------------- Résultats
    drawBand(doc, 'Répartition des résultats validés');
    drawTable(
      doc,
      [
        { label: 'Examen', weight: 0.9 },
        { label: 'Paramètre', weight: 2.1 },
        { label: 'N', weight: 0.6, align: 'right' },
        { label: 'Normaux', weight: 1.15, align: 'right' },
        { label: 'Bas ↓', weight: 0.8, align: 'right' },
        { label: 'Élevés ↑', weight: 1, align: 'right' },
        { label: 'Critiques', weight: 1.15, align: 'right' },
        { label: 'Anormaux', weight: 1.15, align: 'right' },
        { label: 'Médiane [min – max] ou valeurs fréquentes', weight: 2.9 },
      ],
      s.results.byParameter.length > 0
        ? s.results.byParameter.map((r) => {
            const critical = r.criticalLow + r.criticalHigh;
            const detail =
              r.resultType === 'NUMERIC'
                ? `${nf(r.median, 2)} [${nf(r.min, 2)} – ${nf(r.max, 2)}]${r.unit ? ` ${r.unit}` : ''}`
                : r.topValues.map((t) => `${t.value} : ${t.count} (${pct(t.count, r.total)})`).join(' · ');
            return {
              cells: [r.examCode, r.parameterName, nf(r.total, 0), nf(r.normal, 0), nf(r.low, 0), nf(r.high, 0), nf(critical, 0), nf(r.abnormal, 0), detail],
              alert: critical > 0,
            };
          })
        : [{ cells: ['', 'Aucun résultat validé sur la période', '', '', '', '', '', '', ''] }],
    );

    // ---------------------------------------------------------------- Délais
    drawBand(doc, 'Délais réception → validation');
    drawTable(
      doc,
      [
        { label: 'Code', weight: 1 },
        { label: 'Examen', weight: 3.6 },
        { label: 'Cible (h)', weight: 1, align: 'right' },
        { label: 'Validés', weight: 1, align: 'right' },
        { label: 'Médiane (h)', weight: 1.2, align: 'right' },
        { label: '90e centile (h)', weight: 1.3, align: 'right' },
        { label: 'Dans le délai', weight: 1.3, align: 'right' },
      ],
      s.delays.byExam.length > 0
        ? s.delays.byExam.map((r) => ({
            cells: [r.examCode, r.examName, nf(r.targetHours, 0), nf(r.count, 0), nf(r.medianHours), nf(r.p90Hours), r.withinTargetPercent === null ? '—' : `${nf(r.withinTargetPercent)} %`],
            alert: r.withinTargetPercent !== null && r.withinTargetPercent < 80,
          }))
        : [{ cells: ['', 'Aucun examen validé sur la période', '', '', '', '', ''] }],
    );
    if (s.delays.rejectionsByType.length > 0) {
      ensureSpace(doc, 40);
      doc.font('B').fontSize(8.5).fillColor(PDF_COLORS.text).text('Non-conformités des échantillons du service', M, doc.y, { width });
      doc.moveDown(0.3);
      drawTable(
        doc,
        [
          { label: 'Motif', weight: 5 },
          { label: 'Nombre', weight: 1, align: 'right' },
        ],
        s.delays.rejectionsByType.map((r) => ({ cells: [NON_CONFORMITY_TYPE_LABELS[r.type as NonConformityType] ?? r.type, nf(r.count, 0)] })),
      );
    }

    // ---------------------------------------------------------------- Registre
    doc.addPage();
    drawBand(doc, `Registre des résultats validés (${nf(i.registerTotal, 0)})`);
    if (i.register.length < i.registerTotal) {
      doc
        .font('R')
        .fontSize(7.5)
        .fillColor(PDF_COLORS.alert)
        .text(`Seules les ${nf(i.register.length, 0)} premières lignes sont imprimées : le registre complet est dans l'export Excel.`, M, doc.y, { width });
      doc.moveDown(0.5);
    }
    drawTable(
      doc,
      [
        { label: 'Validé le', weight: 1.5 },
        { label: 'Demande', weight: 2.1 },
        { label: 'Patient', weight: 2.4 },
        { label: 'Sexe / âge', weight: 1.1 },
        { label: 'Examen · paramètre', weight: 2.1 },
        { label: 'Résultat', weight: 1.4, align: 'right' },
        { label: 'Référence', weight: 1.4 },
      ],
      i.register.length > 0
        ? i.register.map((r) => ({
            cells: [
              i.formatDateTime(r.validatedAt),
              r.orderNumber,
              `${r.patientName}\n${r.patientCode}`,
              `${r.sex === 'MALE' ? 'M' : r.sex === 'FEMALE' ? 'F' : '?'}${r.age ? ` · ${r.age}` : ''}`,
              `${r.examCode} · ${r.parameterName}`,
              `${r.value}${r.unit ? ` ${r.unit}` : ''}${r.flag && RESULT_FLAG_MARKS[r.flag] ? ` ${RESULT_FLAG_MARKS[r.flag]}` : ''}`,
              r.reference ?? '—',
            ],
            alert: r.flag === 'CRITICAL_LOW' || r.flag === 'CRITICAL_HIGH',
          }))
        : [{ cells: ['', '', 'Aucun résultat validé sur la période', '', '', '', ''] }],
    );

    ensureSpace(doc, 40);
    doc.font('R').fontSize(7.5).fillColor(PDF_COLORS.muted).text(`Édité le ${i.printedAt} par ${i.printedBy}. Demandes annulées exclues ; heures locales du laboratoire.`, M, doc.y, { width });
    drawFooters(doc, i.footer, `${s.section.name} ${frDate(s.period.from)} – ${frDate(s.period.to)}`);
  });
}
