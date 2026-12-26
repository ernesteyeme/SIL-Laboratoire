import { existsSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import { drawDocTitle, drawLabHeader } from '../../core/pdf/lab-pdf';
import {
  ANTIBIOGRAM_STANDARD_LABELS,
  formatNumericRange,
  interpretationLabel,
  REPORT_KIND_LABELS,
  RESULT_FLAG_MARKS,
  SEX_LABELS,
  type AntibiogramInterpretation,
  type AntibiogramStandard,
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
    /** Organisme de tutelle, imprimé au-dessus du nom */
    parentOrganization: string | null;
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
  /** fullName null : bon confidentiel (charge virale, PCR-DNA), patient désigné par son seul code */
  patient: { fullName: string | null; code: string; sex: Sex; age: string | null; birthDate: string | null; externalId: string | null };
  order: { number: string; sampleNumber: string; requestedAt: string | null; facility: string | null; prescriber: string | null; collectedAt: string | null; receivedAt: string | null; /** Date de la dernière analyse */ analyzedAt: string | null; clinicalInfo: string | null };
  /** Charge virale ou PCR-DNA (EID) : le cadre d'identification suit alors le bon du LNRS */
  molecular?: { partner: string | null; province: string | null; healthZone: string | null } | null;
  issuedAt: string;
  sections: {
    name: string;
    exams: {
      name: string;
      code: string;
      /** Bilan au titre duquel l'examen a été demandé (titre commun aux examens du bilan) */
      panel?: string | null;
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
      /** Germes isolés et antibiogramme */
      antibiogram?: {
        germ: string;
        count: string | null;
        standard: AntibiogramStandard;
        comment: string | null;
        lines: { name: string; interpretation: AntibiogramInterpretation; diameter: number | null; mic: string | null }[];
      }[];
      reservation: string | null;
      biologistComment: string | null;
      /** « GeneXpert IV — PCR en temps réel » : appareil et technique choisis à la saisie */
      technique?: string | null;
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
      info: { Title: `Résultats d'analyses ${c.order.sampleNumber}`, Author: c.lab.name, Subject: `Échantillon ${c.order.sampleNumber}`, Creator: 'SmartLIS' },
    });
    doc.registerFont('R', join(dir, 'DejaVuSans.ttf'));
    doc.registerFont('B', join(dir, 'DejaVuSans-Bold.ttf'));
    const chunks: Buffer[] = [];
    doc.on('data', (d: Buffer) => chunks.push(d));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const width = doc.page.width - 2 * M;
    // Patient prélevé hors du laboratoire : son identifiant externe remplace le code généré par le système.
    const patientCode = c.patient.externalId || c.patient.code;
    const bottomLimit = () => doc.page.height - 80;

    // ---------------------------------------------------------------- En-tête, titre et date d'édition
    drawLabHeader(doc, c.lab);
    // Impression à la demande : moment de l'impression. Compte rendu archivé : moment de son émission (PDF figé).
    drawDocTitle(doc, "RÉSULTATS D'ANALYSES", `${c.printout ? 'Imprimé' : 'Émis'} le : ${c.issuedAt}`, !c.printout && c.kind !== 'FINAL' ? { text: REPORT_KIND_LABELS[c.kind], alert: true } : null);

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
    const identity = c.patient.fullName ? ['Nom du patient : ', c.patient.fullName] : ['Code patient : ', patientCode];
    doc.font('R').fontSize(9.5).fillColor(COLORS.text).text(identity[0], M, doc.y, { continued: true, width: col - 10 });
    doc.font('B').text(identity[1], { width: col - 10 });
    if (c.molecular) {
      kv('N° d’échantillon :', c.order.sampleNumber, M, col - 10);
      kv('Date de prélèvement :', c.order.collectedAt, M, col - 10);
      kv('Date de naissance :', c.patient.birthDate, M, col - 10);
      kv('Âge :', c.patient.age, M, col - 10);
      kv('Sexe :', SEX_LABELS[c.patient.sex], M, col - 10);
      kv('Prescripteur :', c.order.prescriber, M, col - 10);
    } else {
      kv('Code patient :', patientCode, M, col - 10);
      kv('Sexe :', SEX_LABELS[c.patient.sex], M, col - 10);
      if (c.patient.birthDate) kv('Date de naissance :', c.patient.birthDate, M, col - 10);
      kv('Âge :', c.patient.age, M, col - 10);
    }
    const leftBottom = doc.y;
    doc.y = boxTop;
    if (c.molecular) {
      kv('Partenaire d’appui :', c.molecular.partner, right, rightW);
      kv('Province :', c.molecular.province, right, rightW);
      kv('Zone de santé :', c.molecular.healthZone, right, rightW);
      kv('ESS :', c.order.facility, right, rightW);
      kv('Date de réception :', c.order.receivedAt, right, rightW);
    } else {
      kv('N° d’échantillon :', c.order.sampleNumber, right, rightW);
      if (c.order.facility) kv('ESS :', c.order.facility, right, rightW);
      kv('Prescripteur :', c.order.prescriber, right, rightW);
      kv('Prélevé le :', c.order.collectedAt, right, rightW);
    }
    kv('Date d’analyse :', c.order.analyzedAt, right, rightW);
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
        doc.font('R').fontSize(8).fillColor(COLORS.muted).text(`${c.patient.fullName ? `${c.patient.fullName} · ` : ''}${patientCode} · échantillon ${c.order.sampleNumber}${c.number && c.number !== c.order.sampleNumber ? ` · ${c.number}` : ''}`, M, M);
        doc.moveDown(0.8);
      }
    };

    /** Un germe : nom, numération, puis un antibiotique par ligne. */
    const drawAntibiogram = (isolate: NonNullable<ReportContent['sections'][number]['exams'][number]['antibiogram']>[number]) => {
      const ab = { name: M + 8, sir: M + 212, diameter: M + 378, mic: M + 455 };
      const withDiameter = isolate.lines.some((l) => l.diameter !== null);
      const withMic = isolate.lines.some((l) => l.mic !== null);
      const header = () => {
        const y = doc.y;
        doc.font('B').fontSize(7.5).fillColor(COLORS.muted).text('Antibiotique', ab.name, y, { width: 198 });
        doc.text('Interprétation', ab.sir, y, { width: 160 });
        if (withDiameter) doc.text('Diamètre (mm)', ab.diameter, y, { width: 74 });
        if (withMic) doc.text('CMI (mg/L)', ab.mic, y, { width: 60 });
        doc.y = y + 11;
        doc.moveTo(ab.name, doc.y).lineTo(M + width, doc.y).strokeColor(COLORS.line).lineWidth(0.5).stroke();
        doc.y += 3;
      };
      ensureSpace(62);
      doc.y += 4;
      doc.font('B').fontSize(9).fillColor(COLORS.brand).text('Antibiogramme : ', M, doc.y, { continued: true, width });
      doc.fillColor(COLORS.text).text(isolate.germ, { continued: !!isolate.count });
      if (isolate.count) doc.font('R').fontSize(8.5).text(`  (${isolate.count})`);
      doc.moveDown(0.25);
      header();
      for (const l of isolate.lines) {
        const page = doc.bufferedPageRange().count;
        ensureSpace(15);
        // Suite sur une autre page : le germe et les titres des colonnes sont répétés.
        if (doc.bufferedPageRange().count > page) {
          doc.font('B').fontSize(9).fillColor(COLORS.text).text(`${isolate.germ} (suite)`, M, doc.y, { width });
          doc.moveDown(0.25);
          header();
        }
        const y = doc.y;
        doc.font('R').fontSize(8.5).fillColor(COLORS.text).text(l.name, ab.name, y, { width: 198 });
        const nameBottom = doc.y;
        doc.font(l.interpretation === 'S' ? 'R' : 'B').fillColor(l.interpretation === 'R' ? COLORS.alert : COLORS.text);
        doc.text(`${l.interpretation} — ${interpretationLabel(l.interpretation, isolate.standard)}`, ab.sir, y, { width: 162 });
        const bottom = Math.max(nameBottom, doc.y);
        doc.font('R').fillColor(COLORS.text);
        if (l.diameter !== null) doc.text(String(l.diameter), ab.diameter, y, { width: 62 });
        if (l.mic !== null) doc.text(l.mic, ab.mic, y, { width: 60 });
        doc.y = bottom + 2;
      }
      ensureSpace(isolate.comment ? 34 : 14);
      doc.font('R').fontSize(7.5).fillColor(COLORS.muted).text(`Interprétation selon le référentiel ${ANTIBIOGRAM_STANDARD_LABELS[isolate.standard]}.`, ab.name, doc.y, { width: width - 8 });
      if (isolate.comment) doc.fontSize(8).fillColor(COLORS.text).text(isolate.comment, ab.name, doc.y + 1, { width: width - 8 });
      doc.y += 4;
    };

    for (const section of c.sections) {
      ensureSpace(60);
      const top = doc.y;
      doc.rect(M, top, width, 16).fill(COLORS.band);
      doc.font('B').fontSize(9.5).fillColor(COLORS.brand).text(section.name.toUpperCase(), M + 6, top + 4, { width: width - 12 });
      doc.y = top + 22;

      let currentPanel: string | null = null;
      for (const exam of section.exams) {
        ensureSpace(exam.panel && exam.panel !== currentPanel ? 70 : 50);
        if (exam.panel && exam.panel !== currentPanel) {
          // Titre du bilan, puis ses examens
          const y = doc.y;
          doc.font('B').fontSize(10.5).fillColor(COLORS.brand).text(exam.panel.toUpperCase(), M, y, { width });
          doc.moveTo(M, doc.y + 1).lineTo(M + width, doc.y + 1).strokeColor(COLORS.brand).lineWidth(0.6).stroke();
          doc.moveDown(0.5);
        }
        currentPanel = exam.panel ?? null;
        doc.font('B').fontSize(10).fillColor(COLORS.text).text(exam.name, M, doc.y, { continued: true });
        doc.font('R').fontSize(8).fillColor(COLORS.muted).text(`   ${exam.sampleType}`);
        if (exam.technique) {
          doc.font('R').fontSize(8).fillColor(COLORS.muted).text('Appareil / technique : ', M, doc.y, { continued: true });
          doc.font('B').fillColor(COLORS.text).text(exam.technique);
          doc.moveDown(0.15);
        }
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
        for (const isolate of exam.antibiogram ?? []) drawAntibiogram(isolate);
        if (exam.reservation) {
          ensureSpace(20);
          doc.font('B').fontSize(7.5).fillColor(COLORS.alert).text(`Réserve : ${exam.reservation}`, M, doc.y + 2, { width });
        }
        if (exam.biologistComment) {
          ensureSpace(20);
          doc.font('R').fontSize(8).fillColor(COLORS.text).text(`Commentaire : ${exam.biologistComment}`, M, doc.y + 2, { width });
        }
        doc.moveDown(1.2);
      }
    }

    // ---------------------------------------------------------------- Légende et signature
    ensureSpace(118);
    doc.moveTo(M, doc.y).lineTo(M + width, doc.y).strokeColor(COLORS.line).lineWidth(0.5).stroke();
    doc.moveDown(0.4);
    doc.font('R').fontSize(7.5).fillColor(COLORS.muted).text('↑ / ↓ : valeur hors intervalle de référence · ↑↑ / ↓↓ : valeur critique · * : résultat qualitatif anormal.', M, doc.y, { width });
    doc.moveDown(0.8);
    if (c.lab.directorName) doc.font('R').fontSize(8).fillColor(COLORS.muted).text(`Biologiste responsable du laboratoire : ${c.lab.directorName}`, M, doc.y, { width });
    doc.font('R').fontSize(7.5).fillColor(COLORS.muted).text('Document validé et signé. Toute modification ultérieure donne lieu à un compte rendu rectificatif.', { width });
    // Sans nom : l'espace en dessous est réservé à la signature et au cachet.
    doc.moveDown(1);
    doc.font('B').fontSize(9).fillColor(COLORS.text).text('Validé par :', M + width - 200, doc.y, { width: 200 });
    doc.y += 45;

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

/** Date d'analyse : jour où le dernier résultat du bon a été obtenu (saisi, ou reçu de l'automate). */
export function lastAnalysisDate(results: { enteredAt: Date | null }[], timezone: string): string | null {
  const times = results.flatMap((r) => (r.enteredAt ? [r.enteredAt.getTime()] : []));
  return times.length > 0 ? new Intl.DateTimeFormat('fr-FR', { timeZone: timezone, dateStyle: 'short' }).format(Math.max(...times)) : null;
}

/** Libellé de la valeur de référence pour l'impression. */
export function referenceText(r: { hasReference: boolean; resultType: string; low: number | null; high: number | null; normalText: string | null; label: string | null }): string {
  if (!r.hasReference) return '—';
  const value = r.resultType === 'NUMERIC' ? formatNumericRange(r.low, r.high) : (r.normalText ?? '—');
  return value;
}
