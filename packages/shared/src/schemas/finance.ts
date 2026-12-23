import { z } from 'zod';
import { isValidIsoDate } from '../clinical';
import { PAYMENT_METHODS, PAYMENT_METHODS_WITH_REFERENCE, type PaymentMethod } from '../enums';
import { moneySchema } from './catalog';
import { optionalText, paginationQuerySchema, reasonSchema } from './common';
import { isoDateSchema } from './patients';

// ---------------------------------------------------------------------------
// Référentiels comptables (SYSCOHADA révisé)
// ---------------------------------------------------------------------------

/** Comptes utilisés par la comptabilisation automatique (créés par la migration, non désactivables). */
export const SYSTEM_ACCOUNTS = {
  /** Caisse en devise de base */
  CASH_BASE: '5711',
  /** Caisse en devise secondaire (USD si la base est CDF) */
  CASH_SECONDARY: '5712',
  BANK: '5211',
  MOBILE_MONEY: '552',
  CHEQUES: '513',
  /** Prestations d'analyses (recettes encaissées) */
  REVENUE: '7061',
  COMMISSION_EXPENSE: '6322',
  COMMISSION_PAYABLE: '4671',
  /** Manquants de caisse */
  CASH_SHORTAGE: '658',
  /** Excédents de caisse */
  CASH_SURPLUS: '758',
} as const;

export const JOURNAL_CODES = ['CA', 'BQ', 'MM', 'OD', 'AN'] as const;
export type JournalCode = (typeof JOURNAL_CODES)[number];
export const JOURNAL_LABELS: Record<JournalCode, string> = {
  CA: 'Caisse',
  BQ: 'Banque',
  MM: 'Monnaie électronique',
  OD: 'Opérations diverses',
  AN: 'À-nouveaux',
};

/** Classes du plan SYSCOHADA. */
export const ACCOUNT_CLASS_LABELS: Record<number, string> = {
  1: 'Comptes de ressources durables',
  2: 'Comptes d’actif immobilisé',
  3: 'Comptes de stocks',
  4: 'Comptes de tiers',
  5: 'Comptes de trésorerie',
  6: 'Comptes de charges des activités ordinaires',
  7: 'Comptes de produits des activités ordinaires',
  8: 'Comptes des autres charges et des autres produits',
  9: 'Comptes des engagements hors bilan et comptabilité analytique',
};

/** Origine d'une écriture automatique. */
export const ENTRY_SOURCE_TYPES = [
  'PAYMENT',
  'PAYMENT_CANCEL',
  'COMMISSION',
  'COMMISSION_CANCEL',
  'PAYOUT',
  'PAYOUT_CANCEL',
  'CASH_OPERATION',
  'CASH_OPERATION_CANCEL',
  'SESSION_CLOSE',
  'MANUAL_REVERSAL',
] as const;
export type EntrySourceType = (typeof ENTRY_SOURCE_TYPES)[number];
export const ENTRY_SOURCE_LABELS: Record<EntrySourceType | 'MANUAL', string> = {
  PAYMENT: 'Encaissement',
  PAYMENT_CANCEL: 'Annulation d’encaissement',
  COMMISSION: 'Rétrocession due',
  COMMISSION_CANCEL: 'Annulation de rétrocession due',
  PAYOUT: 'Versement de rétrocession',
  PAYOUT_CANCEL: 'Annulation de versement',
  CASH_OPERATION: 'Opération de caisse',
  CASH_OPERATION_CANCEL: 'Annulation d’opération',
  SESSION_CLOSE: 'Écart de clôture de caisse',
  MANUAL_REVERSAL: 'Contre-passation',
  MANUAL: 'Écriture manuelle',
};

export const CASH_FLOW_DIRECTIONS = ['IN', 'OUT'] as const;
export type CashFlowDirection = (typeof CASH_FLOW_DIRECTIONS)[number];
export const CASH_FLOW_DIRECTION_LABELS: Record<CashFlowDirection, string> = { IN: 'Entrée', OUT: 'Sortie' };

export const CASH_OPERATION_STATUSES = ['RECORDED', 'CANCELLED'] as const;
export type CashOperationStatus = (typeof CASH_OPERATION_STATUSES)[number];

const accountNumber = z
  .string()
  .trim()
  .regex(/^[1-9][0-9]{1,11}$/, 'Numéro de compte invalide (2 à 12 chiffres, la classe 1 à 9 en premier).');

export const createAccountSchema = z.object({ number: accountNumber, label: z.string().trim().min(2).max(150) }).strict();
export type CreateAccountInput = z.infer<typeof createAccountSchema>;

export const updateAccountSchema = z
  .object({ label: z.string().trim().min(2).max(150).optional(), isActive: z.boolean().optional() })
  .strict()
  .refine((d) => d.label !== undefined || d.isActive !== undefined, 'Rien à modifier.');
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;

