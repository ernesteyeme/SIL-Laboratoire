import { exactCodeFirst, patientCodeWhere } from './patient-search';

describe('Recherche par code patient', () => {
  it('cherche le code complet ou partiel, sans tenir compte des majuscules', () => {
    expect(patientCodeWhere(' pat-000123 ')).toEqual({ code: { contains: 'pat-000123', mode: 'insensitive' } });
    expect(patientCodeWhere('123')).toEqual({ code: { contains: '123', mode: 'insensitive' } });
  });

  it('un seul caractère ne cherche que le code exact', () => {
    expect(patientCodeWhere('7')).toEqual({ code: { equals: '7' } });
  });

  it('met en tête le dossier dont le code correspond exactement', () => {
    const rows = [{ code: 'PAT-001230' }, { code: 'PAT-000123' }, { code: 'PAT-012300' }];
    expect(exactCodeFirst(rows, 'pat-000123').map((r) => r.code)).toEqual(['PAT-000123', 'PAT-001230', 'PAT-012300']);
    expect(exactCodeFirst(rows, '123')).toBe(rows);
  });
});
