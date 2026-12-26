import { antibiogramSummary, interpretationLabel, normalizeMic, saveAntibiogramSchema } from '@lims/shared';

const ID = '3f0c8a52-0d4e-4c39-9a55-0f6a3e8b1c11';
const isolate = (over: Record<string, unknown> = {}) => ({ germ: 'Escherichia coli', standard: 'EUCAST', lines: [{ antibioticId: ID, interpretation: 'R' }], ...over });
const parse = (i: unknown) => saveAntibiogramSchema.safeParse({ baseIds: [], isolates: [i] });

describe('Antibiogramme', () => {
  it('CMI : signes et virgule uniformisés, texte refusé', () => {
    expect(normalizeMic('<=0.25')).toBe('≤0,25');
    expect(normalizeMic('> 32')).toBe('>32');
    expect(normalizeMic('0,5')).toBe('0,5');
    expect(normalizeMic('sensible')).toBeNull();
    expect(normalizeMic('5-10')).toBeNull();
  });

  it('« I » dépend du référentiel', () => {
    expect(interpretationLabel('I', 'EUCAST')).toBe('Sensible à forte posologie');
    expect(interpretationLabel('I', 'CLSI')).toBe('Intermédiaire');
  });

  it('exige germe, référentiel, interprétation et au moins un antibiotique', () => {
    expect(parse(isolate()).success).toBe(true);
    expect(parse(isolate({ germ: ' ' })).success).toBe(false);
    expect(parse(isolate({ standard: undefined })).success).toBe(false);
    expect(parse(isolate({ lines: [] })).success).toBe(false);
    expect(parse(isolate({ lines: [{ antibioticId: ID, diameter: 12 }] })).success).toBe(false);
  });

  it('refuse un antibiotique en double et un diamètre hors limites', () => {
    const line = { antibioticId: ID, interpretation: 'S' };
    expect(parse(isolate({ lines: [line, line] })).success).toBe(false);
    expect(parse(isolate({ lines: [{ ...line, diameter: 120 }] })).success).toBe(false);
  });

  it('résumé pour la validation groupée', () => {
    expect(antibiogramSummary({ germ: 'E. coli', lines: [{ name: 'Ampicilline', interpretation: 'R' }, { name: 'Imipénème', interpretation: 'S' }] })).toBe('E. coli — S : Imipénème · R : Ampicilline');
  });
});
