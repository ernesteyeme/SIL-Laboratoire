import ExcelJS from 'exceljs';
import { planCatalogImport, type ExistingCatalog, type ExistingParameter } from './catalog-import';
import { ageBoundsInOneUnit, buildCatalogTemplate, parseCatalogWorkbook, SHEETS } from './catalog-workbook';

async function workbook(sheets: Record<string, (string | number | null)[][]>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const def of SHEETS) {
    const rows = sheets[def.key];
    if (!rows) continue;
    const ws = wb.addWorksheet(def.name);
    ws.addRow(def.columns.map((c) => `${c.label}${c.required ? ' *' : ''}`));
    for (const r of rows) ws.addRow(r);
  }
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

function existingCatalog(): ExistingCatalog {
  const hb: ExistingParameter = {
    id: 'p1',
    name: 'Hémoglobine',
    resultType: 'NUMERIC',
    unit: 'g/dL',
    decimals: 1,
    choices: [],
    displayOrder: 10,
    isActive: true,
    ranges: [{ sex: 'ANY', ageMinDays: 0, ageMaxDays: null, normalText: null, low: 11.5, high: 16, criticalLow: null, criticalHigh: null, comment: null }],
  };
  return {
    sections: new Map([['HEMATO', { id: 's1', name: 'Hématologie', displayOrder: 10, isActive: true, antibiogram: false }]]),
    sampleTypes: new Map([['ST-EDTA', { id: 't1', name: 'Sang total EDTA', container: null, instructions: null, isActive: true }]]),
    exams: new Map([
      [
        'NFS',
        {
          id: 'e1',
          name: 'Numération formule sanguine',
          shortName: null,
          sectionCode: 'HEMATO',
          sampleTypeCode: 'ST-EDTA',
          price: '8000.00',
          turnaroundHours: 4,
          patientInstructions: null,
          displayOrder: 0,
          isActive: true,
          parameters: new Map([['HB', hb]]),
        },
      ],
    ]),
    panels: new Map(),
    antibiotics: new Map([['AMX', { name: 'Amoxicilline', family: 'Pénicillines', displayOrder: 10, isActive: true }]]),
  };
}

const plan = async (sheets: Record<string, (string | number | null)[][]>, mode: 'create' | 'upsert' = 'create') =>
  planCatalogImport(await parseCatalogWorkbook(await workbook(sheets)), existingCatalog(), mode);

