import ExcelJS from 'exceljs';
import { RANGE_SEX_LABELS, RESULT_TYPE_LABELS, type RangeSex, type ResultType } from '@lims/shared';

/**
 * Classeur d'import du catalogue : une feuille par niveau (sections, types d'échantillon, examens,
 * paramètres, valeurs de référence, bilans, antibiotiques). Les éléments sont reliés par leurs CODES, ce qui permet de
 * préparer le fichier hors ligne et de le réimporter sans conflit.
 */

export type SheetKey = 'sections' | 'sampleTypes' | 'exams' | 'parameters' | 'ranges' | 'panels' | 'antibiotics';

export interface ColumnDef {
  key: string;
  label: string;
  required?: boolean;
  width: number;
  /** Liste déroulante proposée dans le modèle */
  list?: string[] | 'SECTIONS' | 'SAMPLE_TYPES';
  note?: string;
}

export interface SheetDef {
  key: SheetKey;
  name: string;
  /** Autres noms acceptés à l'import (sans accents, minuscules) */
  aliases: string[];
  columns: ColumnDef[];
}

const YES_NO = ['Oui', 'Non'];
export const AGE_UNIT_WORDS = ['ans', 'mois', 'jours'];

export const SHEETS: SheetDef[] = [
  {
    key: 'sections',
    name: 'Sections',
    aliases: ['sections', 'services', 'disciplines'],
    columns: [
      { key: 'code', label: 'Code', required: true, width: 14, note: 'Ex. HEMATO, BIOCH, SERO, IMMUNOHEMATO' },
      { key: 'name', label: 'Nom', required: true, width: 34 },
      { key: 'displayOrder', label: 'Ordre', width: 8 },
      { key: 'antibiogram', label: 'Antibiogramme', width: 15, list: YES_NO, note: 'Oui : un antibiogramme peut être saisi dans cette section. Vide = inchangé.' },
    ],
  },
  {
    key: 'sampleTypes',
    name: 'Échantillons',
    aliases: ['echantillons', 'types d echantillon', 'types echantillon', 'prelevements'],
    columns: [
      { key: 'code', label: 'Code', required: true, width: 14, note: 'Ex. SERUM, ST-EDTA, URINE' },
      { key: 'name', label: 'Nom', required: true, width: 30 },
      { key: 'container', label: 'Contenant', width: 30 },
      { key: 'instructions', label: 'Consignes', width: 50 },
    ],
  },
  {
    key: 'exams',
    name: 'Examens',
    aliases: ['examens', 'analyses'],
    columns: [
      { key: 'code', label: 'Code', required: true, width: 14 },
      { key: 'name', label: 'Nom', required: true, width: 36 },
      { key: 'shortName', label: 'Nom court', width: 14 },
      { key: 'section', label: 'Section (code)', required: true, width: 14, list: 'SECTIONS' },
      { key: 'sampleType', label: 'Échantillon (code)', required: true, width: 16, list: 'SAMPLE_TYPES' },
      { key: 'price', label: 'Tarif', required: true, width: 11 },
      { key: 'turnaroundHours', label: 'Délai (heures)', required: true, width: 12 },
      { key: 'patientInstructions', label: 'Préparation du patient', width: 34 },
      { key: 'displayOrder', label: 'Ordre', width: 8 },
      { key: 'active', label: 'Actif', width: 8, list: YES_NO, note: 'Oui par défaut ; un examen sans paramètre reste inactif' },
    ],
  },
  {
    key: 'parameters',
    name: 'Paramètres',
    aliases: ['parametres', 'parametres d examen', 'constituants'],
    columns: [
      { key: 'exam', label: 'Examen (code)', required: true, width: 14 },
      { key: 'code', label: 'Code', required: true, width: 14 },
      { key: 'name', label: 'Nom', required: true, width: 34 },
      { key: 'resultType', label: 'Type', required: true, width: 16, list: Object.values(RESULT_TYPE_LABELS) },
      { key: 'unit', label: 'Unité', width: 12 },
      { key: 'decimals', label: 'Décimales', width: 10 },
      { key: 'choices', label: 'Choix (séparés par ;)', width: 34, note: 'Liste de choix uniquement : Négatif;Positif;Indéterminé' },
      { key: 'displayOrder', label: 'Ordre', width: 8 },
      { key: 'active', label: 'Actif', width: 8, list: YES_NO },
    ],
  },
  {
    key: 'ranges',
    name: 'Valeurs de référence',
    aliases: ['valeurs de reference', 'references', 'normes', 'valeurs normales'],
    columns: [
      { key: 'exam', label: 'Examen (code)', required: true, width: 14 },
      { key: 'parameter', label: 'Paramètre (code)', required: true, width: 16 },
      { key: 'sex', label: 'Sexe', width: 10, list: Object.values(RANGE_SEX_LABELS) },
      { key: 'ageMin', label: 'Âge min', width: 9 },
      { key: 'ageMax', label: 'Âge max (exclu)', width: 13 },
      { key: 'ageUnit', label: 'Unité d’âge', width: 11, list: AGE_UNIT_WORDS },
      { key: 'low', label: 'Normale basse', width: 13 },
      { key: 'high', label: 'Normale haute', width: 13 },
      { key: 'criticalLow', label: 'Critique basse', width: 13 },
      { key: 'criticalHigh', label: 'Critique haute', width: 13 },
      { key: 'normalText', label: 'Valeur normale (texte)', width: 20, note: 'Paramètres texte ou liste : ex. Négatif' },
      { key: 'comment', label: 'Commentaire', width: 34 },
    ],
  },
  {
    key: 'panels',
    name: 'Bilans',
    aliases: ['bilans', 'bilan', 'profils', 'panels'],
    columns: [
      { key: 'code', label: 'Code', required: true, width: 14, note: 'Ex. BILAN-LIPID' },
      { key: 'name', label: 'Nom', required: true, width: 36 },
      { key: 'price', label: 'Tarif', required: true, width: 11, note: 'Prix forfaitaire du bilan' },
      { key: 'exams', label: 'Examens (codes séparés par ;)', required: true, width: 50, note: 'Au moins deux codes d’examens, dans l’ordre d’affichage : CHOL;HDL;LDL;TRIG' },
      { key: 'displayOrder', label: 'Ordre', width: 8 },
      { key: 'active', label: 'Actif', width: 8, list: YES_NO },
    ],
  },
  {
    key: 'antibiotics',
    name: 'Antibiotiques',
    aliases: ['antibiotiques', 'antibiotique', 'antibiotics'],
    columns: [
      { key: 'code', label: 'Code', required: true, width: 12 },
      { key: 'name', label: 'Nom', required: true, width: 36 },
      { key: 'family', label: 'Famille', required: true, width: 30 },
      { key: 'displayOrder', label: 'Ordre', width: 8 },
      { key: 'active', label: 'Actif', width: 8, list: YES_NO },
    ],
  },
];

