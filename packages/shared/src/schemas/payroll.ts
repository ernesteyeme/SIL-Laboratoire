import { z } from 'zod';
import { isValidIsoDate } from '../clinical';
import { moneySchema } from './catalog';
import { optionalText, paginationQuerySchema, reasonSchema } from './common';
import { periodParamSchema } from './finance';
import { isoDateSchema } from './patients';
import { commissionPercentSchema } from './prescriber-commissions';

export const PAYROLL_PERIOD_STATUSES = ['DRAFT', 'CLOSED'] as const;
export type PayrollPeriodStatus = (typeof PAYROLL_PERIOD_STATUSES)[number];
export const PAYROLL_PERIOD_STATUS_LABELS: Record<PayrollPeriodStatus, string> = { DRAFT: 'Brouillon', CLOSED: 'Clôturée' };

export const PAYROLL_ADVANCE_KINDS = ['ADVANCE', 'LOAN'] as const;
export type PayrollAdvanceKind = (typeof PAYROLL_ADVANCE_KINDS)[number];
export const PAYROLL_ADVANCE_KIND_LABELS: Record<PayrollAdvanceKind, string> = { ADVANCE: 'Avance sur salaire', LOAN: 'Prêt' };

export type PayrollAdvanceStatus = 'ACTIVE' | 'CANCELLED';

const decimal = (int: number, dec: number, message: string) =>
  z
    .union([z.number(), z.string()])
    .transform((v) => String(v).trim().replace(/\s/g, '').replace(',', '.'))
    .refine((v) => new RegExp(`^\\d{1,${int}}(\\.\\d{1,${dec}})?$`).test(v), message);

const matriculeSchema = z
  .string()
  .trim()
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} ./_-]{0,19}$/u, 'Matricule : 20 caractères au plus (lettres, chiffres, espace, - / . _).');
const payrollCurrencySchema = z.enum(['CDF', 'USD'], { errorMap: () => ({ message: 'Choisissez CDF ou USD.' }) });
/** CDF pour 1 USD ; vide = pas de conversion. */
const rateSchema = z
  .union([z.literal('').transform(() => null), z.null(), decimal(8, 4, 'Taux invalide (4 décimales au plus).').refine((v) => Number(v) > 0, 'Le taux doit être supérieur à zéro.')])
  .optional()
  .transform((v) => v ?? null);
const positiveMoney = moneySchema.refine((v) => Number(v) > 0, 'Le montant doit être supérieur à zéro.');

const agentIdentity = {
  fullName: z.string().trim().min(2, 'Nom obligatoire.').max(120),
  jobTitle: optionalText(100),
  /** Compte SmartLIS de l'agent, s'il en a un. */
  userId: z.string().uuid().nullish(),
  hiredOn: isoDateSchema,
};

export const createPayrollAgentSchema = z
  .object({
    ...agentIdentity,
    /** Vide : numéro automatique AG-NNNN. */
    matricule: z.union([z.literal('').transform(() => null), matriculeSchema]).nullish(),
    bonusPercent: commissionPercentSchema,
  })
  .strict();
export type CreatePayrollAgentInput = z.infer<typeof createPayrollAgentSchema>;

export const updatePayrollAgentSchema = z
  .object({ ...agentIdentity, matricule: matriculeSchema, bonusPercent: commissionPercentSchema, leftOn: isoDateSchema.nullish() })
  .strict()
  .refine((d) => !d.leftOn || !isValidIsoDate(d.hiredOn) || d.leftOn >= d.hiredOn, { message: 'La date de départ doit suivre la date d’engagement.', path: ['leftOn'] });
export type UpdatePayrollAgentInput = z.infer<typeof updatePayrollAgentSchema>;

/** Montant facultatif : vide = 0. */
const optionalMoney = z.preprocess((v) => (v === undefined || v === null || (typeof v === 'string' && v.trim() === '') ? '0' : v), moneySchema);

const periodSettings = {
  /** Enveloppes de primes : l'une, l'autre ou les deux. */
  envelopeCdf: optionalMoney,
  envelopeUsd: optionalMoney,
  cdfPerUsd: rateSchema,
  workingDays: z.coerce.number({ invalid_type_error: 'Nombre de jours attendu.' }).int('Nombre entier attendu.').min(1, 'Au moins 1 jour.').max(31, 'Au plus 31 jours.').default(26),
  note: optionalText(500),
};
export const createPayrollPeriodSchema = z.object({ period: periodParamSchema, ...periodSettings }).strict();
export type CreatePayrollPeriodInput = z.infer<typeof createPayrollPeriodSchema>;
export const updatePayrollPeriodSchema = z.object(periodSettings).strict();
export type UpdatePayrollPeriodInput = z.infer<typeof updatePayrollPeriodSchema>;

