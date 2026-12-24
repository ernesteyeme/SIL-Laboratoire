import { keepPreviousData, queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CommissionBalanceFilter,
  CommissionStatementDto,
  CommissionSummaryDto,
  CreatePayoutInput,
  Paginated,
  PayoutReceiptDto,
  PrescriberPayoutDto,
} from '@lims/shared';
import { api } from '@/lib/api';

export interface CommissionFilter {
  from: string;
  to: string;
  prescriberId?: string;
  status: CommissionBalanceFilter;
}

export function useCommissionSummary(filter: CommissionFilter, enabled = true) {
  return useQuery({
    queryKey: ['prescriber-commissions', 'summary', filter],
    queryFn: ({ signal }) =>
      api<CommissionSummaryDto>('/prescriber-commissions/summary', {
        query: { from: filter.from, to: filter.to, status: filter.status, prescriberId: filter.prescriberId || undefined },
        signal,
      }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export const commissionStatementQuery = (prescriberId: string, from: string, to: string) =>
  queryOptions({
    queryKey: ['prescriber-commissions', 'statement', prescriberId, from, to],
    queryFn: ({ signal }) => api<CommissionStatementDto>(`/prescriber-commissions/prescribers/${prescriberId}/statement`, { query: { from, to }, signal }),
  });

export const payoutReceiptQuery = (payoutId: string) =>
  queryOptions({
    queryKey: ['prescriber-commissions', 'receipt', payoutId],
    queryFn: ({ signal }) => api<PayoutReceiptDto>(`/prescriber-commissions/payouts/${payoutId}/receipt`, { signal }),
  });

export function usePayoutHistory(prescriberId: string | null, page: number) {
  return useQuery({
    queryKey: ['prescriber-commissions', 'payouts', prescriberId, page],
    queryFn: ({ signal }) =>
      api<Paginated<PrescriberPayoutDto>>('/prescriber-commissions/payouts', { query: { prescriberId: prescriberId ?? undefined, page, pageSize: 10 }, signal }),
    enabled: !!prescriberId,
    placeholderData: keepPreviousData,
  });
}

function useCommissionMutation<TVars, TResult>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      for (const key of ['prescriber-commissions', 'prescribers', 'cash-session', 'audit']) void qc.invalidateQueries({ queryKey: [key] });
    },
  });
}

export const useCreatePayout = () =>
  useCommissionMutation((body: CreatePayoutInput) => api<PrescriberPayoutDto>('/prescriber-commissions/payouts', { method: 'POST', body }));

export const useCancelPayout = () =>
  useCommissionMutation(({ id, reason }: { id: string; reason: string }) =>
    api<PrescriberPayoutDto>(`/prescriber-commissions/payouts/${id}/cancel`, { method: 'POST', body: { reason } }),
  );

export const useSetDefaultCommissionRate = () =>
  useCommissionMutation((percent: string) => api<{ percent: string }>('/prescriber-commissions/default-rate', { method: 'PUT', body: { percent } }));

export const useSetPrescriberCommissionRate = () =>
  useCommissionMutation(({ id, ...body }: { id: string; enabled: boolean; percent: string | null }) =>
    api<{ enabled: boolean; percent: string | null }>(`/prescriber-commissions/prescribers/${id}/rate`, { method: 'PUT', body }),
  );
