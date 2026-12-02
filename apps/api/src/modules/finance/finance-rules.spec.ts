import { manualEntrySchema } from '@lims/shared';
import { treasuryFor } from '../ledger/ledger.service';
import { previousPeriod } from './reports.service';

describe('comptabilité — règles', () => {
  it('compte de trésorerie et journal selon le moyen de paiement et la devise', () => {
    expect(treasuryFor('CASH', 'CDF', 'CDF')).toEqual({ account: '5711', journal: 'CA' });
    expect(treasuryFor('CASH', 'USD', 'CDF')).toEqual({ account: '5712', journal: 'CA' });
    expect(treasuryFor('MOBILE_MONEY', 'CDF', 'CDF')).toEqual({ account: '552', journal: 'MM' });
    expect(treasuryFor('BANK_TRANSFER', 'USD', 'CDF')).toEqual({ account: '5211', journal: 'BQ' });
    expect(treasuryFor('CARD', 'CDF', 'CDF')).toEqual({ account: '5211', journal: 'BQ' });
    expect(treasuryFor('OTHER', 'CDF', 'CDF')).toEqual({ account: '513', journal: 'OD' });
  });

  it('période précédente de même durée', () => {
    expect(previousPeriod('2026-11-01', '2026-11-30')).toEqual({ from: '2026-10-02', to: '2026-10-31' });
    expect(previousPeriod('2026-12-02', '2026-12-02')).toEqual({ from: '2026-12-01', to: '2026-12-01' });
    expect(previousPeriod('2026-01-01', '2026-03-31')).toEqual({ from: '2025-10-03', to: '2025-12-31' });
  });

  it('une écriture manuelle doit être équilibrée, chaque ligne au débit ou au crédit', () => {
    const a = '7d3c1f0e-6a2b-4c1d-9e8f-0a1b2c3d4e5f';
    const b = '1d3c1f0e-6a2b-4c1d-9e8f-0a1b2c3d4e5f';
    const base = { journalCode: 'OD', entryDate: '2026-12-01', label: 'Salaires' };
    expect(manualEntrySchema.safeParse({ ...base, lines: [{ accountId: a, debit: '100', credit: '' }, { accountId: b, debit: '', credit: '100' }] }).success).toBe(true);
    expect(manualEntrySchema.safeParse({ ...base, lines: [{ accountId: a, debit: '100', credit: '' }, { accountId: b, debit: '', credit: '99,99' }] }).success).toBe(false);
    expect(manualEntrySchema.safeParse({ ...base, lines: [{ accountId: a, debit: '100', credit: '100' }, { accountId: b, debit: '', credit: '0' }] }).success).toBe(false);
    expect(manualEntrySchema.safeParse({ ...base, lines: [{ accountId: a, debit: '100', credit: '' }] }).success).toBe(false);
  });
});
