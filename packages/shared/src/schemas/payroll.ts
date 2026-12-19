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

export const payIndexSchema = decimal(6, 2, 'Indice invalide (nombre positif, 2 décimales au plus).');
const pointSchema = decimal(8, 4, 'Valeur du point invalide (4 décimales au plus).').refine((v) => Number(v) > 0, 'La valeur du point doit être supérieure à zéro.');
const positiveMoney = moneySchema.refine((v) => Number(v) > 0, 'Le montant doit être supérieur à zéro.');

const agentIdentity = {
  fullName: z.string().trim().min(2, 'Nom obligatoire.').max(120),
  jobTitle: optionalText(100),
  /** Compte SmartLIS de l'agent, s'il en a un. */
  userId: z.string().uuid().nullish(),
  hiredOn: isoDateSchema,
};

const scaleFields = {
  gradeId: z.string().uuid().nullish(),
  payIndex: payIndexSchema,
  bonusPercent: commissionPercentSchema,
  effectiveFrom: periodParamSchema,
};

export const createPayrollAgentSchema = z.object({ ...agentIdentity, ...scaleFields }).strict();
export type CreatePayrollAgentInput = z.infer<typeof createPayrollAgentSchema>;

export const updatePayrollAgentSchema = z
  .object({ ...agentIdentity, leftOn: isoDateSchema.nullish() })
  .strict()
  .refine((d) => !d.leftOn || !isValidIsoDate(d.hiredOn) || d.leftOn >= d.hiredOn, { message: 'La date de départ doit suivre la date d’engagement.', path: ['leftOn'] });
export type UpdatePayrollAgentInput = z.infer<typeof updatePayrollAgentSchema>;

export const payrollScaleSchema = z.object({ ...scaleFields, reason: reasonSchema }).strict();
export type PayrollScaleInput = z.infer<typeof payrollScaleSchema>;

export const payrollGradeSchema = z
  .object({
    code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{1,20}$/, 'Code : lettres, chiffres, - et _ (20 au plus).'),
    label: z.string().trim().min(2, 'Libellé obligatoire.').max(100),
    defaultIndex: payIndexSchema,
    defaultPercent: commissionPercentSchema,
    isActive: z.boolean().default(true),
  })
  .strict();
export type PayrollGradeInput = z.infer<typeof payrollGradeSchema>;

export const payrollPointValueSchema = z.object({ value: pointSchema, effectiveFrom: periodParamSchema, reason: reasonSchema }).strict();
export type PayrollPointValueInput = z.infer<typeof payrollPointValueSchema>;

const periodSettings = {
  bonusEnvelope: moneySchema,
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
    sanction: moneySchema,
    sanctionLabel: optionalText(200),
    otherGain: moneySchema,
    otherGainLabel: optionalText(200),
    /** Retenues imposées par avance ; `amount` null = retenue automatique (mensualité). */
    repayments: z.array(z.object({ advanceId: z.string().uuid(), amount: moneySchema.nullable() }).strict()).max(50).default([]),
  })
  .strict()
  .refine((d) => Number(d.sanction) === 0 || !!d.sanctionLabel, { message: 'Motif de la sanction obligatoire.', path: ['sanctionLabel'] })
  .refine((d) => Number(d.otherGain) === 0 || !!d.otherGainLabel, { message: 'Libellé du gain obligatoire.', path: ['otherGainLabel'] });
export type UpdatePayrollSlipInput = z.infer<typeof updatePayrollSlipSchema>;

export const createPayrollAdvanceSchema = z
  .object({
    /** Clé d'idempotence : un double clic ne crée pas deux avances. */
    requestKey: z.string().uuid(),
    agentId: z.string().uuid({ message: 'Choisissez un agent.' }),
    kind: z.enum(PAYROLL_ADVANCE_KINDS),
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
  grade: { id: string; label: string } | null;
  payIndex: string;
  bonusPercent: string;
  effectiveFrom: string;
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
  /** Barème du mois en cours (ou le premier à venir si aucun n'est encore en vigueur). */
  scale: PayrollScaleDto | null;
  /** Changement déjà enregistré pour un mois futur. */
  nextScale: PayrollScaleDto | null;
}

export interface PayrollGradeDto {
  id: string;
  code: string;
  label: string;
  defaultIndex: string;
  defaultPercent: string;
  isActive: boolean;
}

export interface PayrollPointValueDto {
  id: string;
  value: string;
  effectiveFrom: string;
  reason: string;
  createdBy: string;
  createdAt: string;
}

export interface PayrollSlipDto {
  id: string;
  number: string | null;
  agentId: string;
  matricule: string;
  fullName: string;
  jobTitle: string | null;
  gradeLabel: string | null;
  payIndex: string;
  pointValue: string;
  bonusPercent: string;
  baseSalary: string;
  bonus: string;
  otherGain: string;
  otherGainLabel: string | null;
  gross: string;
  absenceDays: string;
  absenceDeduction: string;
  sanction: string;
  sanctionLabel: string | null;
  advanceRepayment: string;
  totalDeductions: string;
  net: string;
  repayments: { advanceId: string; advanceNumber: string; kind: PayrollAdvanceKind; amount: string; isManual: boolean; balanceAfter: string }[];
}

export interface PayrollPeriodSummaryDto {
  id: string;
  period: string;
  status: PayrollPeriodStatus;
  currency: string;
  agentCount: number;
  gross: string;
  deductions: string;
  net: string;
  createdAt: string;
  closedAt: string | null;
  closedBy: string | null;
}

export interface PayrollPeriodDto extends PayrollPeriodSummaryDto {
  pointValue: string;
  bonusEnvelope: string;
  workingDays: number;
  note: string | null;
  createdBy: string;
  totals: { base: string; bonus: string; otherGain: string; gross: string; absence: string; sanction: string; advances: string; deductions: string; net: string; percent: string };
  /** Part de l'enveloppe non attribuée (total des pourcentages < 100 %). */
  undistributedBonus: string;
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
  currency: string;
  currentPeriod: string;
  /** Premier mois modifiable (suivant la dernière paie clôturée) ; null si aucune paie n'est clôturée. */
  firstOpenPeriod: string | null;
  pointValue: PayrollPointValueDto | null;
  periods: PayrollPeriodSummaryDto[];
}

export interface PayrollLinkableUserDto {
  id: string;
  username: string;
  fullName: string;
}
