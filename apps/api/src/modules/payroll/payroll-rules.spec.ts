import { absenceDeductionCents, allocateRepayments, computeSlip, createPayrollAgentSchema, distributeBonus, latestScale, payrollConvert, payrollMonthBounds, repaymentInAdvanceCurrency } from '@lims/shared';

describe('paie : répartition de l’enveloppe de primes', () => {
  it('total 100 % : la somme des primes est exactement l’enveloppe', () => {
    expect(distributeBonus(100_000, ['33.33', '33.33', '33.34'])).toEqual([33_330, 33_330, 33_340]);
    expect(distributeBonus(100, ['33.33', '33.33', '33.34']).reduce((a, b) => a + b, 0)).toBe(100);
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
  it('absence : prime × jours / jours ouvrés, demi-journées admises, plafonnée à la prime', () => {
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
  it('net = prime − retenues, négatif possible si la sanction dépasse la prime', () => {
    const r = computeSlip({ bonusCents: 2_600_000, absenceDays: '1', workingDays: 26, sanctionCents: 50_000, advances: [{ id: 'x', balanceCents: 300_000, installmentCents: 100_000, manualCents: null }] });
    expect(r).toMatchObject({ absenceCents: 100_000, repaymentCents: 100_000, deductionCents: 250_000, netCents: 2_350_000 });
    expect(computeSlip({ bonusCents: 100, absenceDays: 0, workingDays: 26, sanctionCents: 500, advances: [] }).netCents).toBe(-400);
  });
});

describe('paie : CDF et USD', () => {
  it('conversion au taux du mois ; impossible sans taux, inutile dans la même devise', () => {
    expect(payrollConvert(10_000, 'USD', 'CDF', '2800')).toBe(28_000_000);
    expect(payrollConvert(28_000_000, 'CDF', 'USD', '2800')).toBe(10_000);
    expect(payrollConvert(5_000, 'USD', 'CDF', null)).toBeNull();
    expect(payrollConvert(5_000, 'USD', 'USD', null)).toBe(5_000);
  });
  it('une avance en CDF retenue en USD est soldée sans reliquat d’arrondi', () => {
    const advance = { balanceCents: 10_000_100, installmentCents: 5_000_000 };
    const convert = (c: number) => payrollConvert(c, 'CDF', 'USD', '2800')!;
    const back = (c: number) => payrollConvert(c, 'USD', 'CDF', '2800')!;
    const paid = { balanceCents: convert(advance.balanceCents), installmentCents: convert(advance.installmentCents) };
    expect(repaymentInAdvanceCurrency(paid.balanceCents, paid, advance, back)).toBe(10_000_100);
    expect(repaymentInAdvanceCurrency(paid.installmentCents, paid, advance, back)).toBe(5_000_000);
    expect(repaymentInAdvanceCurrency(1_000, paid, advance, back)).toBe(2_800_000);
    expect(repaymentInAdvanceCurrency(0, paid, advance, back)).toBe(0);
  });
});

describe('paie : agents', () => {
  it('le dernier pourcentage saisi s’applique', () => {
    expect(latestScale([])).toBeNull();
    expect(latestScale([{ seq: 2n, v: 'b' }, { seq: 3n, v: 'c' }, { seq: 1n, v: 'a' }])?.v).toBe('c');
  });
  it('matricule libre, facultatif à la création', () => {
    const base = { fullName: 'Agent', hiredOn: '2024-01-01', bonusPercent: '12,5' };
    expect(createPayrollAgentSchema.parse({ ...base, matricule: ' 1.234/B ' }).matricule).toBe('1.234/B');
    expect(createPayrollAgentSchema.parse({ ...base, matricule: '' }).matricule).toBeNull();
    expect(createPayrollAgentSchema.safeParse({ ...base, matricule: 'x'.repeat(21) }).success).toBe(false);
    expect(createPayrollAgentSchema.safeParse({ ...base, matricule: '<b>' }).success).toBe(false);
  });
  it('bornes du mois', () => {
    expect(payrollMonthBounds('2028-02')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
  });
});
