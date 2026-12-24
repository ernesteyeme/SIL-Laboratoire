import { z } from 'zod';
import { PAYMENT_METHODS, PAYMENT_METHODS_WITH_REFERENCE, type PaymentMethod, type PrescriberPayoutStatus } from '../enums';
import { isValidIsoDate } from '../clinical';
import { optionalText, paginationQuerySchema, reasonSchema } from './common';
import { moneySchema } from './catalog';
import { isoDateSchema } from './patients';

/** Taux de rétrocession saisi : 0 à 100 %, deux décimales au plus (« 10 », « 12,5 »). */
export const commissionPercentSchema = z
  .union([z.number(), z.string()])
  .transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) <= 100, 'Taux invalide (0 à 100 %, 2 décimales au plus).');

const periodFields = {
  from: isoDateSchema,
  to: isoDateSchema,
};

const periodRefine = <T extends { from: string; to: string }>(d: T) => !isValidIsoDate(d.from) || !isValidIsoDate(d.to) || d.from <= d.to;
const periodMessage = { message: 'La date de début doit précéder la date de fin.', path: ['to'] };

export const COMMISSION_BALANCE_FILTERS = ['all', 'settled', 'outstanding'] as const;
export type CommissionBalanceFilter = (typeof COMMISSION_BALANCE_FILTERS)[number];
export const COMMISSION_BALANCE_FILTER_LABELS: Record<CommissionBalanceFilter, string> = {
  all: 'Tout',
  settled: 'Soldé',
  outstanding: 'Reste à payer',
};

export const commissionSummaryQuerySchema = z
  .object({
    ...periodFields,
    prescriberId: z.string().uuid().optional(),
    status: z.enum(COMMISSION_BALANCE_FILTERS).default('all'),
  })
  .refine(periodRefine, periodMessage);
export type CommissionSummaryQuery = z.infer<typeof commissionSummaryQuerySchema>;

export const commissionPeriodQuerySchema = z.object(periodFields).refine(periodRefine, periodMessage);
export type CommissionPeriodQuery = z.infer<typeof commissionPeriodQuerySchema>;

export const listPayoutsQuerySchema = paginationQuerySchema.extend({
  prescriberId: z.string().uuid().optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
});
export type ListPayoutsQuery = z.infer<typeof listPayoutsQuerySchema>;

const currencyCode = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Code devise invalide.');

export const createPayoutSchema = z
  .object({
    /** Clé d'idempotence (UUID généré à l'ouverture de la modale) : un double clic ne crée pas deux versements. */
    requestKey: z.string().uuid(),
    prescriberId: z.string().uuid(),
    periodStart: isoDateSchema,
    periodEnd: isoDateSchema,
    /** Montant remis au médecin, dans la devise `currency` (défaut : devise de base). */
    amount: moneySchema.refine((v) => Number(v) > 0, 'Le montant doit être supérieur à zéro.'),
    currency: currencyCode.optional(),
    method: z.enum(PAYMENT_METHODS),
    reference: optionalText(100),
    note: optionalText(500),
  })
  .strict()
  .refine((d) => !isValidIsoDate(d.periodStart) || !isValidIsoDate(d.periodEnd) || d.periodStart <= d.periodEnd, {
    message: 'La période couverte est invalide.',
    path: ['periodEnd'],
  })
  .refine((d) => !PAYMENT_METHODS_WITH_REFERENCE.includes(d.method) || !!d.reference, {
    message: 'La référence de la transaction est obligatoire pour ce moyen de paiement.',
    path: ['reference'],
  });
export type CreatePayoutInput = z.infer<typeof createPayoutSchema>;

export const cancelPayoutSchema = z.object({ reason: reasonSchema }).strict();
export type CancelPayoutInput = z.infer<typeof cancelPayoutSchema>;

export const defaultCommissionRateSchema = z.object({ percent: commissionPercentSchema }).strict();
export type DefaultCommissionRateInput = z.infer<typeof defaultCommissionRateSchema>;

/**
 * Rétrocession d'un prescripteur, jamais automatique : `enabled` l'accorde (défaut : fixer un taux l'accorde) ou la retire.
 * `percent` : taux propre ; null = taux par défaut du laboratoire.
 */
export const prescriberCommissionRateSchema = z.object({ enabled: z.boolean().default(true), percent: commissionPercentSchema.nullable() }).strict();
export type PrescriberCommissionRateInput = z.infer<typeof prescriberCommissionRateSchema>;

/** Taux à figer sur un paiement : 0 tant que la rétrocession n'est pas accordée au prescripteur. */
export function applicableCommissionPercent<T>(prescriber: { commissionEnabled: boolean; commissionPercent: T | null }, defaultPercent: T): T | 0 {
  return prescriber.commissionEnabled ? (prescriber.commissionPercent ?? defaultPercent) : 0;
}

// ---------------------------------------------------------------------------
// DTO
// ---------------------------------------------------------------------------

export interface CommissionSummaryRowDto {
  prescriber: { id: string; fullName: string; specialty: string | null; facility: string | null; phone: string | null; isActive: boolean };
  /** Rétrocession accordée pour les prochains paiements */
  enabled: boolean;
  /** Taux applicable aux prochains paiements (propre ou défaut ; 0 si la rétrocession n'est pas accordée). */
  currentPercent: string;
  hasCustomPercent: boolean;
  /** Examens des factures ayant reçu au moins un paiement valide sur la période. */
  examCount: number;
  invoiceCount: number;
  collected: string;
  /** Part des recettes du laboratoire sur la période, en %. */
  sharePercent: string;
  commissionDue: string;
  /** Versements non annulés dont la période couverte est incluse dans la période filtrée. */
  paid: string;
  balance: string;
  /** Tous temps confondus : rétrocessions dues − versements (plafond des versements). */
  overallBalance: string;
}

export interface CommissionSummaryDto {
  from: string;
  to: string;
  currency: string;
  secondaryCurrency: string | null;
  defaultPercent: string;
  /** Recettes totales du laboratoire sur la période (avec ou sans prescripteur). */
  labCollected: string;
  totals: { collected: string; commissionDue: string; paid: string; balance: string };
  rows: CommissionSummaryRowDto[];
}

export interface PrescriberPayoutDto {
  id: string;
  number: string;
  prescriber: { id: string; fullName: string };
  periodStart: string;
  periodEnd: string;
  amount: string;
  currency: string;
  tenderedAmount: string;
  exchangeRate: string | null;
  method: PaymentMethod;
  reference: string | null;
  note: string | null;
  cashSessionNumber: string | null;
  paidBy: string | null;
  paidAt: string;
  status: PrescriberPayoutStatus;
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancellationReason: string | null;
}

export interface CommissionStatementLineDto {
  paymentNumber: string;
  receivedAt: string;
  invoiceNumber: string;
  orderNumber: string;
  patientName: string;
  amount: string;
  percent: string;
  commission: string;
}

export interface LabHeaderDto {
  name: string;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  currency: string;
}

export interface CommissionStatementDto {
  lab: LabHeaderDto;
  from: string;
  to: string;
  prescriber: CommissionSummaryRowDto['prescriber'];
  lines: CommissionStatementLineDto[];
  payouts: PrescriberPayoutDto[];
  totals: { collected: string; commissionDue: string; paid: string; balance: string; overallBalance: string };
  generatedAt: string;
}

export interface PayoutReceiptDto {
  lab: LabHeaderDto;
  payout: PrescriberPayoutDto;
  /** Situation de la période couverte après ce versement. */
  period: { commissionDue: string; paid: string; balance: string };
}
