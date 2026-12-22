import { checkComplementaryForm, COMPLEMENTARY_FORM_KINDS, complementaryFormFields, complementaryFormStatus, formatFormValue, missingFormFields } from '@lims/shared';

const TODAY = '2026-12-22';
const vl = (input: Record<string, unknown>, sex: 'FEMALE' | 'MALE' = 'FEMALE') => checkComplementaryForm('VL', input, sex, TODAY);
const eid = (input: Record<string, unknown>) => checkComplementaryForm('EID', input, 'MALE', TODAY);

describe('Fiches complémentaires (bons LNRS)', () => {
  it('chaque champ a une clé unique et des choix distincts', () => {
    for (const kind of COMPLEMENTARY_FORM_KINDS) {
      const fields = complementaryFormFields(kind);
      expect(new Set(fields.map((f) => f.key)).size).toBe(fields.length);
      for (const f of fields.filter((x) => x.options)) expect(new Set(f.options!.map((o) => o.value)).size).toBe(f.options!.length);
    }
  });

  it('retire les réponses vides ou sans objet et convertit les nombres', () => {
    const { data, errors } = vl({ regime: 'L1 TDF/3TC/DTG', regimeAutre: 'ancien texte', changementRegime: 'NON', motifChangement: 'x', numeroCv: '3', derniereCv: '< 1 000', temperature: '-20,5', partenaire: '  ' });
    expect(errors).toEqual([]);
    expect(data).toEqual({ regime: 'L1 TDF/3TC/DTG', changementRegime: 'NON', numeroCv: 3, derniereCv: '<1000', temperature: -20.5 });
  });

  it('questions sur la grossesse : pas pour un homme ; trimestre seulement si enceinte', () => {
    expect(vl({ enceinte: 'OUI', trimestre: '2' }, 'MALE').data).toEqual({});
    expect(vl({ enceinte: 'OUI', trimestre: '2' }).data).toEqual({ enceinte: 'OUI', trimestre: '2' });
    expect(vl({ enceinte: 'NON', trimestre: '2' }).data).toEqual({ enceinte: 'NON' });
  });

  it('refuse un choix inconnu, une date future ou invalide, un nombre hors limites, un champ inconnu', () => {
    const paths = vl({ motif: 'XX', dateDebutArv: '2026-12-23', dateDerniereCv: '2026-02-30', numeroCv: '1.5', departLabo: '2026-12-22T25:00', intrus: 'a' }).errors.map((e) => e.path);
    expect(paths.sort()).toEqual(['dateDebutArv', 'dateDerniereCv', 'departLabo', 'intrus', 'motif', 'numeroCv']);
  });

  it('« Rien » et « Inconnu » ne se combinent pas avec un autre choix', () => {
    expect(eid({ mereArv: ['RIEN', 'GROSSESSE'] }).errors).toHaveLength(1);
    expect(eid({ mereArv: ['ACCOUCHEMENT', 'GROSSESSE'] }).data.mereArv).toEqual(['GROSSESSE', 'ACCOUCHEMENT']);
  });

  it('statut : non renseignée, à compléter, complète', () => {
    expect(complementaryFormStatus('VL', {}, 'MALE')).toBe('EMPTY');
    const partial = { regime: 'L1 TDF/3TC/DTG', changementRegime: 'NON', motif: 'ROUTINE', partenaire: 'PATH', dateDebutArv: '2020-01-01' };
    expect(missingFormFields('VL', partial, 'MALE').map((f) => f.key)).toEqual(['departLabo']);
    expect(complementaryFormStatus('VL', partial, 'MALE')).toBe('INCOMPLETE');
    expect(complementaryFormStatus('VL', { ...partial, departLabo: '2026-12-20T08:00' }, 'MALE')).toBe('COMPLETE');
    expect(missingFormFields('VL', { ...partial, departLabo: '2026-12-20T08:00' }, 'FEMALE').map((f) => f.key)).toEqual(['allaitante', 'enceinte']);
  });

  it('valeurs lisibles à l’export', () => {
    const field = (kind: 'VL' | 'EID', key: string) => complementaryFormFields(kind).find((f) => f.key === key)!;
    expect(formatFormValue(field('EID', 'mereArv'), ['AVANT', 'ACCOUCHEMENT'])).toBe('Débutés avant la grossesse, Débutés pendant l’accouchement');
    expect(formatFormValue(field('VL', 'departLabo'), '2026-12-20T08:05')).toBe('20/12/2026 08:05');
    expect(formatFormValue(field('VL', 'numeroCv'), 3)).toBe(3);
    expect(formatFormValue(field('VL', 'motif'), undefined)).toBeNull();
  });
});