export const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’']/g, ' ')
    .replace(/\*/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Ligne lue : valeurs textuelles par clé de colonne, et n° de ligne Excel. */
export interface RawRow {
  row: number;
  values: Record<string, string>;
}

export interface ParsedWorkbook {
  sheets: Partial<Record<SheetKey, RawRow[]>>;
  /** Colonnes obligatoires absentes, feuilles illisibles… */
  problems: { sheet: string; message: string }[];
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'boolean') return value ? 'Oui' : 'Non';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((r) => r.text).join('').trim();
    if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
    if ('text' in value) return String(value.text).trim();
    if ('error' in value) return '';
  }
  return String(value).trim();
}

/** Lit le classeur : retrouve chaque feuille et ses colonnes par leur nom (accents et majuscules ignorés). */
export async function parseCatalogWorkbook(buffer: Buffer): Promise<ParsedWorkbook> {
  const wb = new ExcelJS.Workbook();
  // exceljs attend un ArrayBuffer-like ; la copie évite les soucis de type entre versions de Node.
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const result: ParsedWorkbook = { sheets: {}, problems: [] };

  for (const def of SHEETS) {
    const ws = wb.worksheets.find((w) => def.aliases.includes(normalize(w.name)) || normalize(w.name) === normalize(def.name));
    if (!ws) continue;
    // En-tête : première ligne non vide
    let headerRow = 1;
    while (headerRow <= Math.min(ws.rowCount, 10) && ws.getRow(headerRow).cellCount === 0) headerRow++;
    const header = ws.getRow(headerRow);
    const colIndex = new Map<string, number>();
    header.eachCell((cell, col) => {
      const label = normalize(cellText(cell.value));
      const match = def.columns.find(
        (c) => label !== '' && [normalize(c.label), normalize(c.label.replace(/\(.*?\)/g, '')), normalize(c.key)].includes(label),
      );
      if (match && !colIndex.has(match.key)) colIndex.set(match.key, col);
    });
    const missing = def.columns.filter((c) => c.required && !colIndex.has(c.key));
    if (missing.length > 0) {
      result.problems.push({ sheet: def.name, message: `Colonne(s) obligatoire(s) introuvable(s) : ${missing.map((m) => m.label).join(', ')}.` });
      continue;
    }
    const rows: RawRow[] = [];
    for (let r = headerRow + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const values: Record<string, string> = {};
      let empty = true;
      for (const [key, col] of colIndex) {
        const text = cellText(row.getCell(col).value);
        values[key] = text;
        if (text !== '') empty = false;
      }
      if (!empty) rows.push({ row: r, values });
    }
    result.sheets[def.key] = rows;
  }
  if (Object.keys(result.sheets).length === 0 && result.problems.length === 0) {
    result.problems.push({ sheet: 'Classeur', message: 'Aucune feuille reconnue (Sections, Échantillons, Examens, Paramètres, Valeurs de référence, Bilans, Antibiotiques). Partez du modèle à télécharger.' });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Modèle (vide ou pré-rempli avec le catalogue actuel)
// ---------------------------------------------------------------------------

export interface CatalogSnapshot {
  sections: { code: string; name: string; displayOrder: number; antibiogram: boolean }[];
  sampleTypes: { code: string; name: string; container: string | null; instructions: string | null }[];
  exams: {
    code: string;
    name: string;
    shortName: string | null;
    section: string;
    sampleType: string;
    price: string;
    turnaroundHours: number;
    patientInstructions: string | null;
    displayOrder: number;
    isActive: boolean;
    parameters: {
      code: string;
      name: string;
      resultType: ResultType;
      unit: string | null;
      decimals: number | null;
      choices: string[];
      displayOrder: number;
      isActive: boolean;
      ranges: {
        sex: RangeSex;
        ageMinDays: number;
        ageMaxDays: number | null;
        low: string | null;
        high: string | null;
        criticalLow: string | null;
        criticalHigh: string | null;
        normalText: string | null;
        comment: string | null;
      }[];
    }[];
  }[];
  panels: { code: string; name: string; price: string; exams: string[]; displayOrder: number; isActive: boolean }[];
  antibiotics: { code: string; name: string; family: string; displayOrder: number; isActive: boolean }[];
}

const DAYS_PER_UNIT = { ans: 365.25, mois: 30.4375, jours: 1 } as const;

/** Exprime [min ; max[ dans une seule unité, la plus lisible qui reste exacte pour les deux bornes. */
export function ageBoundsInOneUnit(minDays: number, maxDays: number | null): { min: number; max: number | null; unit: string } {
  for (const unit of ['ans', 'mois'] as const) {
    const ok = (d: number) => {
      const v = Math.round(d / DAYS_PER_UNIT[unit]);
      return Math.round(v * DAYS_PER_UNIT[unit]) === d;
    };
    if (ok(minDays) && (maxDays === null || ok(maxDays))) {
      return { min: Math.round(minDays / DAYS_PER_UNIT[unit]), max: maxDays === null ? null : Math.round(maxDays / DAYS_PER_UNIT[unit]), unit };
    }
  }
  return { min: minDays, max: maxDays, unit: 'jours' };
}

const NOTICE = [
  'IMPORT DU CATALOGUE — MODE D’EMPLOI',
  '',
  '1. Remplissez les feuilles dans l’ordre : Sections, Échantillons, Examens, Paramètres, Valeurs de référence, Bilans, Antibiotiques.',
  '   Les éléments sont reliés par leurs CODES (ex. l’examen NFS appartient à la section HEMATO).',
  '   Une section ou un type d’échantillon qui existe déjà dans le SIL n’a pas besoin d’être recopié.',
  '2. Colonnes marquées * : obligatoires. Ne renommez pas les en-têtes ; les feuilles inutiles peuvent être supprimées.',
  '3. Paramètres — Type : Numérique (unité, décimales), Liste de choix (au moins 2 choix séparés par ;) ou Texte libre.',
  '4. Valeurs de référence — une ligne par sexe et tranche d’âge [âge min ; âge max[ :',
  '   • Sexe : Tous, Hommes ou Femmes (vide = Tous). Âges vides = tous âges ; âge max vide = sans limite.',
  '   • Numérique : au moins une borne (normale basse/haute, critique basse/haute).',
  '   • Texte ou liste : la valeur normale attendue (ex. Négatif), qui doit faire partie des choix.',
  '   • Deux lignes du même sexe ne peuvent pas avoir des tranches d’âge qui se chevauchent.',
  '5. Bilans — une ligne par bilan, à prix forfaitaire, avec les codes de ses examens séparés par ; (au moins deux).',
  '   Ces examens doivent figurer dans la feuille Examens ou exister déjà dans le SIL.',
  '   Antibiotiques — code, nom et famille. Section, colonne Antibiogramme : Oui si le service fait des antibiogrammes.',
  '6. Dans le SIL (Catalogue → Import / export) : choisissez le fichier, cliquez « Vérifier le fichier ».',
  '   Le rapport liste les erreurs (feuille, ligne, colonne). Rien n’est enregistré tant qu’il reste une erreur.',
  '7. Modes :',
  '   • Ajouter seulement : les éléments déjà présents (même code) ne sont pas modifiés.',
  '   • Ajouter et mettre à jour : noms, tarifs, délais, unités… sont mis à jour ; pour chaque paramètre présent dans',
  '     la feuille Valeurs de référence, ces valeurs REMPLACENT les anciennes ; la liste des examens d’un bilan aussi.',
  '     Les résultats, demandes et factures déjà enregistrés ne changent pas. Ce qui n’est pas dans le fichier est conservé.',
  '8. L’import est tout ou rien et tracé dans la piste d’audit avec le motif saisi.',
  '',
  '⚠ Les valeurs de référence et les tarifs doivent être validés par le biologiste responsable (ISO 15189 §7.3.7).',
];

export async function buildCatalogTemplate(snapshot: CatalogSnapshot | null): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SmartLIS';
  const notice = wb.addWorksheet('Notice', { views: [{ showGridLines: false }] });
  notice.getColumn(1).width = 120;
  NOTICE.forEach((line, i) => {
    const r = notice.addRow([line]);
    if (i === 0) r.font = { bold: true, size: 13, color: { argb: 'FF0F766E' } };
  });

  const rowsFor = (key: SheetKey): (string | number | null)[][] => {
    if (!snapshot) return [];
    switch (key) {
      case 'sections':
        return snapshot.sections.map((s) => [s.code, s.name, s.displayOrder, s.antibiogram ? 'Oui' : 'Non']);
      case 'sampleTypes':
        return snapshot.sampleTypes.map((t) => [t.code, t.name, t.container, t.instructions]);
      case 'exams':
        return snapshot.exams.map((e) => [
          e.code,
          e.name,
          e.shortName,
          e.section,
          e.sampleType,
          Number(e.price),
          e.turnaroundHours,
          e.patientInstructions,
          e.displayOrder,
          e.isActive ? 'Oui' : 'Non',
        ]);
      case 'parameters':
        return snapshot.exams.flatMap((e) =>
          e.parameters.map((p) => [
            e.code,
            p.code,
            p.name,
            RESULT_TYPE_LABELS[p.resultType],
            p.unit,
            p.decimals,
            p.choices.join(';') || null,
            p.displayOrder,
            p.isActive ? 'Oui' : 'Non',
          ]),
        );
      case 'ranges':
        return snapshot.exams.flatMap((e) =>
          e.parameters.flatMap((p) =>
            p.ranges.map((r) => {
              const age = ageBoundsInOneUnit(r.ageMinDays, r.ageMaxDays);
              const num = (v: string | null) => (v === null ? null : Number(v));
              return [
                e.code,
                p.code,
                RANGE_SEX_LABELS[r.sex],
                r.ageMinDays === 0 && r.ageMaxDays === null ? null : age.min,
                age.max,
                r.ageMinDays === 0 && r.ageMaxDays === null ? null : age.unit,
                num(r.low),
                num(r.high),
                num(r.criticalLow),
                num(r.criticalHigh),
                r.normalText,
                r.comment,
              ];
            }),
          ),
        );
      case 'panels':
        return snapshot.panels.map((p) => [p.code, p.name, Number(p.price), p.exams.join(';'), p.displayOrder, p.isActive ? 'Oui' : 'Non']);
      case 'antibiotics':
        return snapshot.antibiotics.map((a) => [a.code, a.name, a.family, a.displayOrder, a.isActive ? 'Oui' : 'Non']);
    }
  };

  for (const def of SHEETS) {
    const ws = wb.addWorksheet(def.name, { views: [{ state: 'frozen', ySplit: 1 }] });
    const header = ws.addRow(def.columns.map((c) => `${c.label}${c.required ? ' *' : ''}`));
    header.eachCell((cell, i) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: def.columns[i - 1].required ? 'FF0F766E' : 'FF64748B' } };
      cell.alignment = { vertical: 'middle', wrapText: true };
      const note = def.columns[i - 1].note;
      if (note) cell.note = note;
    });
    header.height = 30;
    def.columns.forEach((c, i) => {
      ws.getColumn(i + 1).width = c.width;
    });
    for (const values of rowsFor(def.key)) ws.addRow(values);

    // Listes déroulantes (jusqu'à 2 000 lignes)
    def.columns.forEach((c, i) => {
      if (!c.list) return;
      const formulae =
        c.list === 'SECTIONS'
          ? ['Sections!$A$2:$A$500']
          : c.list === 'SAMPLE_TYPES'
            ? ['\'Échantillons\'!$A$2:$A$500']
            : [`"${c.list.join(',')}"`];
      const letter = ws.getColumn(i + 1).letter;
      for (let r = 2; r <= 2000; r++) {
        ws.getCell(`${letter}${r}`).dataValidation = {
          type: 'list',
          allowBlank: true,
          formulae,
          showErrorMessage: c.list !== 'SECTIONS' && c.list !== 'SAMPLE_TYPES',
          errorTitle: c.label,
          error: 'Choisissez une valeur de la liste.',
        };
      }
    });
  }
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}
