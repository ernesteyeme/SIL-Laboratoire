import ExcelJS from 'exceljs';
import { DRC_PROVINCES, type DrcProvince } from '@lims/shared';

/** Ligne du fichier, telle que lue (n° de ligne du fichier, à partir de 1). */
export interface RawGeoRow {
  line: number;
  province: string;
  zone: string;
  facility: string;
}

export interface CleanGeoRow {
  line: number;
  province: DrcProvince;
  zone: string;
  facility: string;
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');

const PROVINCE_BY_KEY = new Map<string, DrcProvince>(DRC_PROVINCES.map((p) => [fold(p), p]));

/** Espaces normalisés et préfixe de province DHIS2 retiré (« kn Lemba … » → « Lemba … »). */
function base(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[a-z]{2} (?=\S)/, '');
}

/** « kn Kinshasa Province » → Kinshasa ; « bu Bas Uele Province » → Bas-Uele ; null si inconnue. */
export function cleanProvince(raw: string): DrcProvince | null {
  const name = base(raw).replace(/^province (de |du |de la )?/i, '').replace(/ province$/i, '');
  return PROVINCE_BY_KEY.get(fold(name)) ?? null;
}

/** « kn Lemba Zone de Santé » → Lemba. */
export function cleanZone(raw: string): string {
  return base(raw)
    .replace(/ zone de sant[ée]$/i, '')
    .replace(/^(zone de sant[ée]|zs) (de |d['’])?/i, '')
    .trim();
}

/** « kn Temps de Dieu Centre de Santé » → Temps de Dieu Centre de Santé. */
export function cleanFacility(raw: string): string {
  return base(raw);
}

/** Choisit les colonnes Province / Zone / ESS d'après l'en-tête ; sinon les trois premières colonnes. */
function columnsOf(header: string[]): { province: number; zone: number; facility: number; hasHeader: boolean } {
  const h = header.map((c) => fold(c ?? ''));
  const find = (...keys: string[]) => h.findIndex((c) => keys.some((k) => c.includes(k)));
  const province = find('province');
  const zone = find('zonedesante', 'zone', 'zs');
  const facility = h.findIndex((c, i) => i !== province && i !== zone && /(ess|etablissement|structure|formationsanitaire|fosa|organisation|orgunit|airedesante|nom)/.test(c));
  if (province >= 0 && zone >= 0 && facility >= 0) return { province, zone, facility, hasHeader: true };
  return { province: 0, zone: 1, facility: 2, hasHeader: false };
}

/** Lignes d'un tableau (en-tête éventuel compris). */
function fromTable(table: string[][]): RawGeoRow[] {
  const nonEmpty = table.findIndex((r) => r.some((c) => c.trim() !== ''));
  if (nonEmpty < 0) return [];
  const cols = columnsOf(table[nonEmpty]);
  const rows: RawGeoRow[] = [];
  table.forEach((r, i) => {
    if (i < nonEmpty || (cols.hasHeader && i === nonEmpty)) return;
    const get = (k: number) => (r[k] ?? '').toString();
    if (![get(cols.province), get(cols.zone), get(cols.facility)].some((c) => c.trim() !== '')) return;
    rows.push({ line: i + 1, province: get(cols.province), zone: get(cols.zone), facility: get(cols.facility) });
  });
  return rows;
}

/** Fichier CSV (séparateur « ; », « , » ou tabulation, guillemets doubles). */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const sep = [';', '\t', ','].map((s) => [s, firstLine.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && clean[i + 1] === '\n') i++;
      row.push(cell);
      out.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    out.push(row);
  }
  return out;
}

const cellText = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v && typeof v.text === 'string') return v.text;
    if ('result' in v) return String(v.result ?? '');
  }
  return String(v);
};

/** Lit la première feuille d'un classeur .xlsx, ou un fichier .csv. */
export async function readGeoFile(filename: string, buffer: Buffer): Promise<RawGeoRow[]> {
  if (/\.csv$/i.test(filename)) {
    const text = buffer.toString('utf8');
    return fromTable(parseCsv(text.includes('\uFFFD') ? buffer.toString('latin1') : text));
  }
  if (buffer.length < 100 || buffer.subarray(0, 2).toString() !== 'PK') throw new Error('not-xlsx');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const table: string[][] = [];
  ws.eachRow({ includeEmpty: true }, (row, n) => {
    const values: string[] = [];
    for (let c = 1; c <= Math.max(3, row.cellCount); c++) values.push(cellText(row.getCell(c).value));
    table[n - 1] = values;
  });
  for (let i = 0; i < table.length; i++) table[i] ??= [];
  return fromTable(table);
}

/** Nettoyage, contrôle et dédoublonnage. */
export function cleanGeoRows(rows: RawGeoRow[]): {
  valid: CleanGeoRow[];
  duplicates: number;
  rejected: { line: number; reason: string; value: string }[];
} {
  const valid: CleanGeoRow[] = [];
  const rejected: { line: number; reason: string; value: string }[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  for (const r of rows) {
    const province = cleanProvince(r.province);
    const zone = cleanZone(r.zone);
    const facility = cleanFacility(r.facility);
    if (!province) {
      rejected.push({ line: r.line, reason: 'Province inconnue', value: r.province.trim() });
      continue;
    }
    if (!zone) {
      rejected.push({ line: r.line, reason: 'Zone de santé vide', value: r.zone.trim() });
      continue;
    }
    if (!facility) {
      rejected.push({ line: r.line, reason: 'ESS vide', value: r.facility.trim() });
      continue;
    }
    if (zone.length > 100 || facility.length > 150) {
      rejected.push({ line: r.line, reason: 'Nom trop long', value: zone.length > 100 ? zone : facility });
      continue;
    }
    const key = `${province}|${zone.toLowerCase()}|${facility.toLowerCase()}`;
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    valid.push({ line: r.line, province, zone, facility });
  }
  return { valid, duplicates, rejected };
}
