import { lastAnalysisDate } from './report-pdf';
import { molecularInfo } from './reports.service';

const at = (iso: string | null) => ({ enteredAt: iso ? new Date(iso) : null });

describe('Date d’analyse du bon de résultats', () => {
  it('jours différents : date de la dernière analyse', () => {
    expect(lastAnalysisDate([at('2026-12-22T08:00:00Z'), at(null), at('2026-12-20T08:00:00Z')], 'Africa/Kinshasa')).toBe('22/12/2026');
  });

  it('jour du laboratoire (23 h 30 UTC = lendemain à Kinshasa), rien si aucune date', () => {
    expect(lastAnalysisDate([at('2026-12-21T23:30:00Z')], 'Africa/Kinshasa')).toBe('22/12/2026');
    expect(lastAnalysisDate([at(null)], 'Africa/Kinshasa')).toBeNull();
  });
});

describe('Bon de charge virale et de PCR-DNA', () => {
  const patient = { province: 'Kinshasa', healthZone: 'Gombe' };
  it('partenaire de la fiche, province et zone de santé du patient', () => {
    const vl = { exam: { complementaryForm: 'VL' }, complementaryForm: { data: { partenaire: ' PATH ', motif: 'ROUTINE' } } };
    expect(molecularInfo([vl], patient)).toEqual({ partner: 'PATH', province: 'Kinshasa', healthZone: 'Gombe' });
  });
  it('fiche non remplie : partenaire vide ; autres examens : bon habituel', () => {
    expect(molecularInfo([{ exam: { complementaryForm: 'EID' }, complementaryForm: null }], patient)?.partner).toBeNull();
    expect(molecularInfo([{ exam: { complementaryForm: null }, complementaryForm: null }], patient)).toBeNull();
  });
});
