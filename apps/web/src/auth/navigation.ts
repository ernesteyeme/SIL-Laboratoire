import { APP_MODULE_INFO, hasModule, type AppModule, type Role } from '@lims/shared';
import {
  Activity,
  BarChart3,
  BookOpenCheck,
  Banknote,
  Cable,
  ClipboardList,
  TestTubes,
  Wallet,
  Landmark,
  GraduationCap,
  LayoutDashboard,
  Network,
  Microscope,
  ScrollText,
  ShieldAlert,
  Settings,
  Stethoscope,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Module de l'application (menu filtré par rôles et par modules attribués au compte) ; absent = tout utilisateur connecté. */
  module?: AppModule;
  /** Rôles autorisés (déduits du module) ; absent = tout utilisateur connecté. */
  roles?: Role[];
  description: string;
  group: 'main' | 'activity' | 'quality' | 'referentials' | 'admin';
}

/** Mêmes groupes que ROLE_GROUPS côté API (apps/api/src/core/security/role-groups.ts). */
export const PATIENT_READ_ROLES: Role[] = ['ADMIN', 'RECEPTION', 'CAISSE', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'];
/** Patients et demandes : consultation et saisie, data clerk compris (charge virale et PCR-DNA de ses services). */
export const ORDER_READ_ROLES: Role[] = [...PATIENT_READ_ROLES, 'DATA_CLERK'];
export const ORDER_ENTRY_ROLES: Role[] = ['ADMIN', 'RECEPTION', 'DATA_CLERK'];
export const REGISTRATION_WRITE_ROLES: Role[] = ['ADMIN', 'RECEPTION'];
/** Catalogue : création d'un examen (réception), modification d'un examen, paramètres et valeurs de référence (services d'analyse). */
export const CATALOG_EXAM_CREATE_ROLES: Role[] = ['ADMIN', 'RECEPTION'];
export const CATALOG_EXAM_EDIT_ROLES: Role[] = ['ADMIN', 'RECEPTION', 'BIOLOGISTE'];
export const CATALOG_PARAMETER_WRITE_ROLES: Role[] = ['ADMIN', 'TECHNICIEN', 'BIOLOGISTE'];
export const SAMPLE_COLLECT_ROLES: Role[] = ['ADMIN', 'RECEPTION', 'TECHNICIEN', 'BIOLOGISTE', 'DATA_CLERK'];
export const SAMPLE_RECEIVE_ROLES: Role[] = ['ADMIN', 'TECHNICIEN', 'BIOLOGISTE'];
export const SAMPLE_RECOLLECT_ROLES: Role[] = ['ADMIN', 'RECEPTION', 'TECHNICIEN', 'BIOLOGISTE'];
export const DEROGATION_ROLES: Role[] = ['ADMIN', 'BIOLOGISTE'];
export const BILLING_READ_ROLES: Role[] = ['ADMIN', 'RECEPTION', 'CAISSE', 'COMPTABLE'];
/** Encaissement : la caisse est intégrée à la réception. */
export const CASHIER_ROLES: Role[] = ['ADMIN', 'RECEPTION', 'CAISSE'];
export const EXCHANGE_RATE_WRITE_ROLES: Role[] = ['ADMIN', 'RECEPTION', 'COMPTABLE'];
/** Collaboration médecin (rétrocessions) : consultation, versements, taux. */
export const COMMISSION_READ_ROLES: Role[] = ['ADMIN', 'RECEPTION', 'CAISSE', 'COMPTABLE'];
export const COMMISSION_PAYOUT_ROLES: Role[] = ['ADMIN', 'CAISSE', 'COMPTABLE'];
export const COMMISSION_RATE_ROLES: Role[] = ['ADMIN', 'RECEPTION', 'COMPTABLE'];
export const COMMISSION_CANCEL_ROLES: Role[] = ['ADMIN'];
/** Finance : opérations de caisse et journal de caisse ; comptabilité : écritures, états, paramétrage. */
export const FINANCE_CASH_ROLES: Role[] = ['ADMIN', 'CAISSE', 'COMPTABLE'];
export const ACCOUNTING_READ_ROLES: Role[] = ['ADMIN', 'COMPTABLE'];
export const ACCOUNTING_WRITE_ROLES: Role[] = ['ADMIN', 'COMPTABLE'];
/** Paie et primes des agents. */
export const PAYROLL_ROLES: Role[] = ['ADMIN', 'COMPTABLE', 'DIRECTION'];
/** Saisie et validation des résultats (étape unique), corrections, communication des valeurs critiques. */
export const ANALYSIS_ROLES: Role[] = ['TECHNICIEN', 'BIOLOGISTE'];
export const QC_READ_ROLES: Role[] = ['ADMIN', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'];
export const QC_CONFIG_ROLES: Role[] = ['ADMIN', 'BIOLOGISTE', 'QUALITE'];
export const QC_CORRECTIVE_ROLES: Role[] = ['TECHNICIEN', 'BIOLOGISTE', 'QUALITE'];
export const QC_EXCLUDE_ROLES: Role[] = ['BIOLOGISTE', 'QUALITE'];
export const QUALITY_READ_ALL_ROLES: Role[] = ['ADMIN', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'];
export const QUALITY_MANAGE_ROLES: Role[] = ['ADMIN', 'BIOLOGISTE', 'QUALITE'];
export const QUALITY_CLOSE_ROLES: Role[] = ['QUALITE'];
export const INDICATORS_ROLES: Role[] = ['ADMIN', 'BIOLOGISTE', 'QUALITE'];
/** Rapports et statistiques par service (techniciens et biologistes : leurs services). */
export const STATISTICS_ROLES: Role[] = ['ADMIN', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'];
/** Activité de la réception : demandes, échantillons, examens demandés (tous services, sans résultats). */
export const RECEPTION_STATISTICS_ROLES: Role[] = ['ADMIN', 'RECEPTION', 'QUALITE'];
/** Page « Rapports et statistiques » : l'un ou l'autre des rapports. */
export const STATISTICS_PAGE_ROLES: Role[] = ['ADMIN', 'RECEPTION', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'];
export const INSTRUMENT_READ_ROLES: Role[] = ['ADMIN', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'];
export const INSTRUMENT_CONFIG_ROLES: Role[] = ['ADMIN', 'BIOLOGISTE'];
export const INSTRUMENT_OPERATE_ROLES: Role[] = ['TECHNICIEN', 'BIOLOGISTE'];
export const INSTRUMENT_KEY_ROLES: Role[] = ['ADMIN'];
export const INTEROP_READ_ROLES: Role[] = ['ADMIN', 'BIOLOGISTE', 'QUALITE'];
export const INTEROP_CONFIG_ROLES: Role[] = ['ADMIN'];
export const INTEROP_MAPPING_ROLES: Role[] = ['ADMIN', 'BIOLOGISTE', 'QUALITE'];
export const INTEROP_SEND_ROLES: Role[] = ['BIOLOGISTE', 'QUALITE'];

/**
 * Source unique des écrans et des rôles qui y ont accès.
 * Les mêmes rôles sont vérifiés côté API : le frontend ne fait que masquer.
 */
const NAV_DEFINITIONS: Omit<NavItem, 'roles'>[] = [
  { to: '/', label: 'Tableau de bord', icon: LayoutDashboard, description: 'Vue d’ensemble', group: 'main' },
  { to: '/formation', label: 'Formation', icon: GraduationCap, description: 'Leçons de votre métier, quiz et habilitation', group: 'main' },
  {
    to: '/demandes',
    module: 'demandes',
    label: 'Demandes',
    icon: ClipboardList,
    description: 'Enregistrement et suivi des demandes',
    group: 'activity',
  },
  {
    to: '/echantillons',
    module: 'echantillons',
    label: 'Échantillons',
    icon: TestTubes,
    description: 'Prélèvement, réception, non-conformités',
    group: 'activity',
  },
  {
    to: '/paillasses',
    module: 'paillasses',
    label: 'Paillasses',
    icon: Microscope,
    description: 'Saisie et validation des résultats',
    group: 'activity',
  },
  {
    to: '/automates',
    module: 'automates',
    label: 'Automates',
    icon: Cable,
    description: 'Résultats reçus des analyseurs, connecteurs',
    group: 'activity',
  },
  {
    to: '/caisse',
    module: 'caisse',
    label: 'Caisse',
    icon: Wallet,
    description: 'Encaissements et sessions de caisse',
    group: 'activity',
  },
  {
    to: '/finance',
    module: 'finance',
    label: 'Finance et comptabilité',
    icon: Landmark,
    description: 'Dépenses, journal de caisse, rapport financier, états comptables',
    group: 'activity',
  },
  {
    to: '/paie',
    module: 'paie',
    label: 'Paie et primes',
    icon: Banknote,
    description: 'Agents, primes du mois, avances, bulletins',
    group: 'activity',
  },
  {
    to: '/qualite/ciq',
    module: 'ciq',
    label: 'Contrôle qualité',
    icon: Activity,
    description: 'CIQ, règles de Westgard, Levey-Jennings',
    group: 'quality',
  },
  {
    to: '/qualite/non-conformites',
    module: 'non-conformites',
    label: 'Non-conformités',
    icon: ShieldAlert,
    description: 'Déclaration, actions correctives',
    group: 'quality',
  },
  {
    to: '/qualite/indicateurs',
    module: 'indicateurs',
    label: 'Indicateurs',
    icon: BarChart3,
    description: 'Délais de rendu, rejets, CIQ',
    group: 'quality',
  },
  {
    to: '/statistiques',
    module: 'statistiques',
    label: 'Rapports et statistiques',
    icon: BarChart3,
    description: 'Activité de la réception, résultats, délais et registre de chaque service',
    group: 'quality',
  },
  {
    to: '/patients',
    module: 'patients',
    label: 'Patients',
    icon: UserRound,
    description: 'Dossiers et identification',
    group: 'referentials',
  },
  {
    to: '/prescripteurs',
    module: 'prescripteurs',
    label: 'Prescripteurs',
    icon: Stethoscope,
    description: 'Médecins et structures',
    group: 'referentials',
  },
  {
    to: '/catalogue',
    module: 'catalogue',
    label: 'Catalogue',
    icon: BookOpenCheck,
    description: 'Examens, tarifs, valeurs de référence',
    group: 'referentials',
  },
  {
    to: '/interoperabilite',
    module: 'interoperabilite',
    label: 'Interopérabilité',
    icon: Network,
    description: 'Rapports DHIS2, résultats CV/EID vers VLSM, OpenHIM',
    group: 'quality',
  },
  {
    to: '/utilisateurs',
    module: 'utilisateurs',
    label: 'Utilisateurs',
    icon: Users,
    description: 'Comptes, rôles et accès',
    group: 'admin',
  },
  {
    to: '/audit',
    module: 'audit',
    label: 'Piste d’audit',
    icon: ScrollText,
    description: 'Traçabilité et intégrité',
    group: 'admin',
  },
  {
    to: '/parametres',
    module: 'parametres',
    label: 'Paramètres',
    icon: Settings,
    description: 'Identité du laboratoire',
    group: 'admin',
  },
];

/** Rôles de chaque entrée : ceux du module (source unique : APP_MODULE_INFO dans @lims/shared). */
export const NAV_ITEMS: NavItem[] = NAV_DEFINITIONS.map((item) => (item.module ? { ...item, roles: APP_MODULE_INFO[item.module].roles } : item));

export const NAV_GROUP_LABELS: Record<NavItem['group'], string | null> = {
  main: null,
  activity: 'Activité',
  quality: 'Qualité',
  referentials: 'Référentiels',
  admin: 'Administration',
};

/** Entrée visible : module attribué au compte (rôles ∩ sélection de l'administrateur), ou entrée commune. */
export function canAccess(item: Pick<NavItem, 'roles' | 'module'>, userRoles: Role[], userModules: string[] | null = null): boolean {
  if (item.module) return hasModule(userRoles, userModules, item.module);
  return !item.roles || item.roles.some((r) => userRoles.includes(r));
}
