import {
  createLabPdf,
  drawDocTitle,
  drawFooters,
  drawLabHeader,
  PDF_COLORS,
  PDF_MARGIN,
  pdfToBuffer,
  type LabHeaderInfo,
} from '../../core/pdf/lab-pdf';

export interface TransmissionRow {
  requestedOn: string;
  prescriber: string;
  examCode: string;
  examName: string;
  sampleType: string;
  appointmentOn: string;
  /** T : traité (validé) ; NT : non traité */
  state: 'T' | 'NT';
  observation: string;
}

/** Échantillon (un n° par demande) et ses examens dans le service. */
export interface TransmissionGroup {
  sampleNumber: string;
  patient: string;
  facility: string;
  rows: TransmissionRow[];
}

export interface TransmissionSection {
  name: string;
  groups: TransmissionGroup[];
}

interface Input {
  lab: LabHeaderInfo;
  from: string;
  to: string;
  sections: TransmissionSection[];
  printedAt: string;
  printedBy: string;
}

const COLUMNS: { label: string; weight: number }[] = [
  { label: 'N°', weight: 0.55 },
  { label: 'Date demande', weight: 1.4 },
  { label: 'Prescripteur', weight: 2.1 },
  { label: 'Code analyse', weight: 1.3 },
  { label: 'Analyse', weight: 2.75 },
  { label: 'Échantillon', weight: 1.5 },
  { label: 'Date RDV', weight: 1.1 },
  { label: 'État', weight: 0.6 },
  { label: 'Observation', weight: 1.7 },
];

const PAD = 3;
const GROUP_H = 17;
const HEADER_H = 14;

/** Liste de transmission des échantillons (A4 paysage) : une page par service, examens groupés par n° d'échantillon. */
export function buildTransmissionListPdf(i: Input): Promise<Buffer> {
  const doc = createLabPdf({ title: `Liste de transmission des échantillons ${i.from} – ${i.to}`, author: i.lab.name, subject: 'Transmission des échantillons' }, 'landscape');
  return pdfToBuffer(doc, () => {
    const M = PDF_MARGIN;
    const width = doc.page.width - 2 * M;
    const limit = doc.page.height - 58;
    const total = COLUMNS.reduce((a, c) => a + c.weight, 0);
    const widths = COLUMNS.map((c) => (c.weight / total) * width);
    const xs = widths.map((_, k) => M + widths.slice(0, k).reduce((a, w) => a + w, 0));
    const line = (y: number, color: string, w: number) => doc.moveTo(M, y).lineTo(M + width, y).strokeColor(color).lineWidth(w).stroke();
    const oneLine = (text: string, x: number, y: number, w: number, align: 'left' | 'right' = 'left') =>
      doc.text(text, x, y, { width: w, height: 11, ellipsis: true, align });

    const groupHeader = (g: TransmissionGroup, continued: boolean) => {
      const y = doc.y;
      doc.rect(M, y, width, GROUP_H).fill(PDF_COLORS.band);
      doc.fillColor(PDF_COLORS.text).fontSize(8.5).font('B');
      oneLine(`N° Échantillon : ${g.sampleNumber}${continued ? ' (suite)' : ''}`, M + PAD, y + 4, width * 0.25);
      oneLine(g.patient, M + width * 0.26, y + 4, width * 0.43);
      oneLine(`Structure : ${g.facility}`, M + width * 0.7, y + 4, width * 0.3 - PAD);
      const hy = y + GROUP_H + 3;
      doc.font('B').fontSize(7.5).fillColor(PDF_COLORS.muted);
      COLUMNS.forEach((c, k) => oneLine(c.label, xs[k] + PAD, hy, widths[k] - 2 * PAD));
      doc.y = hy + HEADER_H - 3;
      line(doc.y, PDF_COLORS.line, 0.6);
      doc.y += 3;
    };

    const period = i.from === i.to ? `Demandes du ${i.from}` : `Demandes du ${i.from} au ${i.to}`;
    /** Page suivante du même service : rappel du laboratoire, de la liste et de la période. */
    const nextPage = (section: TransmissionSection) => {
      doc.addPage();
      const y = doc.y;
      doc.font('B').fontSize(8.5).fillColor(PDF_COLORS.brand);
      oneLine(i.lab.shortName ? `${i.lab.shortName} — ${i.lab.name}` : i.lab.name, M, y, width * 0.48);
      doc.fillColor(PDF_COLORS.text);
      oneLine(`Transmission des échantillons : ${section.name} · ${period}`, M + width * 0.48, y, width * 0.52, 'right');
      line(y + 14, PDF_COLORS.text, 0.8);
      doc.y = y + 21;
    };

    i.sections.forEach((section, index) => {
      if (index > 0) doc.addPage();
      drawLabHeader(doc, i.lab, true);
      drawDocTitle(doc, `LISTE DE TRANSMISSION DES ÉCHANTILLONS : ${section.name.toUpperCase()}`, i.printedAt, {
        text: period,
      });

      let n = 0;
      let treated = 0;
      for (const g of section.groups) {
        g.rows.forEach((r, k) => {
          n += 1;
          if (r.state === 'T') treated += 1;
          const cells = [String(n), r.requestedOn, r.prescriber, r.examCode, r.examName, r.sampleType, r.appointmentOn, r.state, r.observation];
          const measure = () => {
            doc.font('R').fontSize(8);
            return Math.max(...cells.map((c, j) => doc.heightOfString(c || ' ', { width: widths[j] - 2 * PAD })));
          };
          const h = measure();
          // Le bandeau d'un échantillon n'est jamais laissé seul en bas de page.
          const needed = h + 4 + (k === 0 ? GROUP_H + HEADER_H + 3 : 0);
          const broken = doc.y + needed > limit;
          if (broken) nextPage(section);
          if (k === 0 || broken) groupHeader(g, k > 0);
          const y = doc.y;
          cells.forEach((c, j) => {
            doc.font(j === 7 ? 'B' : 'R').fontSize(8).fillColor(PDF_COLORS.text);
            doc.text(c, xs[j] + PAD, y, { width: widths[j] - 2 * PAD });
          });
          doc.y = y + h + 2;
          line(doc.y, '#e5e7eb', 0.4);
          doc.y += 2;
        });
        doc.y += 6;
      }

      if (doc.y + 30 > limit) nextPage(section);
      const y = doc.y + 2;
      doc.font('R').fontSize(7.5).fillColor(PDF_COLORS.muted).text('T : Traité · NT : Non Traité', M, y + 2, { width: width * 0.5 });
      doc
        .font('B')
        .fontSize(10)
        .fillColor(PDF_COLORS.text)
        .text(`Total analyses : ${n}   (NT : ${n - treated} · T : ${treated})`, M + width * 0.5, y, { width: width * 0.5, align: 'right' });
    });

    drawFooters(doc, `Édité le ${i.printedAt} par ${i.printedBy}. Demandes annulées exclues.`, 'Liste de transmission');
  });
}
