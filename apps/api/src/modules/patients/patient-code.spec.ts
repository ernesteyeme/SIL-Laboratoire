import { formatPatientCode, patientCodePatternError, patientCodePeriod } from '@lims/shared';

const d = { year: '2026', month: '12', day: '02' };

describe('format du code patient', () => {
  it('produit le code selon le format', () => {
    expect(formatPatientCode('PAT-{NNNNNN}', 123, d)).toBe('PAT-000123');
    expect(formatPatientCode('KIN/{AAAA}/{NNNNN}', 42, d)).toBe('KIN/2026/00042');
    expect(formatPatientCode('{AA}{MM}{JJ}-{NNN}', 7, d)).toBe('261202-007');
    expect(formatPatientCode('lab-{NNNN}', 12345, d)).toBe('LAB-12345'); // le numéro déborde sans être tronqué
  });

  it('valide le format', () => {
    expect(patientCodePatternError('PAT-{NNNNNN}', 'NEVER')).toBeNull();
    expect(patientCodePatternError('PAT-', 'NEVER')).toMatch(/numéro d’ordre/);
    expect(patientCodePatternError('{NN}', 'NEVER')).toMatch(/3 à 10/);
    expect(patientCodePatternError('{NNN}-{NNN}', 'NEVER')).toMatch(/une fois/);
    expect(patientCodePatternError('PÂT-{NNNN}', 'NEVER')).toMatch(/sans accent/);
    expect(patientCodePatternError('X{SSSS}{NNNN}', 'NEVER')).toMatch(/Balise inconnue/);
    expect(patientCodePatternError('LABORATOIRE-CENTRAL-{NNNNNN}', 'NEVER')).toMatch(/20 caractères/);
  });

  it('une remise à zéro exige la date dans le code (unicité)', () => {
    expect(patientCodePatternError('PAT-{NNNNN}', 'YEARLY')).toMatch(/année/);
    expect(patientCodePatternError('PAT{AA}-{NNNNN}', 'YEARLY')).toBeNull();
    expect(patientCodePatternError('PAT{AA}-{NNNNN}', 'MONTHLY')).toMatch(/mois/);
    expect(patientCodePatternError('{AA}{MM}{JJ}{NNNN}', 'DAILY')).toBeNull();
  });

  it('période du compteur', () => {
    expect(patientCodePeriod('NEVER', d)).toBe('ALL');
    expect(patientCodePeriod('YEARLY', d)).toBe('2026');
    expect(patientCodePeriod('MONTHLY', d)).toBe('2026-12');
    expect(patientCodePeriod('DAILY', d)).toBe('2026-12-02');
  });
});
