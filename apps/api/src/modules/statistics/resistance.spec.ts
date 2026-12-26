import { resistancePercent, resistanceQuerySchema } from '@lims/shared';
import { aggregateResistance } from './resistance';

const iso = (patientId: string, germ: string, lines: Record<string, string>, standard = 'EUCAST') => ({
  patientId, germ, standard, lines: Object.entries(lines).map(([antibioticId, interpretation]) => ({ antibioticId, interpretation })),
});
const DATA = [
  iso('p1', 'Escherichia coli', { cip: 'R', ipm: 'S' }),
  iso('p1', 'escherichia  COLI', { cip: 'S', ipm: 'S' }),
  iso('p2', 'Escherichia coli', { cip: 'I' }),
  iso('p2', 'Klebsiella pneumoniae', { cip: 'R' }, 'CLSI'),
];

describe('Rapport des résistances', () => {
  it('première souche par patient et par germe', () => {
    const r = aggregateResistance(DATA, 'FIRST');
    expect(r).toMatchObject({ isolates: 3, repeated: 1, patients: 2, standards: { EUCAST: 2, CLSI: 1 } });
    expect(r.germs.map((g) => [g.germ, g.isolates])).toEqual([['Escherichia coli', 2], ['Klebsiella pneumoniae', 1]]);
    expect(r.germs[0].cells).toEqual([
      { antibioticId: 'cip', tested: 2, s: 0, i: 1, r: 1 },
      { antibioticId: 'ipm', tested: 1, s: 1, i: 0, r: 0 },
    ]);
  });

  it('toutes les souches : la casse et les espaces ne séparent pas un germe', () => {
    const r = aggregateResistance(DATA, 'ALL');
    expect(r).toMatchObject({ isolates: 4, repeated: 0 });
    expect(r.germs[0]).toMatchObject({ germ: 'Escherichia coli', isolates: 3 });
  });

  it('pourcentage : I n’est pas compté comme résistant, non testé = null', () => {
    expect(resistancePercent({ tested: 3, r: 1 })).toBe(33);
    expect(resistancePercent({ tested: 0, r: 0 })).toBeNull();
    expect(resistancePercent(undefined)).toBeNull();
  });

  it('période contrôlée, première souche par défaut', () => {
    expect(resistanceQuerySchema.parse({ from: '2026-01-01', to: '2026-03-31' }).isolates).toBe('FIRST');
    expect(resistanceQuerySchema.safeParse({ from: '2026-04-01', to: '2026-03-31' }).success).toBe(false);
  });
});
