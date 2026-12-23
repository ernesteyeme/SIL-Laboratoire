import { canSeePrices, effectiveModules, hasModule, modulesForRoles, RESULTS_PRINT_ROLES } from '@lims/shared';

describe('modules visibles', () => {
  it('par défaut : tous les modules permis par les rôles', () => {
    expect(modulesForRoles(['CAISSE'])).toEqual(['demandes', 'caisse', 'finance', 'patients', 'prescripteurs']);
    expect(modulesForRoles(['COMPTABLE'])).toEqual(['caisse', 'finance', 'paie']);
    expect(modulesForRoles(['DIRECTION'])).toEqual(['paie']);
    expect(modulesForRoles(['DATA_CLERK'])).toEqual(['demandes', 'patients']);
    expect(effectiveModules(['RECEPTION'], null)).toContain('catalogue');
  });

  it('catalogue et non-conformités ne sont plus proposés à la caisse ni à la comptabilité', () => {
    for (const role of ['CAISSE', 'COMPTABLE'] as const) {
      expect(modulesForRoles([role])).not.toContain('catalogue');
      expect(modulesForRoles([role])).not.toContain('non-conformites');
    }
  });

  it('sélection de l’administrateur : intersection avec les rôles', () => {
    expect(effectiveModules(['CAISSE'], ['caisse', 'audit'])).toEqual(['caisse']);
    expect(hasModule(['CAISSE'], ['caisse'], 'finance')).toBe(false);
    expect(hasModule(['CAISSE', 'COMPTABLE'], ['finance'], 'finance')).toBe(true);
  });

  it('un administrateur garde toujours la gestion des utilisateurs', () => {
    expect(effectiveModules(['ADMIN'], ['caisse'])).toEqual(['caisse', 'utilisateurs']);
  });
});

describe('tarifs et impression des résultats (v1.18.0)', () => {
  it('les services d’analyse et la qualité ne voient pas les tarifs ; réception, caisse, comptabilité et administration oui', () => {
    expect(canSeePrices(['TECHNICIEN'])).toBe(false);
    expect(canSeePrices(['BIOLOGISTE'])).toBe(false);
    expect(canSeePrices(['QUALITE'])).toBe(false);
    expect(canSeePrices(['DATA_CLERK'])).toBe(false);
    for (const r of ['ADMIN', 'RECEPTION', 'CAISSE', 'COMPTABLE'] as const) expect(canSeePrices([r])).toBe(true);
    expect(canSeePrices(['TECHNICIEN', 'CAISSE'])).toBe(true);
  });

  it('l’impression des résultats est réservée à la réception et au personnel des services', () => {
    expect([...RESULTS_PRINT_ROLES].sort()).toEqual(['BIOLOGISTE', 'RECEPTION', 'TECHNICIEN']);
  });
});