export const closePayrollPeriodSchema = z
  .object({
    /** Empreinte du brouillon affiché : la clôture est refusée s'il a changé entre-temps. */
    fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export type ClosePayrollPeriodInput = z.infer<typeof closePayrollPeriodSchema>;
export const payrollReasonSchema = z.object({ reason: reasonSchema }).strict();
export type PayrollReasonInput = z.infer<typeof payrollReasonSchema>;

export const updatePayrollSlipSchema = z
  .object({
    absenceDays: decimal(2, 1, 'Nombre de jours invalide (demi-journées : 0,5).').refine((v) => Number(v) <= 31, 'Au plus 31 jours.'),
    sanctionCdf: optionalMoney,
    sanctionUsd: optionalMoney,
    sanctionLabel: optionalText(200),
    /** Retenues imposées par avance, dans la devise de prélèvement affichée ; `amount` null = retenue automatique (mensualité). */
    repayments: z.array(z.object({ advanceId: z.string().uuid(), amount: moneySchema.nullable() }).strict()).max(50).default([]),
  })
  .strict()
  .refine((d) => (Number(d.sanctionCdf) === 0 && Number(d.sanctionUsd) === 0) || !!d.sanctionLabel, { message: 'Motif de la sanction obligatoire.', path: ['sanctionLabel'] });
export type UpdatePayrollSlipInput = z.infer<typeof updatePayrollSlipSchema>;

export const createPayrollAdvanceSchema = z
  .object({
    /** Clé d'idempotence : un double clic ne crée pas deux avances. */
    requestKey: z.string().uuid(),
    agentId: z.string().uuid({ message: 'Choisissez un agent.' }),
    kind: z.enum(PAYROLL_ADVANCE_KINDS),
    currency: payrollCurrencySchema,
    amount: positiveMoney,
    installment: positiveMoney,
    firstPeriod: periodParamSchema,
    reason: reasonSchema,
  })
  .strict()
  .refine((d) => Number(d.installment) <= Number(d.amount), { message: 'La retenue mensuelle ne peut pas dépasser le montant.', path: ['installment'] });
export type CreatePayrollAdvanceInput = z.infer<typeof createPayrollAdvanceSchema>;

export const payrollAuditQuerySchema = paginationQuerySchema;

// ---------------------------------------------------------------------------
// DTO
// ---------------------------------------------------------------------------

export interface PayrollScaleDto {
  id: string;
  bonusPercent: string;
  reason: string;
  createdBy: string;
  createdAt: string;
}

export interface PayrollAgentDto {
  id: string;
  matricule: string;
  fullName: string;
  jobTitle: string | null;
  user: { id: string; username: string } | null;
  hiredOn: string;
  leftOn: string | null;
  isActive: boolean;
  bonusPercent: string;
}

/** Montants d'un bulletin ou d'un total, dans une devise. */
export interface PayrollAmountsDto {
  currency: string;
  /** Salaire de base et autre gain : paies clôturées avec la version 1.37.0 seulement. */
  base: string;
  otherGain: string;
  bonus: string;
  gross: string;
  absence: string;
  sanction: string;
  advances: string;
  deductions: string;
  net: string;
}

export interface PayrollSlipDto {
  id: string;
  number: string | null;
  agentId: string;
  matricule: string;
  fullName: string;
  jobTitle: string | null;
  /** Grade, indice, point et libellé de gain : version 1.37.0 seulement. */
  gradeLabel: string | null;
  payIndex: string | null;
  pointValue: string | null;
  otherGainLabel: string | null;
  bonusPercent: string;
  absenceDays: string;
  sanctionLabel: string | null;
  /** Une entrée par devise de la paie, dans l'ordre de `currencies`. */
  amounts: PayrollAmountsDto[];
  /** Net total converti dans `equivalentCurrency` ; null sans taux. */
  netEquivalent: string | null;
  repayments: {
    advanceId: string;
    advanceNumber: string;
    kind: PayrollAdvanceKind;
    /** Retenue, dans la devise où elle est prélevée */
    amount: string;
    currency: string;
    isManual: boolean;
    /** Devise de l'avance, retenue et solde dans cette devise */
    advanceCurrency: string;
    advanceAmount: string;
    balanceAfter: string;
  }[];
}

export interface PayrollPeriodSummaryDto {
  id: string;
  period: string;
  status: PayrollPeriodStatus;
  agentCount: number;
  closedAt: string | null;
  closedBy: string | null;
}

export interface PayrollPeriodDto extends PayrollPeriodSummaryDto {
  createdAt: string;
  createdBy: string;
  /** Devises utilisées ce mois-ci : une ou deux. */
  currencies: string[];
  envelopes: { currency: string; amount: string; /** Part non attribuée (pourcentages < 100 %) */ undistributed: string }[];
  cdfPerUsd: string | null;
  /** Paie en une devise : l'autre devise. En deux devises : CDF, pour un total unique. Null sans taux. */
  equivalentCurrency: string | null;
  netEquivalent: string | null;
  /** Version 1.37.0 seulement */
  pointValue: string | null;
  workingDays: number;
  note: string | null;
  percent: string;
  totals: PayrollAmountsDto[];
  slips: PayrollSlipDto[];
  /** Empreinte SHA-256 du contenu, à renvoyer pour clôturer. */
  fingerprint: string;
  /** Points qui empêchent la clôture. */
  blockers: string[];
  warnings: string[];
}

export interface PayrollAdvanceDto {
  id: string;
  number: string;
  agent: { id: string; matricule: string; fullName: string };
  kind: PayrollAdvanceKind;
  currency: string;
  amount: string;
  installment: string;
  /** Retenues des paies clôturées. */
  repaid: string;
  balance: string;
  firstPeriod: string;
  reason: string;
  status: PayrollAdvanceStatus;
  createdBy: string;
  createdAt: string;
  cancellationReason: string | null;
}

export interface PayrollOverviewDto {
  /** Devise du laboratoire, proposée par défaut */
  currency: string;
  /** Dernier taux saisi à la caisse (CDF pour 1 USD), proposé par défaut */
  lastRate: { cdfPerUsd: string; date: string } | null;
  currentPeriod: string;
  /** Premier mois modifiable (suivant la dernière paie clôturée) ; null si aucune paie n'est clôturée. */
  firstOpenPeriod: string | null;
  periods: PayrollPeriodSummaryDto[];
}

export interface PayrollLinkableUserDto {
  id: string;
  username: string;
  fullName: string;
}
