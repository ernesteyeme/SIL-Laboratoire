import { existsSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import type { Db } from '../prisma/prisma.service';

/**
 * Éléments communs des documents PDF du laboratoire (bon de résultats, rapports de service) :
 * polices, couleurs, en-tête centré avec logo, titre avec date d'édition, tableaux paginés.
 */

export const PDF_COLORS = { text: '#111827', muted: '#4b5563', line: '#d1d5db', band: '#e6f2f1', brand: '#115e59', alert: '#b91c1c' };
/** Marge de page (points). */
export const PDF_MARGIN = 40;

export interface LabHeaderInfo {
  name: string;
  shortName: string | null;
  /** Organisme de tutelle, au-dessus du nom */
  parentOrganization: string | null;
  logo: Buffer | null;
  address: string | null;
  city: string | null;
  country: string | null;
  phone: string | null;
  email: string | null;
  accreditation: string | null;
}

/** Identité du laboratoire et logo, pour l'en-tête. */
export async function loadLabHeader(
  db: Db,
  settings: {
    name: string;
    shortName: string | null;
    parentOrganization: string | null;
    address: string | null;
    city: string | null;
    country: string | null;
    phone: string | null;
    email: string | null;
    accreditationNumber: string | null;
    accreditationBody: string | null;
  },
): Promise<LabHeaderInfo> {
  const logo = await db.labLogo.findUnique({ where: { id: 1 }, select: { data: true } });
  return {
    name: settings.name,
    shortName: settings.shortName,
    parentOrganization: settings.parentOrganization,
    logo: logo ? Buffer.from(logo.data) : null,
    address: settings.address,
    city: settings.city,
    country: settings.country,
    phone: settings.phone,
    email: settings.email,
    accreditation: settings.accreditationNumber
      ? `Accréditation ${settings.accreditationNumber}${settings.accreditationBody ? ` (${settings.accreditationBody})` : ''}`
      : null,
  };
}

/** Polices embarquées (DejaVu Sans) : couvrent les accents, µ, ≤, ≥, ↑, ↓. */
function fontsDir(): string {
  const candidates = [join(__dirname, '..', '..', '..', 'assets', 'fonts'), join(process.cwd(), 'assets', 'fonts')];
  const found = candidates.find((d) => existsSync(join(d, 'DejaVuSans.ttf')));
  if (!found) throw new Error('Polices des documents introuvables (assets/fonts/DejaVuSans.ttf).');
  return found;
}

/** Document A4 (portrait ou paysage) avec les polices « R » (normale) et « B » (grasse). */
export function createLabPdf(info: { title: string; author: string; subject?: string }, layout: 'portrait' | 'landscape' = 'portrait'): PDFKit.PDFDocument {
  const dir = fontsDir();
  const doc = new PDFDocument({
    size: 'A4',
    layout,
    margins: { top: PDF_MARGIN, bottom: 60, left: PDF_MARGIN, right: PDF_MARGIN },
    bufferPages: true,
    info: { Title: info.title, Author: info.author, Subject: info.subject, Creator: 'SmartLIS' },
  });
  doc.registerFont('R', join(dir, 'DejaVuSans.ttf'));
  doc.registerFont('B', join(dir, 'DejaVuSans-Bold.ttf'));
  return doc;
}

/** Contenu du document en mémoire. */
export function pdfToBuffer(doc: PDFKit.PDFDocument, draw: () => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (d: Buffer) => chunks.push(d));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      draw();
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

/** En-tête centré : logo à gauche, organisme de tutelle, nom en majuscules, sigle, ville et pays, téléphone et e-mail, adresse, accréditation. */
export function drawLabHeader(doc: PDFKit.PDFDocument, lab: LabHeaderInfo): void {
  const M = PDF_MARGIN;
  const width = doc.page.width - 2 * M;
  const LOGO = 72;
  let logoBottom = M;
  let logoDrawn = false;
  if (lab.logo) {
    try {
      doc.image(lab.logo, M, M, { fit: [LOGO, LOGO], align: 'center', valign: 'center' });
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
  doc.y = M;
  if (lab.parentOrganization) doc.font('B').fontSize(10.5).fillColor(PDF_COLORS.text).text(lab.parentOrganization, textX, M, { width: textW, align: 'center' });
  // Le nom tient sur une ligne : la taille est réduite si besoin (15 pt → 11 pt), au-delà il passe à la ligne.
  const labName = lab.name.toUpperCase();
  let nameSize = 15;
  doc.font('B');
  while (nameSize > 11 && doc.fontSize(nameSize).widthOfString(labName) > textW) nameSize -= 0.5;
  doc.fontSize(nameSize).fillColor(PDF_COLORS.brand).text(labName, textX, doc.y, { width: textW, align: 'center' });
  if (lab.shortName) doc.font('B').fontSize(12).fillColor(PDF_COLORS.brand).text(lab.shortName, { width: textW, align: 'center' });
  doc.font('R').fontSize(8.5).fillColor(PDF_COLORS.muted);
  const lines = [
    [lab.city, lab.country].filter(Boolean).join(', '),
    [lab.phone ? `Tél : ${lab.phone}` : null, lab.email ? `E-mail : ${lab.email}` : null].filter(Boolean).join(' · '),
    lab.address ? `Adresse : ${lab.address}` : null,
    lab.accreditation,
  ].filter((l): l is string => !!l);
  for (const line of lines) doc.text(line, textX, doc.y, { width: textW, align: 'center' });
  doc.y = Math.max(doc.y, logoBottom) + 12;
}

/** Titre centré, date d'édition à droite, sous-titre éventuel, puis filet. */
export function drawDocTitle(doc: PDFKit.PDFDocument, title: string, date: string, subtitle?: { text: string; alert?: boolean } | null): void {
  const M = PDF_MARGIN;
  const width = doc.page.width - 2 * M;
  const titleY = doc.y;
  doc.font('B').fontSize(13).fillColor(PDF_COLORS.text).text(title, M + 90, titleY, { width: width - 180, align: 'center' });
  const titleBottom = doc.y;
  doc.font('R').fontSize(9).fillColor(PDF_COLORS.muted).text(date, M, titleY + 3, { width, align: 'right' });
  doc.y = titleBottom;
  if (subtitle) {
    doc.font('B').fontSize(8.5).fillColor(subtitle.alert ? PDF_COLORS.alert : PDF_COLORS.muted).text(subtitle.text, M, doc.y, { width, align: 'center' });
  }
  doc.y += 3;
  doc.moveTo(M, doc.y).lineTo(M + width, doc.y).strokeColor(PDF_COLORS.text).lineWidth(1).stroke();
  doc.moveDown(0.7);
}

/** Pied de page sur toutes les pages : texte libre à gauche, référence et pagination à droite. */
export function drawFooters(doc: PDFKit.PDFDocument, left: string | null, right: string): void {
  const M = PDF_MARGIN;
  const width = doc.page.width - 2 * M;
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    // Le pied de page est écrit dans la marge basse : on la neutralise pour éviter un saut de page automatique.
    doc.page.margins.bottom = 0;
    const y = doc.page.height - 45;
    doc.moveTo(M, y - 4).lineTo(M + width, y - 4).strokeColor(PDF_COLORS.line).lineWidth(0.5).stroke();
    doc.font('R').fontSize(7).fillColor(PDF_COLORS.muted);
    if (left) doc.text(left, M, y, { width: width - 250, height: 18, ellipsis: true, lineBreak: true });
    doc.text(`${right} · page ${i + 1}/${range.count}`, M + width - 240, y, { width: 240, align: 'right', lineBreak: false });
  }
}

export interface PdfColumn {
  label: string;
  /** Part de la largeur utile (les parts sont normalisées) */
  weight: number;
  align?: 'left' | 'right' | 'center';
}

/** Bandeau de titre de partie. */
export function drawBand(doc: PDFKit.PDFDocument, text: string): void {
  const M = PDF_MARGIN;
  const width = doc.page.width - 2 * M;
  ensureSpace(doc, 50);
  const top = doc.y;
  doc.rect(M, top, width, 16).fill(PDF_COLORS.band);
  doc.font('B').fontSize(9).fillColor(PDF_COLORS.brand).text(text.toUpperCase(), M + 6, top + 4, { width: width - 12 });
  doc.y = top + 22;
}

export function ensureSpace(doc: PDFKit.PDFDocument, needed: number): void {
  if (doc.y + needed > doc.page.height - 80) doc.addPage();
}

/** Tableau paginé : l'en-tête de colonnes est répété à chaque nouvelle page. `bold` met une ligne en gras. */
export function drawTable(doc: PDFKit.PDFDocument, columns: PdfColumn[], rows: { cells: string[]; bold?: boolean; alert?: boolean }[]): void {
  const M = PDF_MARGIN;
  const width = doc.page.width - 2 * M;
  const total = columns.reduce((a, c) => a + c.weight, 0);
  const widths = columns.map((c) => (c.weight / total) * width);
  const xs = widths.map((_, i) => M + widths.slice(0, i).reduce((a, w) => a + w, 0));
  const pad = 3;

  const header = () => {
    ensureSpace(doc, 30);
    const y = doc.y;
    doc.font('B').fontSize(7.5).fillColor(PDF_COLORS.muted);
    let bottom = y;
    columns.forEach((c, i) => {
      doc.text(c.label, xs[i] + pad, y, { width: widths[i] - 2 * pad, align: c.align ?? 'left' });
      bottom = Math.max(bottom, doc.y);
    });
    doc.y = bottom + 2;
    doc.moveTo(M, doc.y).lineTo(M + width, doc.y).strokeColor(PDF_COLORS.line).lineWidth(0.6).stroke();
    doc.y += 3;
  };

  header();
  for (const row of rows) {
    doc.font(row.bold ? 'B' : 'R').fontSize(8);
    const h = Math.max(...row.cells.map((cell, i) => doc.heightOfString(cell || ' ', { width: widths[i] - 2 * pad })));
    if (doc.y + h + 4 > doc.page.height - 80) {
      doc.addPage();
      header();
    }
    const y = doc.y;
    doc.font(row.bold ? 'B' : 'R').fontSize(8).fillColor(row.alert ? PDF_COLORS.alert : PDF_COLORS.text);
    row.cells.forEach((cell, i) => doc.text(cell, xs[i] + pad, y, { width: widths[i] - 2 * pad, align: columns[i].align ?? 'left' }));
    doc.y = y + h + 2;
    doc.moveTo(M, doc.y).lineTo(M + width, doc.y).strokeColor('#eef0f3').lineWidth(0.4).stroke();
    doc.y += 2;
  }
  doc.moveDown(0.6);
}
