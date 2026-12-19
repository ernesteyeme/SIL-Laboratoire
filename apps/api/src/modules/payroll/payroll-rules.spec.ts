import { absenceDeductionCents, allocateRepayments, baseSalaryCents, computeSlip, distributeBonus, payrollMonthBounds, scaleForPeriod } from '@lims/shared';

describe('paie : salaire de base', () => {
  it('indice × valeur du point, sans erreur de virgule flottante', () => {
    expect(baseSalaryCents('250', '1250')).toBe(31_250_000);
    expect(baseSalaryCents('250,5', '1250.1234')).toBe(31_315_591); // 313 155,9117 → 313 155,91
    expect(baseSalaryCents('1.5', '0.01')).toBe(2); // 0,015 → 0,02
  });
  it('refuse une valeur négative ou trop précise', () => {
    expect(() => baseSalaryCents('-1', '10')).toThrow();
    expect(() => baseSalaryCents('1.234', '10')).toThrow();
  });
});

describe('paie : répartition de l’enveloppe de primes', () => {
  it('total 100 % : la somme des primes est exactement l’enveloppe', () => {
    const parts = distributeBonus(100_000, ['33.33', '33.33', '33.34']);
    expect(parts).toEqual([33_330, 33_330, 33_340]);
    const tiny = distributeBonus(100, ['33.33', '33.33', '33.34']);
    expect(tiny.reduce((a, b) => a + b, 0)).toBe(100);
  });
  it('total inférieur à 100 % : le reste n’est pas attribué', () => {
    expect(distributeBonus(1_000_000, ['10', '25'])).toEqual([100_000, 250_000]);
  });
  it('aucun agent ou enveloppe vide', () => {
    expect(distributeBonus(1000, [])).toEqual([]);
    expect(distributeBonus(0, ['50', '50'])).toEqual([0, 0]);
  });
});

describe('paie : retenues', () => {
  it('absence : base × jours / jours ouvrés, demi-journées admises, plafonnée au salaire de base', () => {
    expect(absenceDeductionCents(2_600_000, '2', 26)).toBe(200_000);
    expect(absenceDeductionCents(2_600_000, '0,5', 26)).toBe(50_000);
    expect(absenceDeductionCents(2_600_000, '31', 26)).toBe(2_600_000);
  });
  it('avances : mensualité limitée au solde puis au net disponible ; un montant saisi est respecté', () => {
    const a = (id: string, balanceCents: number, installmentCents: number, manualCents: number | null = null) => ({ id, balanceCents, installmentCents, manualCents });
    expect(allocateRepayments(10_000, [a('x', 3_000, 5_000), a('y', 50_000, 5_000)]).map((r) => r.cents)).toEqual([3_000, 5_000]);
    expect(allocateRepayments(4_000, [a('x', 9_000, 3_000), a('y', 9_000, 3_000)]).map((r) => r.cents)).toEqual([3_000, 1_000]);
    expect(allocateRepayments(5_000, [a('x', 9_000, 3_000), a('y', 9_000, 3_000, 4_000)]).map((r) => r.cents)).toEqual([1_000, 4_000]);
    expect(allocateRepayments(-500, [a('x', 9_000, 3_000)]).map((r) => r.cents)).toEqual([0]);
  });
  it('net = brut − retenues, négatif possible si la sanction dépasse le brut', () => {
    const r = computeSlip({ baseCents: 2_600_000, bonusCents: 400_000, otherGainCents: 0, absenceDays: '1', workingDays: 26, sanctionCents: 50_000, advances: [{ id: 'x', balanceCents: 300_000, installmentCents: 100_000, manualCents: null }] });
    expect(r).toMatchObject({ grossCents: 3_000_000, absenceCents: 100_000, repaymentCents: 100_000, deductionCents: 250_000, netCents: 2_750_000 });
    expect(computeSlip({ baseCents: 100, bonusCents: 0, otherGainCents: 0, absenceDays: 0, workingDays: 26, sanctionCents: 500, advances: [] }).netCents).toBe(-400);
  });
});

describe('paie : barème applicable', () => {
  const rows = [
    { effectiveFrom: '2026-01', seq: 1n, v: 'a' },
    { effectiveFrom: '2026-06', seq: 2n, v: 'b' },
    { effectiveFrom: '2026-06', seq: 3n, v: 'c' },
  ];
  it('dernière date d’effet ≤ mois ; à date égale, la dernière saisie', () => {
    expect(scaleForPeriod(rows, '2025-12')).toBeNull();
    expect(scaleForPeriod(rows, '2026-05')?.v).toBe('a');
    expect(scaleForPeriod(rows, '2026-06')?.v).toBe('c');
  });
  it('bornes du mois', () => {
    expect(payrollMonthBounds('2028-02')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
  });
});
