import { positionCents } from './reports.service';

describe('soldes dans la devise du rapport', () => {
  it('garde les dollars détenus et convertit le reste au taux de clôture', () => {
    expect(positionCents('50.00', '0', 'CDF', 'USD', '2800')).toBe(5000);
    expect(positionCents('50.00', '28000.00', 'CDF', 'USD', '2800')).toBe(6000);
  });
  it('conserve le signe d’un solde créditeur', () => {
    expect(positionCents('0', '-28000.00', 'CDF', 'USD', '2800')).toBe(-1000);
  });
  it('base USD présentée en CDF', () => {
    expect(positionCents('0', '10.00', 'USD', 'CDF', '2800')).toBe(2_800_000);
  });
});
