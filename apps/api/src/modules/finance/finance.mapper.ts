import {
  ENTRY_SOURCE_LABELS,
  fromCents,
  toCents,
  type AccountDto,
  type CashOperationCategoryDto,
  type CashOperationDto,
  type EntrySourceType,
  type JournalCode,
  type JournalEntryDto,
} from '@lims/shared';
import type { Account } from '../../generated/prisma/client';
import { dateToIso } from '../../core/common/values';
import type { CashOperationRow, EntryRow } from './finance.repository';

const money = (d: { toFixed(dp: number): string }) => d.toFixed(2);

export function toAccountDto(a: Account): AccountDto {
  return { id: a.id, number: a.number, label: a.label, class: a.class, isActive: a.isActive, isSystem: a.isSystem };
}

export function toCategoryDto(c: {
  id: string;
  code: string;
  label: string;
  direction: 'IN' | 'OUT';
  isActive: boolean;
  sortOrder: number;
  account: { id: string; number: string; label: string };
}): CashOperationCategoryDto {
  return { id: c.id, code: c.code, label: c.label, direction: c.direction, account: c.account, isActive: c.isActive, sortOrder: c.sortOrder };
}

export function toCashOperationDto(o: CashOperationRow, names: Map<string, string>): CashOperationDto {
  return {
    id: o.id,
    number: o.number,
    direction: o.direction,
    category: { id: o.category.id, code: o.category.code, label: o.category.label, accountNumber: o.category.account.number },
    amount: money(o.amount),
    currency: o.currency,
    tenderedAmount: money(o.tenderedAmount),
    exchangeRate: o.exchangeRate ? o.exchangeRate.toFixed(4) : null,
    method: o.method,
    reference: o.reference,
    counterparty: o.counterparty,
    description: o.description,
    documentRef: o.documentRef,
    cashSessionNumber: o.cashSession?.number ?? null,
    performedBy: names.get(o.performedById) ?? null,
    performedAt: o.performedAt.toISOString(),
    status: o.status,
    cancelledAt: o.cancelledAt?.toISOString() ?? null,
    cancelledBy: o.cancelledById ? (names.get(o.cancelledById) ?? null) : null,
    cancellationReason: o.cancellationReason,
  };
}

export function cashOperationAuditView(o: CashOperationRow) {
  return {
    number: o.number,
    direction: o.direction,
    category: o.category.code,
    amount: money(o.amount),
    currency: o.currency,
    tenderedAmount: money(o.tenderedAmount),
    exchangeRate: o.exchangeRate ? o.exchangeRate.toFixed(4) : null,
    method: o.method,
    reference: o.reference,
    counterparty: o.counterparty,
    description: o.description,
    documentRef: o.documentRef,
    cashSessionId: o.cashSessionId,
    status: o.status,
    cancellationReason: o.cancellationReason,
  };
}

export function toEntryDto(e: EntryRow, names: Map<string, string>): JournalEntryDto {
  const totalDebit = e.lines.reduce((s, l) => s + toCents(money(l.debit)), 0);
  return {
    id: e.id,
    number: e.number,
    journalCode: e.journalCode as JournalCode,
    entryDate: dateToIso(e.entryDate) ?? '',
    label: e.label,
    reference: e.reference,
    sourceType: e.sourceType,
    sourceLabel: ENTRY_SOURCE_LABELS[(e.sourceType ?? 'MANUAL') as EntrySourceType | 'MANUAL'] ?? e.sourceType ?? '',
    reversalOf: e.reversalOf,
    reversedBy: e.reversedBy,
    createdBy: e.createdById ? (names.get(e.createdById) ?? null) : null,
    createdAt: e.createdAt.toISOString(),
    totalDebit: fromCents(totalDebit),
    lines: e.lines.map((l) => ({
      lineNo: l.lineNo,
      account: l.account,
      label: l.label,
      debit: money(l.debit),
      credit: money(l.credit),
      currency: l.currency,
      foreignAmount: l.foreignAmount ? money(l.foreignAmount) : null,
    })),
  };
}
