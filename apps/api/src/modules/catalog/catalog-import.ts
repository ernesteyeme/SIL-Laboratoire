/**
 * Import en masse du catalogue : contrôle du classeur et plan d'import (fonctions pures, testées),
 * sans accès à la base. L'application du plan est faite par CatalogImportService, dans une transaction.
 */
import {
  ageToDays,
  createAntibioticSchema,
  createExamSchema,
  createLabSectionSchema,
  createPanelSchema,
  createParameterSchema,
  createSampleTypeSchema,
  formatAgeInterval,
  RANGE_SEX_LABELS,
  rangesConflict,
  referenceRangeSchema,
  type AgeUnit,
  type CatalogImportIssue,
  type CatalogImportMode,
  type CatalogImportReportDto,
  type RangeSex,
  type ReferenceRangeInput,
  type ResultType,
} from '@lims/shared';
import type { ZodIssue } from 'zod';
import { normalize, SHEETS, type ParsedWorkbook, type RawRow, type SheetKey } from './catalog-workbook';

// ---------------------------------------------------------------------------
// Catalogue existant (vu par le planificateur)
// ---------------------------------------------------------------------------

export interface ExistingRange {
  sex: RangeSex;
  ageMinDays: number;
  ageMaxDays: number | null;
  normalText: string | null;
  low?: number | null;
  high?: number | null;
  criticalLow?: number | null;
  criticalHigh?: number | null;
  comment?: string | null;
}

const rangeKey = (r: { sex: string; ageMinDays: number; ageMaxDays: number | null; normalText?: string | null; low?: number | null; high?: number | null; criticalLow?: number | null; criticalHigh?: number | null; comment?: string | null }) =>
  JSON.stringify([r.sex, r.ageMinDays, r.ageMaxDays, r.low ?? null, r.high ?? null, r.criticalLow ?? null, r.criticalHigh ?? null, r.normalText ?? null, r.comment ?? null]);

