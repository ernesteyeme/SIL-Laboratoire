import { existsSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import {
  formatNumericRange,
  REPORT_KIND_LABELS,
  RESULT_FLAG_MARKS,
  SEX_LABELS,
  type ReportKind,
  type ResultFlag,
  type Sex,
} from '@lims/shared';

/** Contenu figé d'un compte rendu (tout est déjà formaté : le PDF n'interroge pas la base). */
export interface ReportContent {
  lab: {
    name: string;
    /** Sigle (ex. LNRS), imprimé sous le nom */
    shortName: string | null;
    /** Logo PNG ou JPEG (Paramètres → Logo du laboratoire) */
    logo: Buffer | null;
    address: string | null;
    city: string | null;
    country: string | null;
    phone: string | null;
    email: string | null;
    accreditation: string | null;
    directorName: string | null;
    footer: string | null;
  };
  number: string;
  version: number;
  kind: ReportKind;
  /**
   * Impression des résultats à la demande (bouton « Imprimer les résultats ») : document non archivé,
   * limité aux examens validés que l'utilisateur est habilité à voir.
   */
  printout?: boolean;
  supersedes: { number: string; issuedAt: string } | null;
  amendmentReasons: string[];
  pendingExams: string[];
  patient: { fullName: string; code: string; sex: Sex; age: string | null; birthDate: string | null; externalId: string | null };
  order: { number: string; requestedAt: string | null; prescriber: string | null; collectedAt: string | null; receivedAt: string | null; clinicalInfo: string | null };
  issuedAt: string;
  sections: {
    name: string;
    exams: {
      name: string;
      code: string;
      sampleType: string;
      results: {
        name: string;
        value: string;
        unit: string | null;
        flag: ResultFlag | null;
        reference: string;
        previous: string | null;
        comment: string | null;
      }[];
      reservation: string | null;
      biologistComment: string | null;
      validation: string;
    }[];
  }[];
  validators: string[];
}

/** Polices embarquées (DejaVu Sans) : couvrent les accents, µ, ≤, ≥, ↑, ↓. */
function fontsDir(): string {
  const candidates = [join(__dirname, '..', '..', '..', 'assets', 'fonts'), join(process.cwd(), 'assets', 'fonts')];
  const found = candidates.find((d) => existsSync(join(d, 'DejaVuSans.ttf')));
  if (!found) throw new Error('Polices du compte rendu introuvables (assets/fonts/DejaVuSans.ttf).');
  return found;
}

const COLORS = { text: '#111827', muted: '#4b5563', line: '#d1d5db', band: '#e6f2f1', brand: '#115e59', alert: '#b91c1c' };
const M = 40; // marge

export function buildReportPdf(c: ReportContent): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const dir = fontsDir();
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: M, bottom: 60, left: M, right: M },
      bufferPages: true,
      info: { Title: `Résultats d'analyses ${c.order.number}`, Author: c.lab.name, Subject: `Demande ${c.order.number}`, Creator: 'SIL Laboratoire' },
    });
    doc.registerFont('R', join(dir, 'DejaVuSans.ttf'));
    doc.registerFont('B', join(dir, 'DejaVuSans-Bold.ttf'));
    const chunks: Buffer[] = [];
    doc.on('data', (d: Buffer) => chunks.push(d));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const width = doc.page.width - 2 * M;
    const bottomLimit = () => doc.page.height - 80;

    // ---------------------------------------------------------------- En-tête (centré, logo à gauche)
    const LOGO = 72;
    let logoBottom = M;
    let logoDrawn = false;
    if (c.lab.logo) {
      try {
        doc.image(c.lab.logo, M, M, { fit: [LOGO, LOGO], align: 'center', valign: 'center' });
        logoBottom = M + LOGO;
        logoDrawn = true;
      } catch {
        // Image illisible : l'en-tête est imprimé sans logo plutôt que de bloquer le document.
      }
    }
    // Zone de texte symétrique pour rester centrée sur la page même avec le logo.
    const inset = logoDrawn ? LOGO + 10 : 0;
    const textX = M + inset;
    const textW = width - 2 * inset;
    // Le nom tient sur une ligne : la taille est réduite si besoin (15 pt → 11 pt), au-delà il passe à la ligne.
    const labName = c.lab.name.toUpperCase();
    let nameSize = 15;
    doc.font('B');
    while (nameSize > 11 && doc.fontSize(nameSize).widthOfString(labName) > textW) nameSize -= 0.5;
    doc.fontSize(nameSize).fillColor(COLORS.brand).text(labName, textX, M, { width: textW, align: 'center' });
    if (c.lab.shortName) doc.font('B').fontSize(12).fillColor(COLORS.brand).text(c.lab.shortName, { width: textW, align: 'center' });
    doc.font('R').fontSize(8.5).fillColor(COLORS.muted);
    const labLines = [
      [c.lab.city, c.lab.country].filter(Boolean).join(', '),
      [c.lab.phone ? `Tél : ${c.lab.phone}` : null, c.lab.email ? `E-mail : ${c.lab.email}` : null].filter(Boolean).join(' · '),
      c.lab.address ? `Adresse : ${c.lab.address}` : null,
      c.lab.accreditation,
    ].filter((l): l is string => !!l);
    for (const line of labLines) doc.text(line, textX, doc.y, { width: textW, align: 'center' });
    doc.y = Math.max(doc.y, logoBottom) + 12;

    // ---------------------------------------------------------------- Titre et date d'édition
    const titleY = doc.y;
    doc.font('B').fontSize(13).fillColor(COLORS.text).text("RÉSULTATS D'ANALYSES", M, titleY, { width, align: 'center' });
    const titleBottom = doc.y;
    doc.font('R').fontSize(9).fillColor(COLORS.muted).text(c.issuedAt, M, titleY + 3, { width, align: 'right' });
    doc.y = titleBottom;
    if (!c.printout && c.kind !== 'FINAL') {
      doc.font('B').fontSize(8.5).fillColor(COLORS.alert).text(REPORT_KIND_LABELS[c.kind], M, doc.y, { width, align: 'center' });
    }
    doc.y += 3;
    doc.moveTo(M, doc.y).lineTo(M + width, doc.y).strokeColor(COLORS.text).lineWidth(1).stroke();
    doc.moveDown(0.7);

    // ---------------------------------------------------------------- Patient / demande
    const boxTop = doc.y;
    const col = width * 0.58;
    const right = M + col;
    const rightW = width - col;
    const kv = (label: string, value: string | null, x: number, w: number) => {
      doc.font('R').fontSize(8.5).fillColor(COLORS.muted).text(`${label} `, x, doc.y, { continued: true, width: w });
      doc.font('B').fillColor(COLORS.text).text(value ?? '—', { width: w });
    };
    doc.y = boxTop;
    doc.font('R').fontSize(9.5).fillColor(COLORS.text).text('Nom du patient : ', M, doc.y, { continued: true, width: col - 10 });
    doc.font('B').text(c.patient.fullName, { width: col - 10 });
    kv('Code patient :', c.patient.code, M, col - 10);
    kv('Sexe :', SEX_LABELS[c.patient.sex], M, col - 10);
    if (c.patient.birthDate) kv('Date de naissance :', c.patient.birthDate, M, col - 10);
    kv('Âge :', c.patient.age, M, col - 10);
    if (c.patient.externalId) kv('Réf. externe :', c.patient.externalId, M, col - 10);
    const leftBottom = doc.y;
    doc.y = boxTop;
    kv('Date de demande :', c.order.requestedAt, right, rightW);
    kv('N° de demande :', c.order.number, right, rightW);
    kv('Prescripteur :', c.order.prescriber, right, rightW);
    kv('Prélevé le :', c.order.collectedAt, right, rightW);
    kv('Reçu le :', c.order.receivedAt, right, rightW);
    if (c.order.clinicalInfo) kv('Renseignements :', c.order.clinicalInfo, right, rightW);
    doc.y = Math.max(leftBottom, doc.y) + 6;
    doc.rect(M - 6, boxTop - 6, width + 12, doc.y - boxTop + 4).strokeColor(COLORS.line).lineWidth(0.5).stroke();
    doc.moveDown(1);

    // ---------------------------------------------------------------- Bandeaux
    const banner = (text: string) => {
      const top = doc.y;
      doc.font('B').fontSize(8.5).fillColor(COLORS.alert).text(text, M + 6, top + 4, { width: width - 12 });
      const h = doc.y - top + 4;
      doc.rect(M, top, width, h).strokeColor(COLORS.alert).lineWidth(0.8).stroke();
      doc.y = top + h + 8;
    };
    if (c.kind === 'AMENDED' && c.supersedes) {
      banner(
        `Ce compte rendu annule et remplace le compte rendu ${c.supersedes.number} du ${c.supersedes.issuedAt}.` +
          (c.amendmentReasons.length > 0 ? ` Motif : ${c.amendmentReasons.join(' ; ')}` : ''),
      );
    }
    if (c.printout && c.pendingExams.length > 0) {
      banner(`Résultats partiels — examens non encore validés : ${c.pendingExams.join(', ')}.`);
    }
    if (!c.printout && c.kind === 'PARTIAL' && c.pendingExams.length > 0) {
      banner(`Compte rendu partiel — examens en cours : ${c.pendingExams.join(', ')}. Un compte rendu définitif suivra.`);
    }

    // ---------------------------------------------------------------- Résultats
    const cols = { name: M, value: M + 170, unit: M + 255, ref: M + 315, prev: M + 410 };
    const tableHeader = () => {
      doc.font('B').fontSize(7.5).fillColor(COLORS.muted);
      const y = doc.y;
      doc.text('Paramètre', cols.name, y, { width: 165 });
      doc.text('Résultat', cols.value, y, { width: 80 });
      doc.text('Unité', cols.unit, y, { width: 58 });
      doc.text('Valeurs de référence', cols.ref, y, { width: 92 });
      doc.text('Antériorité', cols.prev, y, { width: width - (cols.prev - M) });
      doc.y = y + 11;
      doc.moveTo(M, doc.y).lineTo(M + width, doc.y).strokeColor(COLORS.line).lineWidth(0.5).stroke();
      doc.y += 3;
    };
    const ensureSpace = (needed: number) => {
      if (doc.y + needed > bottomLimit()) {
        doc.addPage();
        doc.font('R').fontSize(8).fillColor(COLORS.muted).text(`${c.patient.fullName} · ${c.patient.code} · demande ${c.order.number} · ${c.number}`, M, M);
        doc.moveDown(0.8);
      }
    };

    for (const section of c.sections) {
      ensureSpace(60);
      const top = doc.y;
      doc.rect(M, top, width, 16).fill(COLORS.band);
      doc.font('B').fontSize(9.5).fillColor(COLORS.brand).text(section.name.toUpperCase(), M + 6, top + 4, { width: width - 12 });
      doc.y = top + 22;

      for (const exam of section.exams) {
        ensureSpace(50);
        doc.font('B').fontSize(10).fillColor(COLORS.text).text(exam.name, M, doc.y, { continued: true });
        doc.font('R').fontSize(8).fillColor(COLORS.muted).text(`   ${exam.code} · ${exam.sampleType}`);
        doc.moveDown(0.2);
        tableHeader();

        for (const r of exam.results) {
          ensureSpace(r.comment ? 28 : 16);
          const y = doc.y;
          const abnormal = r.flag !== null && r.flag !== 'NORMAL';
          const critical = r.flag === 'CRITICAL_LOW' || r.flag === 'CRITICAL_HIGH';
          doc.font('R').fontSize(8.5).fillColor(COLORS.text).text(r.name, cols.name, y, { width: 165 });
          const nameBottom = doc.y;
          doc
            .font(abnormal ? 'B' : 'R')
            .fillColor(critical ? COLORS.alert : COLORS.text)
            .text(`${r.value}${r.flag ? ` ${RESULT_FLAG_MARKS[r.flag]}` : ''}`.trim(), cols.value, y, { width: 80 });
          doc.font('R').fillColor(COLORS.muted).text(r.unit ?? '', cols.unit, y, { width: 58 });
          doc.text(r.reference, cols.ref, y, { width: 92 });
          const refBottom = doc.y;
          doc.text(r.previous ?? '', cols.prev, y, { width: width - (cols.prev - M) });
          doc.y = Math.max(nameBottom, refBottom, doc.y) + 2;
          if (r.comment) {
            doc.font('R').fontSize(7.5).fillColor(COLORS.muted).text(`↳ ${r.comment}`, cols.name + 8, doc.y, { width: width - 8 });
            doc.y += 2;
          }
        }
        if (exam.reservation) {
          ensureSpace(20);
          doc.font('B').fontSize(7.5).fillColor(COLORS.alert).text(`Réserve : ${exam.reservation}`, M, doc.y + 2, { width });
        }
        if (exam.biologistComment) {
          ensureSpace(20);
          doc.font('R').fontSize(8).fillColor(COLORS.text).text(`Commentaire : ${exam.biologistComment}`, M, doc.y + 2, { width });
        }
        doc.font('R').fontSize(7).fillColor(COLORS.muted).text(exam.validation, M, doc.y + 2, { width });
        doc.moveDown(0.8);
      }
    }

    // ---------------------------------------------------------------- Légende et signature
    ensureSpace(80);
    doc.moveTo(M, doc.y).lineTo(M + width, doc.y).strokeColor(COLORS.line).lineWidth(0.5).stroke();
    doc.moveDown(0.4);
    doc.font('R').fontSize(7.5).fillColor(COLORS.muted).text('↑ / ↓ : valeur hors intervalle de référence · ↑↑ / ↓↓ : valeur critique (communiquée au prescripteur) · * : résultat qualitatif anormal.', M, doc.y, { width });
    doc.moveDown(0.8);
    doc.font('B').fontSize(9).fillColor(COLORS.text).text(`Validé par : ${c.validators.join(', ')}`, M, doc.y, { width });
    if (c.lab.directorName) doc.font('R').fontSize(8).fillColor(COLORS.muted).text(`Biologiste responsable du laboratoire : ${c.lab.directorName}`, { width });
    doc.font('R').fontSize(7.5).fillColor(COLORS.muted).text('Document validé et signé. Toute modification ultérieure donne lieu à un compte rendu rectificatif.', { width });

    // ---------------------------------------------------------------- Pied de page
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      // Le pied de page est écrit dans la marge basse : on la neutralise pour éviter un saut de page automatique.
      doc.page.margins.bottom = 0;
      const y = doc.page.height - 45;
      doc.moveTo(M, y - 4).lineTo(M + width, y - 4).strokeColor(COLORS.line).lineWidth(0.5).stroke();
      doc.font('R').fontSize(7).fillColor(COLORS.muted);
      if (c.lab.footer) doc.text(c.lab.footer, M, y, { width: width - 130, height: 18, ellipsis: true, lineBreak: true });
      doc.text(`${c.number} · page ${i + 1}/${range.count}`, M + width - 120, y, { width: 120, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}

/** Libellé de la valeur de référence pour l'impression. */
export function referenceText(r: { hasReference: boolean; resultType: string; low: number | null; high: number | null; normalText: string | null; label: string | null }): string {
  if (!r.hasReference) return '—';
  const value = r.resultType === 'NUMERIC' ? formatNumericRange(r.low, r.high) : (r.normalText ?? '—');
  return value;
}
