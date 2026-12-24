import {
  formatPatientName,
  formatPrescriberName,
  fromCents,
  toCents,
  type CommissionStatementLineDto,
  type CommissionSummaryRowDto,
  type LabHeaderDto,
  type PrescriberPayoutDto,
} from '@lims/shared';
import type { LabSettings } from '../../generated/prisma/client';
import { dateToIso } from '../../core/common/values';
import type { PayoutRow, StatementLineRow, SummaryRow } from './prescriber-commissions.repository';

const money = (d: { toFixed(dp: number): string }) => d.toFixed(2);
/** Texte décimal PostgreSQL (« 1234.5 », « 0 ») → « 1234.50 ». */
export const normMoney = (v: string | null | undefined) => fromCents(toCents(v ?? '0'));

export function toLabHeader(s: LabSettings): LabHeaderDto {
  return { name: s.name, address: s.address, city: s.city, phone: s.phone, email: s.email, currency: s.currency };
}

export function toSummaryRowDto(r: SummaryRow, defaultPercent: string): CommissionSummaryRowDto {
  return {
    prescriber: {
      id: r.prescriber_id,
      fullName: formatPrescriberName({ title: r.title, lastName: r.last_name, firstName: r.first_name }),
      specialty: r.specialty,
      facility: r.facility,
      phone: r.phone,
      isActive: r.is_active,
    },
    enabled: r.commission_enabled,
    currentPercent: normMoney(r.commission_enabled ? (r.commission_percent ?? defaultPercent) : '0'),
    hasCustomPercent: r.commission_percent !== null,
    examCount: r.exam_count,
    invoiceCount: r.invoice_count,
    collected: normMoney(r.collected),
    sharePercent: normMoney(r.share_percent),
    commissionDue: normMoney(r.commission_due),
    paid: normMoney(r.paid),
    balance: normMoney(r.balance),
    overallBalance: normMoney(r.overall_balance),
  };
}

export function toStatementLineDto(r: StatementLineRow): CommissionStatementLineDto {
  return {
    paymentNumber: r.payment_number,
    receivedAt: r.received_at.toISOString(),
    invoiceNumber: r.invoice_number,
    orderNumber: r.order_number,
    patientName: formatPatientName({ lastName: r.patient_last_name, middleName: r.patient_middle_name, firstName: r.patient_first_name }),
    amount: normMoney(r.amount),
    percent: normMoney(r.commission_percent),
    commission: normMoney(r.commission_amount),
  };
}

export function toPayoutDto(p: PayoutRow, names: Map<string, string>): PrescriberPayoutDto {
  return {
    id: p.id,
    number: p.number,
    prescriber: { id: p.prescriber.id, fullName: formatPrescriberName(p.prescriber) },
    periodStart: dateToIso(p.periodStart) ?? '',
    periodEnd: dateToIso(p.periodEnd) ?? '',
    amount: money(p.amount),
    currency: p.currency,
    tenderedAmount: money(p.tenderedAmount),
    exchangeRate: p.exchangeRate ? p.exchangeRate.toFixed(4) : null,
    method: p.method,
    reference: p.reference,
    note: p.note,
    cashSessionNumber: p.cashSession?.number ?? null,
    paidBy: names.get(p.paidById) ?? null,
    paidAt: p.paidAt.toISOString(),
    status: p.status,
    cancelledAt: p.cancelledAt?.toISOString() ?? null,
    cancelledBy: p.cancelledById ? (names.get(p.cancelledById) ?? null) : null,
    cancellationReason: p.cancellationReason,
  };
}

/** Vue d'audit d'un versement (valeurs figées, sans relations). */
export function payoutAuditView(p: PayoutRow) {
  return {
    number: p.number,
    prescriberId: p.prescriberId,
    periodStart: dateToIso(p.periodStart),
    periodEnd: dateToIso(p.periodEnd),
    amount: money(p.amount),
    currency: p.currency,
    tenderedAmount: money(p.tenderedAmount),
    exchangeRate: p.exchangeRate ? p.exchangeRate.toFixed(4) : null,
    method: p.method,
    reference: p.reference,
    note: p.note,
    cashSessionId: p.cashSessionId,
    paidById: p.paidById,
    status: p.status,
    cancelledAt: p.cancelledAt,
    cancellationReason: p.cancellationReason,
  };
}
