import { effectiveModules, hasModule, modulesForRoles } from '@lims/shared';

describe('modules visibles', () => {
  it('par défaut : tous les modules permis par les rôles', () => {
    expect(modulesForRoles(['CAISSE'])).toEqual(['demandes', 'caisse', 'finance', 'patients', 'prescripteurs']);
    expect(modulesForRoles(['COMPTABLE'])).toEqual(['caisse', 'finance']);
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
