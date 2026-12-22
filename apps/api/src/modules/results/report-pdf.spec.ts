import { analysisDates } from './report-pdf';

const at = (iso: string | null) => ({ enteredAt: iso ? new Date(iso) : null });

describe('Date d’analyse du bon de résultats', () => {
  it('même jour : date dans l’en-tête seulement', () => {
    expect(analysisDates([[at('2026-12-21T08:00:00Z'), at('2026-12-21T10:00:00Z')], [at('2026-12-21T15:00:00Z')]], 'Africa/Kinshasa')).toEqual({ header: '21/12/2026', perExam: [null, null] });
  });

  it('jours différents : période dans l’en-tête et date de chaque examen', () => {
    expect(analysisDates([[at('2026-12-22T08:00:00Z')], [at('2026-12-20T08:00:00Z')]], 'Africa/Kinshasa')).toEqual({
      header: 'du 20/12/2026 au 22/12/2026',
      perExam: ['22/12/2026', '20/12/2026'],
    });
  });

  it('jour du laboratoire (23 h 30 UTC = lendemain à Kinshasa), rien si aucune date', () => {
    expect(analysisDates([[at('2026-12-21T23:30:00Z')]], 'Africa/Kinshasa').header).toBe('22/12/2026');
    expect(analysisDates([[at(null)]], 'Africa/Kinshasa')).toEqual({ header: null, perExam: [null] });
  });
});