describe('import du catalogue', () => {
  it('crée une section, un examen, ses paramètres et ses valeurs de référence', async () => {
    const { report, plan: p } = await plan({
      sections: [['SERO', 'Sérologie', 30]],
      exams: [['HBS', 'Antigène HBs', null, 'SERO', 'ST-EDTA', 5000, 24, null, null, 'Oui']],
      parameters: [['HBS', 'AGHBS', 'Ag HBs', 'Liste de choix', null, null, 'Négatif;Positif;Indéterminé', 10, null]],
      ranges: [['HBS', 'AGHBS', 'Tous', null, null, null, null, null, null, null, 'Négatif', null]],
    });
    expect(report.errors).toEqual([]);
    expect(report.counts.sections.created).toBe(1);
    expect(report.counts.exams.created).toBe(1);
    expect(report.counts.parameters.created).toBe(1);
    expect(report.counts.ranges.created).toBe(1);
    expect(p.activation.get('HBS')).toBe(true);
  });

  it('valeurs de référence par sexe et âge, converties en jours', async () => {
    const { report, plan: p } = await plan({
      exams: [['FER', 'Ferritine', null, 'HEMATO', 'ST-EDTA', '12 000', 24, null, null, null]],
      parameters: [['FER', 'FER', 'Ferritine', 'Numérique', 'ng/mL', 0, null, null, null]],
      ranges: [
        ['FER', 'FER', 'Hommes', 18, null, 'ans', 30, 400, null, null, null, null],
        ['FER', 'FER', 'Femmes', 18, null, 'ans', 15, 150, null, null, null, null],
        ['FER', 'FER', 'Tous', 6, 18, 'mois', '7,5', 140, null, null, null, null],
      ],
    });
    expect(report.errors).toEqual([]);
    const ranges = p.ranges[0].ranges;
    expect(ranges[0]).toMatchObject({ sex: 'MALE', ageMinDays: 6575, ageMaxDays: null, low: 30, high: 400 });
    expect(ranges[2]).toMatchObject({ sex: 'ANY', ageMinDays: 183, ageMaxDays: 548, low: 7.5 });
    expect(p.exams[0].data.price).toBe('12000.00');
  });

  it('signale chaque erreur avec sa feuille, sa ligne et sa colonne', async () => {
    const { report } = await plan({
      exams: [
        ['X1', 'Examen', null, 'INCONNUE', 'ST-EDTA', 1000, 24, null, null, null],
        ['X1', 'Doublon', null, 'HEMATO', 'ST-EDTA', 1000, 24, null, null, null],
        ['X2', 'Sans tarif', null, 'HEMATO', 'ST-EDTA', null, 24, null, null, null],
      ],
      parameters: [['X3', 'P', 'P', 'Numérique', null, null, null, null, null]],
      ranges: [
        ['NFS', 'HB', 'Tous', 0, 10, 'ans', 10, 15, null, null, null, null],
        ['NFS', 'HB', 'Tous', 5, null, 'ans', 12, 16, null, null, null, null],
      ],
    });
    const msgs = report.errors.map((e) => `${e.sheet}:${e.row}:${e.column ?? ''}`);
    expect(msgs).toContain('Examens:2:Section (code)');
    expect(msgs).toContain('Examens:3:Code');
    expect(msgs).toContain('Examens:4:Tarif');
    expect(msgs).toContain('Paramètres:2:Examen (code)');
    expect(report.errors.some((e) => e.sheet === 'Valeurs de référence' && e.row === 3 && /Chevauchement/.test(e.message))).toBe(true);
  });

  it('refuse une valeur normale hors des choix et des bornes sur un paramètre texte', async () => {
    const { report } = await plan({
      exams: [['TDR', 'TDR', null, 'HEMATO', 'ST-EDTA', 1000, 1, null, null, null]],
      parameters: [['TDR', 'R', 'Résultat', 'Liste', null, null, 'Négatif;Positif', null, null]],
      ranges: [
        ['TDR', 'R', 'Hommes', null, null, null, null, null, null, null, 'Douteux', null],
        ['TDR', 'R', 'Femmes', null, null, null, 1, 2, null, null, null, null],
      ],
    });
    expect(report.errors.map((e) => e.message).join(' ')).toMatch(/doit faire partie des choix/);
    expect(report.errors.map((e) => e.message).join(' ')).toMatch(/bornes numériques/);
  });

  it('mode « Ajouter seulement » : l’existant n’est pas modifié', async () => {
    const { report } = await plan({
      exams: [['NFS', 'Hémogramme', null, 'HEMATO', 'ST-EDTA', 9000, 4, null, null, null]],
      ranges: [['NFS', 'HB', 'Tous', null, null, null, 11, 16, null, null, null, null]],
    });
    expect(report.errors).toEqual([]);
    expect(report.counts.exams).toEqual({ created: 0, updated: 0, unchanged: 1 });
    expect(report.counts.ranges.created).toBe(0);
    expect(report.warnings.some((w) => /conservées/.test(w.message))).toBe(true);
  });

  it('mode « Ajouter et mettre à jour » : tarif modifié, valeurs de référence remplacées', async () => {
    const { report, plan: p } = await plan(
      {
        exams: [['NFS', 'Numération formule sanguine', null, 'HEMATO', 'ST-EDTA', 9000, 4, null, null, null]],
        ranges: [
          ['NFS', 'HB', 'Hommes', 18, null, 'ans', 13, 17, 7, 20, null, null],
          ['NFS', 'HB', 'Femmes', 18, null, 'ans', 12, 16, 7, 20, null, null],
        ],
      },
      'upsert',
    );
    expect(report.errors).toEqual([]);
    expect(report.counts.exams.updated).toBe(1);
    expect(report.counts.ranges).toEqual({ created: 2, replaced: 1 });
    expect(p.exams[0].data.price).toBe('9000.00');
  });

  it('un examen sans paramètre est créé inactif (avertissement)', async () => {
    const { report, plan: p } = await plan({ exams: [['VIDE', 'Examen vide', null, 'HEMATO', 'ST-EDTA', 1000, 24, null, null, 'Oui']] });
    expect(report.errors).toEqual([]);
    expect(p.activation.get('VIDE')).toBe(false);
    expect(report.inactiveExams).toEqual(['VIDE']);
  });

  it('le modèle pré-rempli se réimporte sans changement', async () => {
    const buffer = await buildCatalogTemplate({
      sections: [{ code: 'HEMATO', name: 'Hématologie', displayOrder: 10, antibiogram: false }],
      sampleTypes: [{ code: 'ST-EDTA', name: 'Sang total EDTA', container: null, instructions: null }],
      exams: [
        {
          code: 'NFS',
          name: 'Numération formule sanguine',
          shortName: null,
          section: 'HEMATO',
          sampleType: 'ST-EDTA',
          price: '8000.00',
          turnaroundHours: 4,
          patientInstructions: null,
          displayOrder: 0,
          isActive: true,
          parameters: [
            {
              code: 'HB',
              name: 'Hémoglobine',
              resultType: 'NUMERIC',
              unit: 'g/dL',
              decimals: 1,
              choices: [],
              displayOrder: 10,
              isActive: true,
              ranges: [{ sex: 'ANY', ageMinDays: 0, ageMaxDays: null, low: '11.5', high: '16', criticalLow: null, criticalHigh: null, normalText: null, comment: null }],
            },
          ],
        },
      ],
      panels: [],
      antibiotics: [{ code: 'AMX', name: 'Amoxicilline', family: 'Pénicillines', displayOrder: 10, isActive: true }],
    });
    const parsed = await parseCatalogWorkbook(buffer);
    const { report } = planCatalogImport(parsed, existingCatalog(), 'upsert');
    expect(report.errors).toEqual([]);
    expect(report.counts.exams).toEqual({ created: 0, updated: 0, unchanged: 1 });
    expect(report.counts.parameters).toEqual({ created: 0, updated: 0, unchanged: 1 });
    expect(report.counts.ranges).toEqual({ created: 0, replaced: 0 });
    expect(report.warnings.some((w) => /Rien à importer/.test(w.message))).toBe(true);
  });

  const crp = {
    exams: [['CRP', 'CRP', null, 'HEMATO', 'ST-EDTA', 5000, 24, null, null, null]] as (string | number | null)[][],
    parameters: [['CRP', 'CRP', 'CRP', 'Numérique', 'mg/L', 0, null, null, null]] as (string | number | null)[][],
  };

  it('bilan : examen du fichier et examen existant, dans l’ordre', async () => {
    const { report, plan: p } = await plan({ ...crp, panels: [['BINF', 'Bilan inflammatoire', '10 000', 'crp; NFS', 5, null]] });
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.counts.panels).toEqual({ created: 1, updated: 0, unchanged: 0 });
    expect(p.panels[0].data).toEqual({ name: 'Bilan inflammatoire', price: '10000.00', examCodes: ['CRP', 'NFS'], displayOrder: 5, isActive: true });
  });

  it('bilan : examen inconnu, examen répété ou bilan d’un seul examen refusés', async () => {
    const { report } = await plan({
      ...crp,
      panels: [
        ['B1', 'Bilan un', 1, 'NFS;ZZZ', null, null],
        ['B2', 'Bilan deux', 1, 'NFS;NFS', null, null],
        ['B3', 'Bilan trois', 1, 'NFS', null, null],
      ],
    });
    expect(report.errors.map((e) => `${e.sheet}:${e.row}:${e.column}`)).toEqual([2, 3, 4].map((r) => `Bilans:${r}:Examens (codes séparés par ;)`));
  });

  it('antibiotiques : création, mise à jour, nom déjà pris', async () => {
    const rows = [
      ['AMX', 'Amoxicilline', 'Bêta-lactamines', null, 'Non'],
      ['CIP', 'Ciprofloxacine', 'Quinolones', null, null],
    ];
    const add = await plan({ antibiotics: rows });
    expect(add.report.counts.antibiotics).toEqual({ created: 1, updated: 0, unchanged: 1 });
    const up = await plan({ antibiotics: rows }, 'upsert');
    expect(up.report.counts.antibiotics).toEqual({ created: 1, updated: 1, unchanged: 0 });
    expect(up.plan.antibiotics[0].data).toEqual({ name: 'Amoxicilline', family: 'Bêta-lactamines', displayOrder: 10, isActive: false });
    const clash = await plan({ antibiotics: [['AMO', 'AMOXICILLINE', 'Pénicillines', null, null]] });
    expect(clash.report.errors[0]).toMatchObject({ sheet: 'Antibiotiques', row: 2, column: 'Nom' });
  });

  it('section : colonne Antibiogramme prise en compte, inchangée si vide', async () => {
    const oui = await plan({ sections: [['HEMATO', 'Hématologie', 10, 'Oui']] }, 'upsert');
    expect(oui.plan.sections[0]).toMatchObject({ change: 'update', data: { antibiogram: true } });
    const vide = await plan({ sections: [['HEMATO', 'Hématologie', 10, null]] }, 'upsert');
    expect(vide.plan.sections[0].change).toBe('unchanged');
  });

  it('âges exportés dans une seule unité exacte', () => {
    expect(ageBoundsInOneUnit(6575, null)).toEqual({ min: 18, max: null, unit: 'ans' });
    expect(ageBoundsInOneUnit(183, 548)).toEqual({ min: 6, max: 18, unit: 'mois' });
    expect(ageBoundsInOneUnit(0, 28)).toEqual({ min: 0, max: 28, unit: 'jours' });
  });
});
