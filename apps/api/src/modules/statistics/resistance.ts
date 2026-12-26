import { normalizeText, type AntibiogramStandard, type ResistanceCell, type ResistanceReportDto } from '@lims/shared';

export interface IsolateInput {
  patientId: string;
  germ: string;
  standard: string;
  lines: { antibioticId: string; interpretation: string }[];
}

/**
 * Résistances par germe et par antibiotique.
 * @param isolates souches validées, de la plus ancienne à la plus récente
 * @param mode FIRST : seule la première souche d'un patient compte pour un même germe
 */
export function aggregateResistance(isolates: IsolateInput[], mode: 'FIRST' | 'ALL'): Pick<ResistanceReportDto, 'isolates' | 'repeated' | 'patients' | 'standards' | 'germs'> {
  const seen = new Set<string>();
  const patients = new Set<string>();
  const standards: Record<AntibiogramStandard, number> = { EUCAST: 0, CLSI: 0 };
  // Le germe est un texte libre : casse, accents et espaces ne séparent pas deux saisies du même nom.
  const germs = new Map<string, { spellings: Map<string, number>; isolates: number; cells: Map<string, ResistanceCell> }>();
  let kept = 0;
  let repeated = 0;

  for (const isolate of isolates) {
    const key = normalizeText(isolate.germ);
    const once = `${isolate.patientId}|${key}`;
    if (mode === 'FIRST' && seen.has(once)) {
      repeated += 1;
      continue;
    }
    seen.add(once);
    kept += 1;
    patients.add(isolate.patientId);
    standards[isolate.standard as AntibiogramStandard] += 1;
    const g = germs.get(key) ?? { spellings: new Map(), isolates: 0, cells: new Map() };
    germs.set(key, g);
    g.isolates += 1;
    const spelling = isolate.germ.trim();
    g.spellings.set(spelling, (g.spellings.get(spelling) ?? 0) + 1);
    for (const l of isolate.lines) {
      const c = g.cells.get(l.antibioticId) ?? { antibioticId: l.antibioticId, tested: 0, s: 0, i: 0, r: 0 };
      g.cells.set(l.antibioticId, c);
      c.tested += 1;
      if (l.interpretation === 'S') c.s += 1;
      else if (l.interpretation === 'I') c.i += 1;
      else c.r += 1;
    }
  }

  return {
    isolates: kept,
    repeated,
    patients: patients.size,
    standards,
    germs: [...germs.values()]
      .map((g) => ({ germ: [...g.spellings].sort((a, b) => b[1] - a[1])[0][0], isolates: g.isolates, cells: [...g.cells.values()] }))
      .sort((a, b) => b.isolates - a.isolates || a.germ.localeCompare(b.germ, 'fr')),
  };
}
