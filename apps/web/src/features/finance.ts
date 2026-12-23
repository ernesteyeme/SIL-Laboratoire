import { keepPreviousData, queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AccountDto,
  AccountingPeriodDto,
  AccountingStatusDto,
  CashOperationCategoryDto,
  CashOperationDto,
  CashOperationReceiptDto,
  CategoryInput,
  CreateAccountInput,
  CreateCashOperationInput,
  JournalEntryDto,
  ManualEntryInput,
  Paginated,
  ReportCode,
  ReportDocumentDto,
  UpdateAccountInput,
} from '@lims/shared';
import { api, apiBlob } from '@/lib/api';

export interface ReportParams {
  from: string;
  to: string;
  currency?: string;
  journal?: string;
  account?: string;
}

const clean = (p: ReportParams) => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== '')) as Record<string, string>;
export const reportSearch = (p: ReportParams) => new URLSearchParams(clean(p)).toString();

export const reportQuery = (code: ReportCode, params: ReportParams) =>
  queryOptions({
    queryKey: ['finance', 'report', code, clean(params)],
    queryFn: ({ signal }) => api<ReportDocumentDto>(`/finance/reports/${code}`, { query: clean(params), signal }),
  });

export function useReport(code: ReportCode, params: ReportParams, enabled = true) {
  return useQuery({ ...reportQuery(code, params), enabled, placeholderData: keepPreviousData });
}

/** Télécharge l'export Excel d'un rapport. */
export async function downloadReportXlsx(code: ReportCode, params: ReportParams): Promise<void> {
  const { blob } = await apiBlob(`/finance/reports/${code}/xlsx?${reportSearch(params)}`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${code}_${params.from}_${params.to}${params.currency ? `_${params.currency}` : ''}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const accountsQuery = queryOptions({ queryKey: ['finance', 'accounts'], queryFn: ({ signal }) => api<AccountDto[]>('/finance/accounts', { signal }) });
export const categoriesQuery = queryOptions({
  queryKey: ['finance', 'categories'],
  queryFn: ({ signal }) => api<CashOperationCategoryDto[]>('/finance/categories', { signal }),
});
export const statusQuery = queryOptions({ queryKey: ['finance', 'status'], queryFn: ({ signal }) => api<AccountingStatusDto>('/finance/status', { signal }) });
export const operationReceiptQuery = (id: string) =>
  queryOptions({ queryKey: ['finance', 'operation-receipt', id], queryFn: ({ signal }) => api<CashOperationReceiptDto>(`/finance/cash-operations/${id}/receipt`, { signal }) });

export interface OperationsFilter {
  page: number;
  pageSize: number;
  from?: string;
  to?: string;
  direction?: 'IN' | 'OUT';
  categoryId?: string;
}
export function useCashOperations(filter: OperationsFilter) {
  return useQuery({
    queryKey: ['finance', 'operations', filter],
    queryFn: ({ signal }) => api<Paginated<CashOperationDto>>('/finance/cash-operations', { query: { ...filter }, signal }),
    placeholderData: keepPreviousData,
  });
}

export interface EntriesFilter {
  page: number;
  pageSize: number;
  from?: string;
  to?: string;
  journalCode?: string;
  q?: string;
}
export function useEntries(filter: EntriesFilter) {
  return useQuery({
    queryKey: ['finance', 'entries', filter],
    queryFn: ({ signal }) => api<Paginated<JournalEntryDto>>('/finance/entries', { query: { ...filter }, signal }),
    placeholderData: keepPreviousData,
  });
}

function useFinanceMutation<TVars, TResult>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      for (const key of ['finance', 'cash-session', 'audit']) void qc.invalidateQueries({ queryKey: [key] });
    },
  });
}

export const useCreateCashOperation = () =>
  useFinanceMutation((body: CreateCashOperationInput) => api<CashOperationDto>('/finance/cash-operations', { method: 'POST', body }));
export const useCancelCashOperation = () =>
  useFinanceMutation(({ id, reason }: { id: string; reason: string }) => api<CashOperationDto>(`/finance/cash-operations/${id}/cancel`, { method: 'POST', body: { reason } }));
export const useCreateEntry = () => useFinanceMutation((body: ManualEntryInput) => api<JournalEntryDto>('/finance/entries', { method: 'POST', body }));
export const useReverseEntry = () =>
  useFinanceMutation(({ id, reason }: { id: string; reason: string }) => api<JournalEntryDto>(`/finance/entries/${id}/reverse`, { method: 'POST', body: { reason } }));
export const useCreateAccount = () => useFinanceMutation((body: CreateAccountInput) => api<AccountDto>('/finance/accounts', { method: 'POST', body }));
export const useUpdateAccount = () =>
  useFinanceMutation(({ id, body }: { id: string; body: UpdateAccountInput }) => api<AccountDto>(`/finance/accounts/${id}`, { method: 'PATCH', body }));
export const useSaveCategory = () =>
  useFinanceMutation(({ id, body }: { id?: string; body: CategoryInput }) =>
    id ? api<CashOperationCategoryDto>(`/finance/categories/${id}`, { method: 'PUT', body }) : api<CashOperationCategoryDto>('/finance/categories', { method: 'POST', body }),
  );
export const useClosePeriod = () =>
  useFinanceMutation(({ period, note }: { period: string; note?: string }) => api<AccountingPeriodDto[]>(`/finance/periods/${period}/close`, { method: 'POST', body: { note: note || null } }));
export const useReopenPeriod = () =>
  useFinanceMutation(({ period, reason }: { period: string; reason: string }) => api<AccountingPeriodDto[]>(`/finance/periods/${period}/reopen`, { method: 'POST', body: { reason } }));
export const useBackfill = () => useFinanceMutation(() => api<{ posted: number; failed: number; skipped: boolean }>('/finance/backfill', { method: 'POST' }));
