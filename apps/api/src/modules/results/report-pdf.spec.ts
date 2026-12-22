import { lastAnalysisDate } from './report-pdf';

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
