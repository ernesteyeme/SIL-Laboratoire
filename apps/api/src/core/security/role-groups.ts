import type { Role } from '@lims/shared';

/**
 * Groupes de rôles réutilisés par les contrôleurs, pour garder la matrice des droits lisible.
 * Toute évolution ici doit être reportée dans la matrice du README et dans la navigation du frontend.
 */
export const ROLE_GROUPS = {
  /** Consultation des dossiers patients : tous les rôles qui traitent des demandes (pas la comptabilité). */
  PATIENT_READ: ['ADMIN', 'RECEPTION', 'CAISSE', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'],
  /** Recherche et consultation des patients, prescripteurs et demandes, sans leurs résultats (data clerk : ses services). */
  ORDER_READ: ['ADMIN', 'RECEPTION', 'CAISSE', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE', 'DATA_CLERK'],
  /** Création et modification des patients, ajout d'un prescripteur, création d'une demande (data clerk : charge virale et PCR-DNA seulement). */
  ORDER_ENTRY: ['ADMIN', 'RECEPTION', 'DATA_CLERK'],
  /** Fiche complémentaire d'un examen, dans ses services. */
  COMPLEMENTARY_FORM: ['TECHNICIEN', 'BIOLOGISTE', 'DATA_CLERK'],
  /** Prescripteurs : modification ; demandes : annulation. */
  REGISTRATION_WRITE: ['ADMIN', 'RECEPTION'],
  /** Création d'un examen au catalogue (la réception ; pas les services d'analyse). */
  CATALOG_EXAM_CREATE: ['ADMIN', 'RECEPTION'],
  /** Modification d'un examen (libellés, délai, activation après revue du paramétrage ; le tarif reste réservé à l'ADMIN). */
  CATALOG_EXAM_EDIT: ['ADMIN', 'RECEPTION', 'BIOLOGISTE'],
  /** Paramètres et valeurs de référence d'un examen (les services d'analyse ; pas la réception). */
  CATALOG_PARAMETER_WRITE: ['ADMIN', 'TECHNICIEN', 'BIOLOGISTE'],
  /** Prélèvement des échantillons (préleveurs). */
  SAMPLE_COLLECT: ['ADMIN', 'RECEPTION', 'TECHNICIEN', 'BIOLOGISTE', 'DATA_CLERK'],
  /** Réception des échantillons au laboratoire et non-conformités pré-analytiques. */
  SAMPLE_RECEIVE: ['ADMIN', 'TECHNICIEN', 'BIOLOGISTE'],
  /** Demande de nouveau prélèvement après refus. */
  SAMPLE_RECOLLECT: ['ADMIN', 'RECEPTION', 'TECHNICIEN', 'BIOLOGISTE'],
  /** Consultation des factures, paiements et sessions de caisse. */
  BILLING_READ: ['ADMIN', 'RECEPTION', 'CAISSE', 'COMPTABLE'],
  /** Encaissement, remises, sessions de caisse (la caisse est intégrée à la réception). */
  CASHIER: ['ADMIN', 'RECEPTION', 'CAISSE'],
  /**
   * Impression des résultats (PDF) : personnel du service qui a réalisé l'examen (ses services seulement)
   * et réception (toute la demande).
   */
  RESULTS_PRINT: ['RECEPTION', 'TECHNICIEN', 'BIOLOGISTE'],
  /** Saisie et validation des résultats (étape unique), corrections, communication des valeurs critiques. */
  ANALYSIS: ['TECHNICIEN', 'BIOLOGISTE'],
  /** Collaboration médecin : consultation des rétrocessions, relevés et versements. */
  COMMISSION_READ: ['ADMIN', 'RECEPTION', 'CAISSE', 'COMPTABLE'],
  /** Enregistrement d'un versement de rétrocession (les espèces exigent une session de caisse ouverte). */
  COMMISSION_PAYOUT: ['ADMIN', 'CAISSE', 'COMPTABLE'],
  /** Taux de rétrocession (par défaut et par prescripteur). */
  COMMISSION_RATE_WRITE: ['ADMIN', 'RECEPTION', 'COMPTABLE'],
  /** Finance : opérations de caisse (dépenses, recettes diverses, mouvements de fonds) et journal de caisse. */
  FINANCE_CASH: ['ADMIN', 'CAISSE', 'COMPTABLE'],
  /** Comptabilité : écritures, grand livre, balance, états financiers, rapport financier. */
  ACCOUNTING_READ: ['ADMIN', 'COMPTABLE'],
  /** Plan comptable, rubriques de caisse, écritures manuelles, clôture des périodes. */
  ACCOUNTING_WRITE: ['ADMIN', 'COMPTABLE'],
  /** Paie et primes : agents, barèmes, calcul mensuel, clôture, bulletins et journal de la paie. */
  PAYROLL: ['ADMIN', 'COMPTABLE', 'DIRECTION'],
  /** Saisie du cours du jour USD/CDF. */
  EXCHANGE_RATE_WRITE: ['ADMIN', 'RECEPTION', 'COMPTABLE'],
  /** Consultation du contrôle qualité interne (séries, graphiques de Levey-Jennings). */
  QC_READ: ['ADMIN', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'],
  /** Lots de contrôle et valeurs cibles. */
  QC_CONFIG: ['ADMIN', 'BIOLOGISTE', 'QUALITE'],
  /** Action corrective après un CIQ rejeté. */
  QC_CORRECTIVE: ['TECHNICIEN', 'BIOLOGISTE', 'QUALITE'],
  /** Exclusion d'une série des statistiques (supervision). */
  QC_EXCLUDE: ['BIOLOGISTE', 'QUALITE'],
  /** Consultation de toutes les fiches de non-conformité (les autres rôles ne voient que les leurs). */
  QUALITY_READ_ALL: ['ADMIN', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'],
  /** Analyse des causes et plan d'action d'une non-conformité. */
  QUALITY_MANAGE: ['ADMIN', 'BIOLOGISTE', 'QUALITE'],
  /** Clôture (vérification d'efficacité) ou annulation d'une non-conformité. */
  QUALITY_CLOSE: ['QUALITE'],
  /** Rapports et statistiques par service (techniciens et biologistes : leurs services seulement). */
  STATISTICS: ['ADMIN', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'],
  /** Activité de la réception : demandes, échantillons, examens demandés (tous services, sans résultats). */
  RECEPTION_STATISTICS: ['ADMIN', 'RECEPTION', 'QUALITE'],
  /** Tableau de bord des indicateurs qualité. */
  INDICATORS: ['ADMIN', 'BIOLOGISTE', 'QUALITE'],
  /** Consultation des automates, des messages reçus et de la file à traiter. */
  INSTRUMENT_READ: ['ADMIN', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE'],
  /** Déclaration des automates, correspondances des codes tests et des contrôles. */
  INSTRUMENT_CONFIG: ['ADMIN', 'BIOLOGISTE'],
  /** Import de fichier et décisions sur les résultats reçus (accepter, relancer, écarter). */
  INSTRUMENT_OPERATE: ['TECHNICIEN', 'BIOLOGISTE'],
  /** Émission ou renouvellement de la clé d'API d'un connecteur. */
  INSTRUMENT_KEY: ['ADMIN'],
  /** Consultation des connexions DHIS2/VLSM, des correspondances, des aperçus et du journal des échanges. */
  INTEROP_READ: ['ADMIN', 'BIOLOGISTE', 'QUALITE'],
  /** Déclaration des connexions (adresses, comptes, secrets) et test de connexion. */
  INTEROP_CONFIG: ['ADMIN'],
  /** Correspondances paramètres → éléments de données DHIS2 / tests VLSM. */
  INTEROP_MAPPING: ['ADMIN', 'BIOLOGISTE', 'QUALITE'],
  /** Simulation et envoi des rapports DHIS2, envoi des résultats à VLSM. */
  INTEROP_SEND: ['BIOLOGISTE', 'QUALITE'],
} as const satisfies Record<string, readonly Role[]>;

export type RoleTuple = [Role, ...Role[]];

/** Conversion pour le décorateur @Roles(...). */
export function rolesOf(group: readonly Role[]): RoleTuple {
  return [...group] as RoleTuple;
}
