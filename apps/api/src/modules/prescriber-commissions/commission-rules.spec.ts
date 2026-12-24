import { applicableCommissionPercent, commissionCents, commissionPercentSchema, createPayoutSchema, percentToBasisPoints } from '@lims/shared';

describe('rétrocession prescripteur', () => {
  it('10 % du montant encaissé, arrondi au centime (demi vers le haut, comme ROUND de PostgreSQL)', () => {
    expect(commissionCents(2500000, '10')).toBe(250000); // 25 000,00 → 2 500,00
    expect(commissionCents(5, '10')).toBe(1); // 0,05 → 0,005 → 0,01
    expect(commissionCents(4, '10')).toBe(0); // 0,04 → 0,004 → 0,00
    expect(commissionCents(1234567, '12.5')).toBe(154321); // 12 345,67 × 12,5 % = 1 543,20875
    expect(commissionCents(999999999999, '100')).toBe(999999999999);
  });

  it('taux paramétrable entre 0 et 100 %, deux décimales au plus', () => {
    expect(percentToBasisPoints('10')).toBe(1000);
    expect(percentToBasisPoints('7,5')).toBe(750);
    expect(() => percentToBasisPoints('100.01')).toThrow();
    expect(commissionPercentSchema.safeParse('12,25').success).toBe(true);
    expect(commissionPercentSchema.safeParse('101').success).toBe(false);
    expect(commissionPercentSchema.safeParse('-1').success).toBe(false);
  });

  it('un versement exige une période cohérente et une référence pour les paiements électroniques', () => {
    const base = {
      requestKey: '7d3c1f0e-6a2b-4c1d-9e8f-0a1b2c3d4e5f',
      prescriberId: '1d3c1f0e-6a2b-4c1d-9e8f-0a1b2c3d4e5f',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      amount: '15000',
      method: 'CASH',
    };
    expect(createPayoutSchema.safeParse(base).success).toBe(true);
    expect(createPayoutSchema.safeParse({ ...base, periodEnd: '2026-10-31' }).success).toBe(false);
    expect(createPayoutSchema.safeParse({ ...base, method: 'MOBILE_MONEY' }).success).toBe(false);
    expect(createPayoutSchema.safeParse({ ...base, amount: '0' }).success).toBe(false);
  });
});

describe('Rétrocession accordée', () => {
  it('jamais automatique : 0 sans accord, même avec un taux propre', () => {
    expect(applicableCommissionPercent({ commissionEnabled: false, commissionPercent: null }, '10')).toBe(0);
    expect(applicableCommissionPercent({ commissionEnabled: false, commissionPercent: '15' }, '10')).toBe(0);
  });
  it('accordée : taux propre, sinon taux par défaut', () => {
    expect(applicableCommissionPercent({ commissionEnabled: true, commissionPercent: '15' }, '10')).toBe('15');
    expect(applicableCommissionPercent({ commissionEnabled: true, commissionPercent: null }, '10')).toBe('10');
  });
});