/** Même ensemble de valeurs de référence (quel que soit l'ordre) : rien à remplacer. */
function sameRanges(a: ExistingRange[], b: ReferenceRangeInput[]): boolean {
  if (a.length !== b.length) return false;
  const left = a.map(rangeKey).sort();
  const right = b.map(rangeKey).sort();
  return left.every((k, i) => k === right[i]);
}
export interface ExistingParameter {
  id: string;
  name: string;
  resultType: ResultType;
  unit: string | null;
  decimals: number | null;
  choices: string[];
  displayOrder: number;
  isActive: boolean;
  ranges: ExistingRange[];
}
export interface ExistingExam {
  id: string;
  name: string;
  shortName: string | null;
  sectionCode: string;
  sampleTypeCode: string;
  price: string;
  turnaroundHours: number;
  patientInstructions: string | null;
  displayOrder: number;
  isActive: boolean;
  parameters: Map<string, ExistingParameter>;
}
export interface ExistingCatalog {
  sections: Map<string, { id: string; name: string; displayOrder: number; isActive: boolean; antibiogram: boolean }>;
  sampleTypes: Map<string, { id: string; name: string; container: string | null; instructions: string | null; isActive: boolean }>;
  exams: Map<string, ExistingExam>;
  panels: Map<string, { name: string; price: string; examCodes: string[]; displayOrder: number; isActive: boolean }>;
  antibiotics: Map<string, { name: string; family: string; displayOrder: number; isActive: boolean }>;
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

type Change = 'create' | 'update' | 'unchanged';

export interface PlannedSection {
  code: string;
  /** antibiogram undefined = non précisé dans le fichier */
  data: { name: string; displayOrder: number; antibiogram?: boolean };
  change: Change;
}
export interface PlannedSampleType {
  code: string;
  data: { name: string; container: string | null; instructions: string | null };
  change: Change;
}
export interface PlannedExam {
  code: string;
  data: {
    name: string;
    shortName: string | null;
    sectionCode: string;
    sampleTypeCode: string;
    price: string;
    turnaroundHours: number;
    patientInstructions: string | null;
    displayOrder: number;
  };
  change: Change;
}
export interface PlannedParameter {
  examCode: string;
  code: string;
  data: { name: string; resultType: ResultType; unit: string | null; decimals: number | null; choices: string[]; displayOrder: number };
  /** null = inchangé (paramètre existant) ou actif (nouveau) */
  wantActive: boolean | null;
  change: Change;
}
export interface PlannedRanges {
  examCode: string;
  parameterCode: string;
  ranges: ReferenceRangeInput[];
  /** Nombre de valeurs existantes supprimées puis remplacées */
  replaces: number;
}

export interface PlannedPanel {
  code: string;
  data: { name: string; price: string; examCodes: string[]; displayOrder: number; isActive: boolean };
  change: Change;
}
export interface PlannedAntibiotic {
  code: string;
  /** displayOrder undefined = à la suite de sa famille */
  data: { name: string; family: string; displayOrder?: number; isActive: boolean };
  change: Change;
}

export interface CatalogImportPlan {
  sections: PlannedSection[];
  sampleTypes: PlannedSampleType[];
  exams: PlannedExam[];
  parameters: PlannedParameter[];
  ranges: PlannedRanges[];
  panels: PlannedPanel[];
  antibiotics: PlannedAntibiotic[];
  /** État final souhaité des examens concernés (code → actif) */
  activation: Map<string, boolean>;
}

export interface PlanResult {
  plan: CatalogImportPlan;
  report: Omit<CatalogImportReportDto, 'filename' | 'applied'>;
}

const PLACEHOLDER_ID = '00000000-0000-4000-8000-000000000000';
const SHEET_NAME: Record<SheetKey, string> = Object.fromEntries(SHEETS.map((s) => [s.key, s.name])) as Record<SheetKey, string>;
const COLUMN_LABEL = (sheet: SheetKey, key: string) => SHEETS.find((s) => s.key === sheet)?.columns.find((c) => c.key === key)?.label ?? key;

const blank = (v: string | undefined) => (v ?? '').trim() === '';
const text = (v: string | undefined) => (blank(v) ? null : v!.trim());
const upper = (v: string | undefined) => (v ?? '').trim().toUpperCase();

function parseYesNo(v: string | undefined): boolean | null | 'invalid' {
  const n = normalize(v ?? '');
  if (n === '') return null;
  if (['oui', 'o', 'yes', 'y', '1', 'vrai', 'true', 'actif'].includes(n)) return true;
  if (['non', 'n', 'no', '0', 'faux', 'false', 'inactif'].includes(n)) return false;
  return 'invalid';
}

function parseResultType(v: string | undefined): ResultType | null {
  const n = normalize(v ?? '');
  if (['numerique', 'numeric', 'nombre', 'num'].includes(n)) return 'NUMERIC';
  if (['liste de choix', 'liste', 'choix', 'choice', 'qualitatif'].includes(n)) return 'CHOICE';
  if (['texte libre', 'texte', 'text', 'libre'].includes(n)) return 'TEXT';
  return null;
}

function parseSex(v: string | undefined): RangeSex | null {
  const n = normalize(v ?? '');
  if (['', 'tous', 'tout', 't', 'any', 'mixte', 'les deux'].includes(n)) return 'ANY';
  if (['hommes', 'homme', 'h', 'm', 'masculin', 'male'].includes(n)) return 'MALE';
  if (['femmes', 'femme', 'f', 'feminin', 'female'].includes(n)) return 'FEMALE';
  return null;
}

function parseAgeUnit(v: string | undefined): AgeUnit | null {
  const n = normalize(v ?? '');
  if (['', 'ans', 'an', 'annees', 'annee', 'a', 'years', 'y'].includes(n)) return 'YEARS';
  if (['mois', 'm', 'months'].includes(n)) return 'MONTHS';
  if (['jours', 'jour', 'j', 'days', 'd'].includes(n)) return 'DAYS';
  return null;
}

function parseNumber(v: string | undefined): number | null | 'invalid' {
  if (blank(v)) return null;
  const n = Number(v!.trim().replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 'invalid';
}

function rangeTypeError(r: ReferenceRangeInput, type: ResultType, choices: string[]): string | null {
  const hasNumeric = [r.low, r.high, r.criticalLow, r.criticalHigh].some((v) => v !== null);
  if (type === 'NUMERIC') {
    if (!hasNumeric) return 'Un paramètre numérique exige au moins une borne (normale ou critique).';
    if (r.normalText) return 'La valeur normale texte ne s’applique pas à un paramètre numérique.';
    return null;
  }
  if (hasNumeric) return 'Les bornes numériques ne s’appliquent qu’aux paramètres numériques.';
  if (!r.normalText) return 'Indiquez la valeur normale attendue (ex. « Négatif »).';
  if (type === 'CHOICE' && !choices.some((c) => c.toLowerCase() === r.normalText!.toLowerCase())) {
    return `La valeur normale doit faire partie des choix du paramètre : ${choices.join(', ')}.`;
  }
  return null;
}

/**
 * Contrôle complet du classeur et construction du plan d'import.
 * Aucune écriture : le plan n'est appliqué que s'il n'y a aucune erreur.
 */
export function planCatalogImport(parsed: ParsedWorkbook, existing: ExistingCatalog, mode: CatalogImportMode): PlanResult {
  const errors: CatalogImportIssue[] = parsed.problems.map((p) => ({ sheet: p.sheet, row: 0, message: p.message }));
  const warnings: CatalogImportIssue[] = [];
  const err = (sheet: SheetKey, row: number, message: string, column?: string) =>
    errors.push({ sheet: SHEET_NAME[sheet], row, column: column ? COLUMN_LABEL(sheet, column) : undefined, message });
  const warn = (sheet: SheetKey, row: number, message: string) => warnings.push({ sheet: SHEET_NAME[sheet], row, message });
  const zodErrors = (sheet: SheetKey, row: number, issues: ZodIssue[], rename: Record<string, string> = {}) => {
    for (const i of issues) {
      const key = String(i.path[0] ?? '');
      err(sheet, row, i.message, rename[key] ?? key);
    }
  };
  const rows = (k: SheetKey): RawRow[] => parsed.sheets[k] ?? [];
  const upsert = mode === 'upsert';

  const plan: CatalogImportPlan = { sections: [], sampleTypes: [], exams: [], parameters: [], ranges: [], panels: [], antibiotics: [], activation: new Map() };

  // --- Sections --------------------------------------------------------------------------------
  const fileSections = new Map<string, number>();
  for (const { row, values } of rows('sections')) {
    const code = upper(values.code);
    if (fileSections.has(code)) {
      err('sections', row, `Code ${code} déjà présent ligne ${fileSections.get(code)}.`, 'code');
      continue;
    }
    fileSections.set(code, row);
    const parsedRow = createLabSectionSchema.safeParse({ code: values.code, name: values.name, displayOrder: blank(values.displayOrder) ? 0 : values.displayOrder });
    if (!parsedRow.success) {
      zodErrors('sections', row, parsedRow.error.issues);
      continue;
    }
    const antibiogram = parseYesNo(values.antibiogram);
    if (antibiogram === 'invalid') {
      err('sections', row, 'Valeur attendue : Oui ou Non.', 'antibiogram');
      continue;
    }
    const d = parsedRow.data;
    const cur = existing.sections.get(d.code);
    const data = { name: d.name, displayOrder: blank(values.displayOrder) && cur ? cur.displayOrder : d.displayOrder, ...(antibiogram === null ? {} : { antibiogram }) };
    const sectionDiffers = !!cur && (cur.name !== data.name || cur.displayOrder !== data.displayOrder || (antibiogram !== null && cur.antibiogram !== antibiogram));
    const change: Change = !cur ? 'create' : upsert && sectionDiffers ? 'update' : 'unchanged';
    plan.sections.push({ code: d.code, data, change });
  }
  const sectionUsable = (code: string) => fileSections.has(code) || existing.sections.has(code);
  const sectionActive = (code: string) => fileSections.has(code) && !existing.sections.has(code) ? true : (existing.sections.get(code)?.isActive ?? false);

  // --- Types d'échantillon -------------------------------------------------------------------------
  const fileSampleTypes = new Map<string, number>();
  for (const { row, values } of rows('sampleTypes')) {
    const code = upper(values.code);
    if (fileSampleTypes.has(code)) {
      err('sampleTypes', row, `Code ${code} déjà présent ligne ${fileSampleTypes.get(code)}.`, 'code');
      continue;
    }
    fileSampleTypes.set(code, row);
    const parsedRow = createSampleTypeSchema.safeParse({ code: values.code, name: values.name, container: values.container ?? '', instructions: values.instructions ?? '' });
    if (!parsedRow.success) {
      zodErrors('sampleTypes', row, parsedRow.error.issues);
      continue;
    }
    const d = parsedRow.data;
    const cur = existing.sampleTypes.get(d.code);
    const data = { name: d.name, container: d.container ?? null, instructions: d.instructions ?? null };
    const change: Change = !cur
      ? 'create'
      : upsert && (cur.name !== data.name || cur.container !== data.container || cur.instructions !== data.instructions)
        ? 'update'
        : 'unchanged';
    plan.sampleTypes.push({ code: d.code, data, change });
  }
  const sampleTypeUsable = (code: string) => fileSampleTypes.has(code) || existing.sampleTypes.has(code);
  const sampleTypeActive = (code: string) => fileSampleTypes.has(code) && !existing.sampleTypes.has(code) ? true : (existing.sampleTypes.get(code)?.isActive ?? false);

  // --- Examens --------------------------------------------------------------------------------------
  const fileExams = new Map<string, number>();
  const examWantActive = new Map<string, boolean | null>();
  for (const { row, values } of rows('exams')) {
    const code = upper(values.code);
    if (fileExams.has(code)) {
      err('exams', row, `Code ${code} déjà présent ligne ${fileExams.get(code)}.`, 'code');
      continue;
    }
    fileExams.set(code, row);
    const sectionCode = upper(values.section);
    const sampleTypeCode = upper(values.sampleType);
    let refsOk = true;
    if (!blank(values.section) && !sectionUsable(sectionCode)) {
      err('exams', row, `Section ${sectionCode} inconnue : ajoutez-la dans la feuille Sections ou créez-la dans le SIL.`, 'section');
      refsOk = false;
    }
    if (!blank(values.sampleType) && !sampleTypeUsable(sampleTypeCode)) {
      err('exams', row, `Type d’échantillon ${sampleTypeCode} inconnu : ajoutez-le dans la feuille Échantillons.`, 'sampleType');
      refsOk = false;
    }
    const active = parseYesNo(values.active);
    if (active === 'invalid') {
      err('exams', row, 'Valeur attendue : Oui ou Non.', 'active');
      refsOk = false;
    }
    const parsedRow = createExamSchema.safeParse({
      code: values.code,
      name: values.name,
      shortName: values.shortName ?? '',
      sectionId: blank(values.section) ? '' : PLACEHOLDER_ID,
      sampleTypeId: blank(values.sampleType) ? '' : PLACEHOLDER_ID,
      price: values.price ?? '',
      turnaroundHours: values.turnaroundHours ?? '',
      patientInstructions: values.patientInstructions ?? '',
      displayOrder: blank(values.displayOrder) ? 0 : values.displayOrder,
    });
    if (!parsedRow.success) {
      zodErrors('exams', row, parsedRow.error.issues, { sectionId: 'section', sampleTypeId: 'sampleType' });
      continue;
    }
    if (!refsOk) continue;
    const d = parsedRow.data;
    const cur = existing.exams.get(d.code);
    const data = {
      name: d.name,
      shortName: d.shortName ?? null,
      sectionCode,
      sampleTypeCode,
      price: Number(d.price).toFixed(2),
      turnaroundHours: d.turnaroundHours,
      patientInstructions: d.patientInstructions ?? null,
      displayOrder: blank(values.displayOrder) && cur ? cur.displayOrder : d.displayOrder,
    };
    let change: Change = 'create';
    if (cur) {
      const differs =
        cur.name !== data.name ||
        cur.shortName !== data.shortName ||
        cur.sectionCode !== data.sectionCode ||
        cur.sampleTypeCode !== data.sampleTypeCode ||
        Number(cur.price).toFixed(2) !== data.price ||
        cur.turnaroundHours !== data.turnaroundHours ||
        cur.patientInstructions !== data.patientInstructions ||
        cur.displayOrder !== data.displayOrder;
      change = upsert && differs ? 'update' : 'unchanged';
    }
    plan.exams.push({ code: d.code, data, change });
    examWantActive.set(d.code, cur && !upsert ? null : (active as boolean | null));
  }
  const examUsable = (code: string) => fileExams.has(code) || existing.exams.has(code);

  // --- Valeurs de référence : lecture et regroupement par paramètre (avant les paramètres, pour les remplacements) ---
  interface RangeRow {
    row: number;
    input: ReferenceRangeInput;
  }
  const rangeGroups = new Map<string, { examCode: string; parameterCode: string; rows: RangeRow[] }>();
  for (const { row, values } of rows('ranges')) {
    const examCode = upper(values.exam);
    const parameterCode = upper(values.parameter);
    if (!examCode || !parameterCode) {
      err('ranges', row, 'Examen et paramètre obligatoires.', !examCode ? 'exam' : 'parameter');
      continue;
    }
    const sex = parseSex(values.sex);
    if (!sex) {
      err('ranges', row, 'Sexe attendu : Tous, Hommes ou Femmes.', 'sex');
      continue;
    }
    const unit = parseAgeUnit(values.ageUnit);
    if (!unit) {
      err('ranges', row, 'Unité d’âge attendue : ans, mois ou jours.', 'ageUnit');
      continue;
    }
    const ageMin = parseNumber(values.ageMin);
    const ageMax = parseNumber(values.ageMax);
    if (ageMin === 'invalid' || (ageMin !== null && ageMin < 0)) {
      err('ranges', row, 'Âge minimal invalide.', 'ageMin');
      continue;
    }
    if (ageMax === 'invalid' || (ageMax !== null && ageMax <= 0)) {
      err('ranges', row, 'Âge maximal invalide.', 'ageMax');
      continue;
    }
    const numbers: Record<string, number | null> = {};
    let bad = false;
    for (const k of ['low', 'high', 'criticalLow', 'criticalHigh'] as const) {
      const v = parseNumber(values[k]);
      if (v === 'invalid') {
        err('ranges', row, 'Nombre attendu.', k);
        bad = true;
      } else numbers[k] = v;
    }
    if (bad) continue;
    const parsedRow = referenceRangeSchema.safeParse({
      sex,
      ageMinDays: ageMin === null ? 0 : ageToDays(ageMin, unit),
      ageMaxDays: ageMax === null ? null : ageToDays(ageMax, unit),
      low: numbers.low,
      high: numbers.high,
      criticalLow: numbers.criticalLow,
      criticalHigh: numbers.criticalHigh,
      normalText: values.normalText ?? '',
      comment: values.comment ?? '',
    });
    if (!parsedRow.success) {
      zodErrors('ranges', row, parsedRow.error.issues, { ageMinDays: 'ageMin', ageMaxDays: 'ageMax' });
      continue;
    }
    const key = `${examCode}|${parameterCode}`;
    const group = rangeGroups.get(key) ?? { examCode, parameterCode, rows: [] };
    group.rows.push({ row, input: parsedRow.data });
    rangeGroups.set(key, group);
  }

  // --- Paramètres --------------------------------------------------------------------------------------
  const fileParams = new Map<string, number>();
  const finalParam = new Map<string, { resultType: ResultType; choices: string[]; isNew: boolean; active: boolean }>();
  for (const { row, values } of rows('parameters')) {
    const examCode = upper(values.exam);
    const code = upper(values.code);
    const key = `${examCode}|${code}`;
    if (fileParams.has(key)) {
      err('parameters', row, `Paramètre ${code} de l’examen ${examCode} déjà présent ligne ${fileParams.get(key)}.`, 'code');
      continue;
    }
    fileParams.set(key, row);
    if (!examUsable(examCode)) {
      err('parameters', row, `Examen ${examCode || '(vide)'} inconnu : ajoutez-le dans la feuille Examens.`, 'exam');
      continue;
    }
    const resultType = parseResultType(values.resultType);
    if (!resultType) {
      err('parameters', row, 'Type attendu : Numérique, Liste de choix ou Texte libre.', 'resultType');
      continue;
    }
    const active = parseYesNo(values.active);
    if (active === 'invalid') {
      err('parameters', row, 'Valeur attendue : Oui ou Non.', 'active');
      continue;
    }
    const choices = (values.choices ?? '')
      .split(/[;|\n]/)
      .map((c) => c.trim())
      .filter(Boolean);
    const parsedRow = createParameterSchema.safeParse({
      code: values.code,
      name: values.name,
      resultType,
      unit: values.unit ?? '',
      decimals: blank(values.decimals) ? null : values.decimals,
      choices,
      displayOrder: blank(values.displayOrder) ? 0 : values.displayOrder,
    });
    if (!parsedRow.success) {
      zodErrors('parameters', row, parsedRow.error.issues);
      continue;
    }
    const d = parsedRow.data;
    const cur = existing.exams.get(examCode)?.parameters.get(d.code);
    const data = {
      name: d.name,
      resultType: d.resultType,
      unit: d.unit ?? null,
      decimals: d.resultType === 'NUMERIC' ? (d.decimals ?? null) : null,
      choices: d.resultType === 'CHOICE' ? d.choices : [],
      displayOrder: blank(values.displayOrder) && cur ? cur.displayOrder : d.displayOrder,
    };
    let change: Change = 'create';
    let wantActive: boolean | null = active;
    if (cur) {
      const replacing = upsert && rangeGroups.has(key);
      if (upsert && cur.resultType !== data.resultType && cur.ranges.length > 0 && !replacing) {
        err('parameters', row, 'Changement de type : fournissez aussi ses nouvelles valeurs de référence (elles remplaceront les anciennes).', 'resultType');
        continue;
      }
      if (upsert && data.resultType === 'CHOICE' && !replacing) {
        const lower = new Set(data.choices.map((c) => c.toLowerCase()));
        const orphan = cur.ranges.find((r) => r.normalText && !lower.has(r.normalText.toLowerCase()));
        if (orphan) {
          err('parameters', row, `La valeur « ${orphan.normalText} » est utilisée comme valeur normale : gardez-la dans les choix ou remplacez les valeurs de référence.`, 'choices');
          continue;
        }
      }
      const differs =
        cur.name !== data.name ||
        cur.resultType !== data.resultType ||
        cur.unit !== data.unit ||
        cur.decimals !== data.decimals ||
        cur.choices.join('\u0001') !== data.choices.join('\u0001') ||
        cur.displayOrder !== data.displayOrder ||
        (active !== null && active !== cur.isActive);
      change = upsert && differs ? 'update' : 'unchanged';
      if (!upsert) wantActive = null;
      finalParam.set(key, {
        resultType: upsert ? data.resultType : cur.resultType,
        choices: upsert ? data.choices : cur.choices,
        isNew: false,
        active: upsert && active !== null ? active : cur.isActive,
      });
    } else {
      finalParam.set(key, { resultType: data.resultType, choices: data.choices, isNew: true, active: active !== false });
    }
    plan.parameters.push({ examCode, code: d.code, data, wantActive, change });
  }

  // --- Valeurs de référence : contrôle par paramètre -----------------------------------------------------
  for (const [key, group] of rangeGroups) {
    const target = finalParam.get(key);
    const cur = existing.exams.get(group.examCode)?.parameters.get(group.parameterCode);
    const type = target?.resultType ?? cur?.resultType;
    const choices = target?.choices ?? cur?.choices ?? [];
    if (!type) {
      for (const r of group.rows) err('ranges', r.row, `Paramètre ${group.parameterCode} de l’examen ${group.examCode} inconnu : ajoutez-le dans la feuille Paramètres.`, 'parameter');
      continue;
    }
    let groupOk = true;
    for (const [i, r] of group.rows.entries()) {
      const typeError = rangeTypeError(r.input, type, choices);
      if (typeError) {
        err('ranges', r.row, typeError);
        groupOk = false;
      }
      const clash = group.rows.slice(0, i).find((o) => rangesConflict(o.input, r.input));
      if (clash) {
        err('ranges', r.row, `Chevauchement avec la ligne ${clash.row} (${RANGE_SEX_LABELS[r.input.sex]}, ${formatAgeInterval(clash.input.ageMinDays, clash.input.ageMaxDays)}).`, 'ageMin');
        groupOk = false;
      }
    }
    if (!groupOk) continue;
    const existingCount = cur?.ranges.length ?? 0;
    if (cur && existingCount > 0 && !upsert) {
      warn('ranges', group.rows[0].row, `${group.examCode} / ${group.parameterCode} : valeurs de référence existantes conservées (mode « Ajouter seulement ») ; ${group.rows.length} ligne(s) ignorée(s).`);
      continue;
    }
    if (cur && sameRanges(cur.ranges, group.rows.map((r) => r.input))) continue; // identiques : rien à faire
    plan.ranges.push({ examCode: group.examCode, parameterCode: group.parameterCode, ranges: group.rows.map((r) => r.input), replaces: existingCount });
  }

  // --- Activation des examens ------------------------------------------------------------------------------
  const inactiveExams: string[] = [];
  const touched = new Set<string>([...plan.exams.map((e) => e.code), ...plan.parameters.map((p) => p.examCode)]);
  for (const code of touched) {
    const cur = existing.exams.get(code);
    const planned = plan.exams.find((e) => e.code === code);
    const keys = new Set<string>([...(cur ? [...cur.parameters.keys()].map((p) => `${code}|${p}`) : []), ...[...finalParam.keys()].filter((k) => k.startsWith(`${code}|`))]);
    const activeParams = [...keys].filter((k) => {
      const f = finalParam.get(k);
      if (f) return f.active;
      return cur?.parameters.get(k.split('|')[1])?.isActive ?? false;
    }).length;
    const want = examWantActive.get(code);
    const sectionCode = planned?.data.sectionCode ?? cur?.sectionCode ?? '';
    const sampleTypeCode = planned?.data.sampleTypeCode ?? cur?.sampleTypeCode ?? '';
    const row = fileExams.get(code) ?? 0;
    if (!cur) {
      let active = want !== false;
      if (active && activeParams === 0) {
        warn('exams', row, `${code} : aucun paramètre actif, l’examen est créé inactif.`);
        active = false;
      }
      if (active && (!sectionActive(sectionCode) || !sampleTypeActive(sampleTypeCode))) {
        warn('exams', row, `${code} : section ou type d’échantillon désactivé, l’examen est créé inactif.`);
        active = false;
      }
      plan.activation.set(code, active);
      if (!active) inactiveExams.push(code);
      continue;
    }
    // Examen existant
    let target = want === null || want === undefined ? cur.isActive : want;
    if (target && activeParams === 0) {
      if (cur.isActive) {
        err('parameters', row, `${code} : un examen actif doit garder au moins un paramètre actif.`);
      } else {
        warn('exams', row, `${code} : aucun paramètre actif, l’examen reste inactif.`);
      }
      target = false;
    }
    if (target !== cur.isActive) plan.activation.set(code, target);
    if (!target) inactiveExams.push(code);
  }

  // --- Bilans ---------------------------------------------------------------------------------------------
  const examActiveAfter = (code: string) => plan.activation.get(code) ?? existing.exams.get(code)?.isActive ?? false;
  const filePanels = new Map<string, number>();
  for (const { row, values } of rows('panels')) {
    const code = upper(values.code);
    if (filePanels.has(code)) {
      err('panels', row, `Code ${code} déjà présent ligne ${filePanels.get(code)}.`, 'code');
      continue;
    }
    filePanels.set(code, row);
    const active = parseYesNo(values.active);
    if (active === 'invalid') {
      err('panels', row, 'Valeur attendue : Oui ou Non.', 'active');
      continue;
    }
    const examCodes = (values.exams ?? '')
      .split(/[;,|\n]/)
      .map(upper)
      .filter(Boolean);
    const unknown = examCodes.filter((c) => !examUsable(c));
    if (unknown.length > 0) {
      err('panels', row, `Examen(s) inconnu(s) : ${unknown.join(', ')}. Ajoutez-les dans la feuille Examens.`, 'exams');
      continue;
    }
    // Identifiants fictifs, un par code : les règles du schéma (deux examens au moins, sans doublon) s'appliquent telles quelles.
    const ids = new Map([...new Set(examCodes)].map((c, i) => [c, `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`]));
    const parsedRow = createPanelSchema.safeParse({
      code: values.code,
      name: values.name,
      price: values.price ?? '',
      examIds: examCodes.map((c) => ids.get(c)),
      displayOrder: blank(values.displayOrder) ? 0 : values.displayOrder,
    });
    if (!parsedRow.success) {
      zodErrors('panels', row, parsedRow.error.issues, { examIds: 'exams' });
      continue;
    }
    const d = parsedRow.data;
    const cur = existing.panels.get(d.code);
    const data = {
      name: d.name,
      price: Number(d.price).toFixed(2),
      examCodes,
      displayOrder: blank(values.displayOrder) && cur ? cur.displayOrder : d.displayOrder,
      isActive: active ?? cur?.isActive ?? true,
    };
    const differs =
      !!cur &&
      (cur.name !== data.name ||
        Number(cur.price).toFixed(2) !== data.price ||
        cur.examCodes.join(';') !== examCodes.join(';') ||
        cur.displayOrder !== data.displayOrder ||
        cur.isActive !== data.isActive);
    const change: Change = !cur ? 'create' : upsert && differs ? 'update' : 'unchanged';
    const inactive = examCodes.filter((c) => !examActiveAfter(c));
    if (change !== 'unchanged' && data.isActive && inactive.length > 0) {
      warn('panels', row, `${d.code} : examen(s) inactif(s) dans ce bilan : ${inactive.join(', ')}.`);
    }
    plan.panels.push({ code: d.code, data, change });
  }

  // --- Antibiotiques ----------------------------------------------------------------------------------------
  const fileAntibiotics = new Map<string, number>();
  const antibioticNames = new Map([...existing.antibiotics].map(([code, a]) => [a.name.toLowerCase(), code]));
  for (const { row, values } of rows('antibiotics')) {
    const code = upper(values.code);
    if (fileAntibiotics.has(code)) {
      err('antibiotics', row, `Code ${code} déjà présent ligne ${fileAntibiotics.get(code)}.`, 'code');
      continue;
    }
    fileAntibiotics.set(code, row);
    const active = parseYesNo(values.active);
    if (active === 'invalid') {
      err('antibiotics', row, 'Valeur attendue : Oui ou Non.', 'active');
      continue;
    }
    const order = parseNumber(values.displayOrder);
    if (order === 'invalid' || (order !== null && (!Number.isInteger(order) || order < 0 || order > 9999))) {
      err('antibiotics', row, 'Nombre entier attendu, de 0 à 9999.', 'displayOrder');
      continue;
    }
    const parsedRow = createAntibioticSchema.safeParse({ code: values.code, name: values.name, family: values.family });
    if (!parsedRow.success) {
      zodErrors('antibiotics', row, parsedRow.error.issues);
      continue;
    }
    const d = parsedRow.data;
    const cur = existing.antibiotics.get(d.code);
    if (!cur || upsert) {
      const holder = antibioticNames.get(d.name.toLowerCase());
      if (holder !== undefined && holder !== d.code) {
        err('antibiotics', row, `Le nom « ${d.name} » est déjà celui de l’antibiotique ${holder}.`, 'name');
        continue;
      }
      antibioticNames.set(d.name.toLowerCase(), d.code);
    }
    const data = { name: d.name, family: d.family, displayOrder: order ?? cur?.displayOrder, isActive: active ?? cur?.isActive ?? true };
    const differs = !!cur && (cur.name !== data.name || cur.family !== data.family || cur.displayOrder !== data.displayOrder || cur.isActive !== data.isActive);
    plan.antibiotics.push({ code: d.code, data, change: !cur ? 'create' : upsert && differs ? 'update' : 'unchanged' });
  }

  const count = <T extends { change: Change }>(list: T[]) => ({
    created: list.filter((x) => x.change === 'create').length,
    updated: list.filter((x) => x.change === 'update').length,
    unchanged: list.filter((x) => x.change === 'unchanged').length,
  });
  if (errors.length === 0 && [plan.sections, plan.sampleTypes, plan.exams, plan.parameters, plan.panels, plan.antibiotics].every((l) => l.every((x) => x.change === 'unchanged')) && plan.ranges.length === 0 && plan.activation.size === 0) {
    warnings.push({ sheet: 'Classeur', row: 0, message: 'Rien à importer : tous les éléments du fichier existent déjà à l’identique.' });
  }
  errors.sort((a, b) => SHEETS.findIndex((s) => s.name === a.sheet) - SHEETS.findIndex((s) => s.name === b.sheet) || a.row - b.row);

  return {
    plan,
    report: {
      mode,
      errors,
      warnings,
      counts: {
        sections: count(plan.sections),
        sampleTypes: count(plan.sampleTypes),
        exams: count(plan.exams),
        parameters: count(plan.parameters),
        ranges: { created: plan.ranges.reduce((t, g) => t + g.ranges.length, 0), replaced: plan.ranges.reduce((t, g) => t + g.replaces, 0) },
        panels: count(plan.panels),
        antibiotics: count(plan.antibiotics),
      },
      inactiveExams: inactiveExams.sort(),
    },
  };
}