export const categorySchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_]{2,20}$/, 'Code : 2 à 20 lettres, chiffres ou _.'),
    label: z.string().trim().min(2).max(120),
    direction: z.enum(CASH_FLOW_DIRECTIONS),
    accountId: z.string().uuid('Choisissez le compte de contrepartie.'),
    isActive: z.boolean().default(true),
    sortOrder: z.coerce.number().int().min(0).max(9999).default(0),
  })
  .strict();
export type CategoryInput = z.infer<typeof categorySchema>;

// ---------------------------------------------------------------------------
// Opérations de caisse
// ---------------------------------------------------------------------------

const currencyCode = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Code devise invalide.');

export const createCashOperationSchema = z
  .object({
    requestKey: z.string().uuid(),
    direction: z.enum(CASH_FLOW_DIRECTIONS),
    categoryId: z.string().uuid('Choisissez une rubrique.'),
    amount: moneySchema.refine((v) => Number(v) > 0, 'Le montant doit être supérieur à zéro.'),
    currency: currencyCode.optional(),
    method: z.enum(PAYMENT_METHODS),
    reference: optionalText(100),
    counterparty: z.string().trim().min(2, 'Indiquez le bénéficiaire ou le remettant.').max(150),
    description: z.string().trim().min(3, 'Décrivez l’opération.').max(500),
    documentRef: optionalText(100),
  })
  .strict()
  .refine((d) => !PAYMENT_METHODS_WITH_REFERENCE.includes(d.method) || !!d.reference, {
    message: 'La référence de la transaction est obligatoire pour ce moyen de paiement.',
    path: ['reference'],
  });
export type CreateCashOperationInput = z.infer<typeof createCashOperationSchema>;

export const cancelCashOperationSchema = z.object({ reason: reasonSchema }).strict();
export type CancelCashOperationInput = z.infer<typeof cancelCashOperationSchema>;

export const listCashOperationsQuerySchema = paginationQuerySchema.extend({
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  direction: z.enum(CASH_FLOW_DIRECTIONS).optional(),
  categoryId: z.string().uuid().optional(),
});
export type ListCashOperationsQuery = z.infer<typeof listCashOperationsQuerySchema>;

// ---------------------------------------------------------------------------
// Écritures manuelles, contre-passation, périodes
// ---------------------------------------------------------------------------

const lineAmount = z
  .union([z.number(), z.string()])
  .transform((v) => (String(v).trim() === '' ? '0' : String(v).trim().replace(/\s/g, '').replace(',', '.')))
  .refine((v) => /^\d{1,12}(\.\d{1,2})?$/.test(v), 'Montant invalide.');

export const manualEntryLineSchema = z
  .object({
    accountId: z.string().uuid('Choisissez un compte.'),
    label: optionalText(250),
    debit: lineAmount,
    credit: lineAmount,
  })
  .strict()
  .refine((l) => (Number(l.debit) > 0) !== (Number(l.credit) > 0), { message: 'Chaque ligne a un débit ou un crédit (pas les deux).', path: ['debit'] });

export const manualEntrySchema = z
  .object({
    journalCode: z.enum(JOURNAL_CODES),
    entryDate: isoDateSchema,
    label: z.string().trim().min(3).max(250),
    reference: optionalText(100),
    lines: z.array(manualEntryLineSchema).min(2, 'Une écriture comporte au moins deux lignes.').max(50),
  })
  .strict()
  .refine(
    (d) => {
      const cents = (v: string) => Math.round(Number(v) * 100);
      const debit = d.lines.reduce((s, l) => s + cents(l.debit), 0);
      const credit = d.lines.reduce((s, l) => s + cents(l.credit), 0);
      return debit === credit && debit > 0;
    },
    { message: 'L’écriture n’est pas équilibrée : total débit ≠ total crédit.', path: ['lines'] },
  );
export type ManualEntryInput = z.infer<typeof manualEntrySchema>;

export const reverseEntrySchema = z.object({ reason: reasonSchema }).strict();
export type ReverseEntryInput = z.infer<typeof reverseEntrySchema>;

export const listEntriesQuerySchema = paginationQuerySchema.extend({
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  journalCode: z.enum(JOURNAL_CODES).optional(),
  q: optionalText(100),
});
export type ListEntriesQuery = z.infer<typeof listEntriesQuerySchema>;

export const periodParamSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Période attendue : AAAA-MM.');
export const closePeriodSchema = z.object({ note: optionalText(500) }).strict();
export type ClosePeriodInput = z.infer<typeof closePeriodSchema>;
export const reopenPeriodSchema = z.object({ reason: reasonSchema }).strict();
export type ReopenPeriodInput = z.infer<typeof reopenPeriodSchema>;

// ---------------------------------------------------------------------------
// Rapports
// ---------------------------------------------------------------------------

