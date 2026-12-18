import { healthZonesOf } from './settings.service';

describe('Zones de santé des paramètres', () => {
  it('garde les provinces connues et les zones non vides', () => {
    const s = { healthZoneOptions: { Kinshasa: ['Bumbu', '', 'Kalamu I'], 'Nord-Kivu': [], Atlantide: ['X'], Ituri: 'pas une liste' } };
    expect(healthZonesOf(s as never)).toEqual({ Kinshasa: ['Bumbu', 'Kalamu I'] });
  });

  it('accepte des paramètres absents ou mal formés', () => {
    expect(healthZonesOf(null)).toEqual({});
    expect(healthZonesOf({ healthZoneOptions: [] } as never)).toEqual({});
  });
});
