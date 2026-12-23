import { ORDER_STATUS_LABELS, type OrderStatus, type ReceptionBreakdownRow, type ReceptionRegisterRowDto, type ReceptionStatsDto } from '@lims/shared';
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
  stats: ReceptionStatsDto;
  register: ReceptionRegisterRowDto[];
  registerTotal: number;
  printedAt: string;
  printedBy: string;
  formatDateTime: (iso: string) => string;
}

const nf = (v: number | null, dp = 1) => (v === null ? '—' : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: dp }).format(v));
/** Durée en heures, en minutes si moins d'une heure. */
export const hours = (v: number | null) => (v === null ? '—' : v < 1 ? `${Math.round(v * 60)} min` : `${nf(v)} h`);
const frDate = (iso: string) => iso.split('-').reverse().join('/');
/** Au plus 15 lignes par répartition dans le PDF (le détail complet est dans l'export Excel). */
const TOP = 15;

/** Rapport d'activité de la réception (A4, en-tête du laboratoire). */
export function buildReceptionStatsPdf(i: Input): Promise<Buffer> {
  const s = i.stats;
  const doc = createLabPdf({ title: `Rapport réception ${s.period.from} – ${s.period.to}`, author: i.lab.name, subject: 'Rapports et statistiques' });
  return pdfToBuffer(doc, () => {
    const M = PDF_MARGIN;
    const width = doc.page.width - 2 * M;
    drawLabHeader(doc, i.lab);
    drawDocTitle(doc, "RAPPORT D'ACTIVITÉ — RÉCEPTION", i.printedAt, { text: `Période du ${frDate(s.period.from)} au ${frDate(s.period.to)}` });

    const t = s.totals;
    const tiles: [string, string][] = [
      ['Demandes', nf(t.orders, 0)],
      ['dont urgentes', nf(t.ordersUrgent, 0)],
      ['Annulées', nf(t.ordersCancelled, 0)],
      ['Patients', nf(t.patients, 0)],
      ['Nouveaux patients', nf(t.newPatients, 0)],
      ['Examens demandés', nf(t.examsRequested, 0)],
      ['Échantillons prévus', nf(t.samplesExpected, 0)],
      ['Échantillons prélevés', nf(t.samplesCollected, 0)],
      ['Réceptionnés (services)', nf(t.samplesReceived, 0)],
      ['Rejetés', nf(t.samplesRejected, 0)],
      ['À prélever (maintenant)', nf(t.samplesPendingCollectionNow, 0)],
      ['Prélèvement → réception (médiane)', hours(t.collectToReceiveMedianHours)],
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

    const breakdown = (title: string, first: string, list: ReceptionBreakdownRow[]) => {
      ensureSpace(doc, 80);
      drawBand(doc, title);
      drawTable(
        doc,
        [
          { label: first, weight: 5 },
          { label: 'Demandes', weight: 1.2, align: 'right' },
          { label: 'Examens', weight: 1.2, align: 'right' },
          { label: 'Patients', weight: 1.2, align: 'right' },
        ],
        list.length > 0
          ? list.slice(0, TOP).map((r) => ({ cells: [r.label, nf(r.orders, 0), nf(r.exams, 0), nf(r.patients, 0)] }))
          : [{ cells: ['Aucune demande sur la période', '', '', ''] }],
      );
      if (list.length > TOP) doc.font('R').fontSize(7).fillColor(PDF_COLORS.muted).text(`… ${list.length - TOP} autres lignes dans l'export Excel.`, M, doc.y, { width });
      doc.moveDown(0.6);
    };

    breakdown('Demandes et examens par service', 'Service', s.bySection);

    ensureSpace(doc, 80);
    drawBand(doc, 'Examens demandés');
    drawTable(
      doc,
      [
        { label: 'Code', weight: 1.2 },
        { label: 'Examen', weight: 4 },
        { label: 'Service', weight: 2.2 },
        { label: 'Demandés', weight: 1.2, align: 'right' },
      ],
      s.byExam.length > 0 ? s.byExam.map((r) => ({ cells: [r.examCode, r.examName, r.section, nf(r.requested, 0)] })) : [{ cells: ['', 'Aucun examen demandé sur la période', '', ''] }],
    );
    doc.moveDown(0.6);

    ensureSpace(doc, 80);
    drawBand(doc, 'Échantillons par type');
    drawTable(
      doc,
      [
        { label: 'Type d’échantillon', weight: 4 },
        { label: 'Prévus', weight: 1.1, align: 'right' },
        { label: 'Prélevés', weight: 1.1, align: 'right' },
        { label: 'Réceptionnés', weight: 1.3, align: 'right' },
        { label: 'Rejetés', weight: 1.1, align: 'right' },
      ],
      s.bySampleType.length > 0
        ? s.bySampleType.map((r) => ({ cells: [r.sampleType, nf(r.expected, 0), nf(r.collected, 0), nf(r.received, 0), nf(r.rejected, 0)], alert: r.rejected > 0 }))
        : [{ cells: ['Aucun échantillon sur la période', '', '', '', ''] }],
    );
    doc.moveDown(0.6);

    breakdown('Demandes par ESS', 'ESS', s.byFacility);
    breakdown('Demandes par prescripteur', 'Prescripteur', s.byPrescriber);
    breakdown('Demandes par catégorie de patient', 'Catégorie de patient', s.byPatientCategory);
    breakdown('Demandes par lieu de prélèvement', 'Lieu de prélèvement', s.bySamplingPlace);
    breakdown('Demandes par sexe', 'Sexe', s.bySex);

    // ---------------------------------------------------------------- Registre
    doc.addPage();
    drawBand(doc, `Registre des demandes (${nf(i.registerTotal, 0)})`);
    if (i.register.length < i.registerTotal) {
      doc
        .font('R')
        .fontSize(7.5)
        .fillColor(PDF_COLORS.alert)
        .text(`Seules les ${nf(i.register.length, 0)} premières demandes sont imprimées : le registre complet est dans l'export Excel.`, M, doc.y, { width });
      doc.moveDown(0.5);
    }
    drawTable(
      doc,
      [
        { label: 'Date', weight: 1.5 },
        { label: 'N° échantillon', weight: 1.7 },
        { label: 'Patient', weight: 2.4 },
        { label: 'Sexe / âge', weight: 1.1 },
        { label: 'ESS', weight: 1.6 },
        { label: 'Examens', weight: 2.55 },
        { label: 'Éch.', weight: 0.75, align: 'right' },
        { label: 'Statut', weight: 1.5 },
      ],
      i.register.length > 0
        ? i.register.map((r) => ({
            cells: [
              i.formatDateTime(r.createdAt),
              `${r.sampleNumbers.join(', ')}${r.priority === 'URGENT' ? '\nURGENT' : ''}`,
              `${r.patientName}\n${r.patientCode}`,
              `${r.sex === 'MALE' ? 'M' : r.sex === 'FEMALE' ? 'F' : '?'}${r.age ? ` · ${r.age}` : ''}`,
              r.facilityName ?? '—',
              r.examNames.join(', '),
              `${r.samplesCollected}/${r.samples}`,
              ORDER_STATUS_LABELS[r.status as OrderStatus] ?? r.status,
            ],
            alert: r.priority === 'URGENT',
          }))
        : [{ cells: ['', '', 'Aucune demande sur la période', '', '', '', '', ''] }],
    );

    ensureSpace(doc, 40);
    doc
      .font('R')
      .fontSize(7.5)
      .fillColor(PDF_COLORS.muted)
      .text(`Édité le ${i.printedAt} par ${i.printedBy}. Demandes annulées exclues (sauf le compteur « Annulées ») ; heures locales du laboratoire. Éch. = prélevés / prévus.`, M, doc.y, { width });
    drawFooters(doc, i.footer, `Réception ${frDate(s.period.from)} – ${frDate(s.period.to)}`);
  });
}