export const REPORT_CODES = [
  'cash-journal',
  'financial-report',
  'general-journal',
  'general-ledger',
  'trial-balance',
  'income-statement',
  'balance-sheet',
] as const;
export type ReportCode = (typeof REPORT_CODES)[number];
export const REPORT_LABELS: Record<ReportCode, string> = {
  'cash-journal': 'Journal de caisse',
  'financial-report': 'Rapport financier',
  'general-journal': 'Journal général',
  'general-ledger': 'Grand livre',
  'trial-balance': 'Balance générale',
  'income-statement': 'Compte de résultat',
  'balance-sheet': 'Bilan',
};

export const reportQuerySchema = z
  .object({
    from: isoDateSchema,
    to: isoDateSchema,
    /** Journal de caisse : caisse tenue dans cette devise ; autres rapports : devise de présentation (défaut : devise de base) */
    currency: currencyCode.optional(),
    /** Journal général : un seul journal */
    journal: z.enum(JOURNAL_CODES).optional(),
    /** Grand livre : comptes dont le numéro commence par… */
    account: z
      .string()
      .trim()
      .regex(/^[1-9][0-9]{0,11}$/)
      .optional(),
  })
  .refine((d) => !isValidIsoDate(d.from) || !isValidIsoDate(d.to) || d.from <= d.to, {
    message: 'La date de début doit précéder la date de fin.',
    path: ['to'],
  });
export type ReportQuery = z.infer<typeof reportQuerySchema>;

// ---------------------------------------------------------------------------
// DTO
// ---------------------------------------------------------------------------

export interface AccountDto {
  id: string;
  number: string;
  label: string;
  class: number;
  isActive: boolean;
  isSystem: boolean;
}

export interface CashOperationCategoryDto {
  id: string;
  code: string;
  label: string;
  direction: CashFlowDirection;
  account: { id: string; number: string; label: string };
  isActive: boolean;
  sortOrder: number;
}

export interface CashOperationDto {
  id: string;
  number: string;
  direction: CashFlowDirection;
  category: { id: string; code: string; label: string; accountNumber: string };
  amount: string;
  currency: string;
  tenderedAmount: string;
  exchangeRate: string | null;
  method: PaymentMethod;
  reference: string | null;
  counterparty: string;
  description: string;
  documentRef: string | null;
  cashSessionNumber: string | null;
  performedBy: string | null;
  performedAt: string;
  status: CashOperationStatus;
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancellationReason: string | null;
}

export interface CashOperationReceiptDto {
  lab: { name: string; address: string | null; city: string | null; phone: string | null; currency: string };
  operation: CashOperationDto;
  entryNumber: string | null;
}

export interface JournalLineDto {
  lineNo: number;
  account: { id: string; number: string; label: string };
  label: string | null;
  debit: string;
  credit: string;
  currency: string | null;
  foreignAmount: string | null;
}

export interface JournalEntryDto {
  id: string;
  number: string;
  journalCode: JournalCode;
  entryDate: string;
  label: string;
  reference: string | null;
  sourceType: string | null;
  sourceLabel: string;
  reversalOf: { id: string; number: string } | null;
  reversedBy: { id: string; number: string } | null;
  createdBy: string | null;
  createdAt: string;
  totalDebit: string;
  lines: JournalLineDto[];
}

export interface AccountingPeriodDto {
  period: string;
  closedAt: string;
  closedBy: string | null;
  note: string | null;
}

export interface AccountingStatusDto {
  /** Documents de caisse pas encore comptabilisés (reprise de l'historique en attente) */
  unposted: { payments: number; payouts: number; cashSessions: number; cashOperations: number };
  closedPeriods: AccountingPeriodDto[];
  lastEntryDate: string | null;
}

/** Cellule de rapport : montants en chaînes décimales, entiers, textes. */
export type ReportCell = string | number | null;

export interface ReportColumn {
  key: string;
  label: string;
  kind: 'text' | 'money' | 'int' | 'date' | 'datetime' | 'percent';
  /** Devise des montants de la colonne (défaut : devise du rapport) */
  currency?: string;
  /** Largeur indicative (caractères) pour l'export Excel */
  width?: number;
}

export interface ReportRow {
  cells: Record<string, ReportCell>;
  style?: 'normal' | 'heading' | 'subtotal' | 'total' | 'muted' | 'cancelled';
}

export interface ReportSection {
  title?: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  note?: string;
  emptyText?: string;
}

export interface ReportKpi {
  label: string;
  value: string;
  kind: 'money' | 'int' | 'percent' | 'text';
  currency?: string;
  hint?: string;
  tone?: 'neutral' | 'positive' | 'negative' | 'warning';
}

/** Document de rapport générique : même contenu pour l'écran, l'impression et l'export Excel. */
export interface ReportDocumentDto {
  code: ReportCode;
  title: string;
  subtitle?: string;
  lab: { name: string; address: string | null; city: string | null; phone: string | null };
  from: string;
  to: string;
  currency: string;
  generatedAt: string;
  kpis: ReportKpi[];
  sections: ReportSection[];
  footnote?: string;
  /** Contrôle de cohérence (ex. balance équilibrée, actif = passif) */
  checks: { label: string; ok: boolean; detail?: string }[];
  signatures: string[];
}
