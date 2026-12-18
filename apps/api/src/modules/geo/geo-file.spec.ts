import { cleanFacility, cleanGeoRows, cleanProvince, cleanZone, parseCsv } from './geo-file';

describe('Import du référentiel DHIS2 (province, zone de santé, ESS)', () => {
  it('reconnaît les provinces DHIS2 (préfixe, suffixe, accents, tirets)', () => {
    expect(cleanProvince('kn Kinshasa Province')).toBe('Kinshasa');
    expect(cleanProvince('bu Bas Uele Province')).toBe('Bas-Uele');
    expect(cleanProvince('eq Equateur Province')).toBe('Équateur');
    expect(cleanProvince('md Maindombe Province')).toBe('Mai-Ndombe');
    expect(cleanProvince('ke Kasai Oriental Province')).toBe('Kasaï-Oriental');
    expect(cleanProvince('Kongo-Central')).toBe('Kongo-Central');
    expect(cleanProvince('Katanga')).toBeNull();
  });

  it('nettoie les zones de santé et les ESS', () => {
    expect(cleanZone('kn Lemba Zone de Santé')).toBe('Lemba');
    expect(cleanZone('hl Malemba Nkulu Zone de Santé')).toBe('Malemba Nkulu');
    expect(cleanFacility('kn Temps de Dieu Centre de Santé')).toBe('Temps de Dieu Centre de Santé');
    expect(cleanFacility('tp Issi Poste de Santé ')).toBe('Issi Poste de Santé');
    expect(cleanFacility('kr Bilomba Hôpital Général de Référence')).toBe('Bilomba Hôpital Général de Référence');
  });

  it('écarte les lignes invalides et les doublons', () => {
    const r = cleanGeoRows([
      { line: 2, province: 'kn Kinshasa Province', zone: 'kn Lemba Zone de Santé', facility: 'kn Lemba Centre de Santé' },
      { line: 3, province: 'kn Kinshasa Province', zone: 'kn Lemba Zone de Santé', facility: 'kn Lemba Centre de Santé' },
      { line: 4, province: 'Atlantide', zone: 'X', facility: 'Y' },
      { line: 5, province: 'kn Kinshasa Province', zone: '', facility: 'Y' },
    ]);
    expect(r.valid).toEqual([{ line: 2, province: 'Kinshasa', zone: 'Lemba', facility: 'Lemba Centre de Santé' }]);
    expect(r.duplicates).toBe(1);
    expect(r.rejected.map((x) => x.reason)).toEqual(['Province inconnue', 'Zone de santé vide']);
  });

  it('lit un CSV avec séparateur point-virgule et guillemets', () => {
    expect(parseCsv('Province;Zone de Santé;ESS\r\n"kn Kinshasa Province";kn Lemba Zone de Santé;"kn ""Bon Berger"" CS"\r\n')).toEqual([
      ['Province', 'Zone de Santé', 'ESS'],
      ['kn Kinshasa Province', 'kn Lemba Zone de Santé', 'kn "Bon Berger" CS'],
    ]);
  });
});
