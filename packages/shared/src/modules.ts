import type { Role } from './enums';

/**
 * Modules de l'application (écrans du menu). Chaque compte voit les modules permis par ses rôles ;
 * l'administrateur peut en plus restreindre un compte à une partie de ces modules.
 */
export const APP_MODULES = [
  'demandes',
  'echantillons',
  'paillasses',
  'automates',
  'caisse',
  'finance',
  'paie',
  'ciq',
  'non-conformites',
  'indicateurs',
  'statistiques',
  'patients',
  'prescripteurs',
  'catalogue',
  'interoperabilite',
  'utilisateurs',
  'audit',
  'parametres',
] as const;
export type AppModule = (typeof APP_MODULES)[number];

export interface AppModuleInfo {
  label: string;
  /** Rôles qui peuvent recevoir ce module */
  roles: Role[];
}

const PATIENT_READ: Role[] = ['ADMIN', 'RECEPTION', 'CAISSE', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'];

export const APP_MODULE_INFO: Record<AppModule, AppModuleInfo> = {
  demandes: { label: 'Demandes', roles: [...PATIENT_READ, 'DATA_CLERK'] },
  echantillons: { label: 'Échantillons', roles: ['ADMIN', 'RECEPTION', 'TECHNICIEN', 'BIOLOGISTE'] },
  paillasses: { label: 'Paillasses (saisie et validation des résultats)', roles: ['TECHNICIEN', 'BIOLOGISTE'] },
  automates: { label: 'Automates', roles: ['ADMIN', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'] },
  caisse: { label: 'Caisse (encaissements, collaboration médecins)', roles: ['ADMIN', 'RECEPTION', 'CAISSE', 'COMPTABLE'] },
  finance: { label: 'Finance et comptabilité', roles: ['ADMIN', 'CAISSE', 'COMPTABLE'] },
  paie: { label: 'Paie et primes des agents', roles: ['ADMIN', 'COMPTABLE', 'DIRECTION'] },
  ciq: { label: 'Contrôle qualité (CIQ)', roles: ['ADMIN', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'] },
  'non-conformites': { label: 'Non-conformités', roles: ['ADMIN', 'RECEPTION', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'] },
  indicateurs: { label: 'Indicateurs qualité', roles: ['ADMIN', 'BIOLOGISTE', 'QUALITE'] },
  statistiques: { label: 'Rapports et statistiques (réception, services)', roles: ['ADMIN', 'RECEPTION', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'] },
  patients: { label: 'Patients', roles: [...PATIENT_READ, 'DATA_CLERK'] },
  prescripteurs: { label: 'Prescripteurs', roles: PATIENT_READ },
  catalogue: { label: 'Catalogue des examens', roles: ['ADMIN', 'RECEPTION', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'] },
  interoperabilite: { label: 'Interopérabilité (DHIS2, VLSM)', roles: ['ADMIN', 'BIOLOGISTE', 'QUALITE'] },
  utilisateurs: { label: 'Utilisateurs', roles: ['ADMIN'] },
  audit: { label: 'Piste d’audit', roles: ['ADMIN', 'QUALITE'] },
  parametres: { label: 'Paramètres du laboratoire', roles: ['ADMIN'] },
};

/** Modules qu'un compte peut recevoir compte tenu de ses rôles. */
export function modulesForRoles(roles: readonly Role[]): AppModule[] {
  return APP_MODULES.filter((m) => APP_MODULE_INFO[m].roles.some((r) => roles.includes(r)));
}

/** Modules non retirables d'un administrateur (pour ne jamais perdre l'accès à la gestion des comptes). */
export const ADMIN_LOCKED_MODULES: AppModule[] = ['utilisateurs'];

/**
 * Modules effectivement visibles : ceux des rôles, limités à la sélection du compte si elle existe
 * (`selection` null = tous les modules de ses rôles).
 */
export function effectiveModules(roles: readonly Role[], selection: readonly string[] | null | undefined): AppModule[] {
  const allowed = modulesForRoles(roles);
  if (!selection) return allowed;
  return allowed.filter((m) => selection.includes(m) || (roles.includes('ADMIN') && ADMIN_LOCKED_MODULES.includes(m)));
}

export function hasModule(roles: readonly Role[], selection: readonly string[] | null | undefined, module: AppModule): boolean {
  return effectiveModules(roles, selection).includes(module);
}
