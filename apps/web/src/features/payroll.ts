import { keepPreviousData, queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AuditLogDto,
  CreatePayrollAdvanceInput,
  CreatePayrollAgentInput,
  CreatePayrollPeriodInput,
  Paginated,
  PayrollAdvanceDto,
  PayrollAgentDto,
  PayrollGradeDto,
  PayrollGradeInput,
  PayrollLinkableUserDto,
  PayrollOverviewDto,
  PayrollPeriodDto,
  PayrollPointValueDto,
  PayrollPointValueInput,
  PayrollScaleDto,
  PayrollScaleInput,
  UpdatePayrollAgentInput,
  UpdatePayrollPeriodInput,
  UpdatePayrollSlipInput,
} from '@lims/shared';
import { api, apiBlob } from '@/lib/api';

const list = <T>(key: string, path: string) => queryOptions({ queryKey: ['payroll', key], queryFn: ({ signal }) => api<T>(`/payroll/${path}`, { signal }) });

export const payrollOverviewQuery = list<PayrollOverviewDto>('overview', 'periods');
export const payrollAgentsQuery = list<PayrollAgentDto[]>('agents', 'agents');
export const payrollGradesQuery = list<PayrollGradeDto[]>('grades', 'grades');
export const payrollPointValuesQuery = list<PayrollPointValueDto[]>('point-values', 'point-values');
export const payrollAdvancesQuery = list<PayrollAdvanceDto[]>('advances', 'advances');
export const payrollLinkableUsersQuery = list<PayrollLinkableUserDto[]>('linkable-users', 'linkable-users');
export const payrollPeriodQuery = (period: string) =>
  queryOptions({ queryKey: ['payroll', 'period', period], queryFn: ({ signal }) => api<PayrollPeriodDto>(`/payroll/periods/${period}`, { signal }) });
export const payrollScalesQuery = (agentId: string) =>
  queryOptions({ queryKey: ['payroll', 'scales', agentId], queryFn: ({ signal }) => api<PayrollScaleDto[]>(`/payroll/agents/${agentId}/scales`, { signal }) });

export function usePayrollAudit(page: number) {
  return useQuery({
    queryKey: ['payroll', 'audit', page],
    queryFn: ({ signal }) => api<Paginated<AuditLogDto>>('/payroll/audit', { query: { page, pageSize: 25 }, signal }),
    placeholderData: keepPreviousData,
  });
}

/** Un changement de barème, d'agent ou d'avance recalcule aussi le brouillon : toutes les données de paie sont rechargées. */
function usePayrollMutation<TVars, TResult>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    // Même en cas d'échec : un conflit à la clôture signifie que le brouillon affiché est périmé.
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ['payroll'] }), qc.invalidateQueries({ queryKey: ['audit'] })]),
  });
}

export const useCreatePayrollAgent = () => usePayrollMutation((body: CreatePayrollAgentInput) => api<PayrollAgentDto>('/payroll/agents', { method: 'POST', body }));
export const useUpdatePayrollAgent = () =>
  usePayrollMutation(({ id, body }: { id: string; body: UpdatePayrollAgentInput }) => api<PayrollAgentDto>(`/payroll/agents/${id}`, { method: 'PUT', body }));
export const useAssignPayrollScale = () =>
  usePayrollMutation(({ id, body }: { id: string; body: PayrollScaleInput }) => api<PayrollAgentDto>(`/payroll/agents/${id}/scales`, { method: 'POST', body }));
export const useSavePayrollGrade = () =>
  usePayrollMutation(({ id, body }: { id?: string; body: PayrollGradeInput }) =>
    api<PayrollGradeDto>(id ? `/payroll/grades/${id}` : '/payroll/grades', { method: id ? 'PUT' : 'POST', body }),
  );
export const useSetPayrollPointValue = () => usePayrollMutation((body: PayrollPointValueInput) => api<PayrollPointValueDto[]>('/payroll/point-values', { method: 'POST', body }));
export const useCreatePayrollAdvance = () => usePayrollMutation((body: CreatePayrollAdvanceInput) => api<PayrollAdvanceDto>('/payroll/advances', { method: 'POST', body }));
export const useCancelPayrollAdvance = () =>
  usePayrollMutation(({ id, reason }: { id: string; reason: string }) => api<PayrollAdvanceDto>(`/payroll/advances/${id}/cancel`, { method: 'POST', body: { reason } }));

export const useCreatePayrollPeriod = () => usePayrollMutation((body: CreatePayrollPeriodInput) => api<PayrollPeriodDto>('/payroll/periods', { method: 'POST', body }));
export const useUpdatePayrollPeriod = () =>
  usePayrollMutation(({ period, body }: { period: string; body: UpdatePayrollPeriodInput }) => api<PayrollPeriodDto>(`/payroll/periods/${period}`, { method: 'PUT', body }));
export const useUpdatePayrollSlip = () =>
  usePayrollMutation(({ period, slipId, body }: { period: string; slipId: string; body: UpdatePayrollSlipInput }) =>
    api<PayrollPeriodDto>(`/payroll/periods/${period}/slips/${slipId}`, { method: 'PUT', body }),
  );
export const useDiscardPayrollPeriod = () =>
  usePayrollMutation(({ period, reason }: { period: string; reason: string }) => api<void>(`/payroll/periods/${period}/discard`, { method: 'POST', body: { reason } }));
export const useClosePayrollPeriod = () =>
  usePayrollMutation(({ period, fingerprint }: { period: string; fingerprint: string }) =>
    api<PayrollPeriodDto>(`/payroll/periods/${period}/close`, { method: 'POST', body: { fingerprint } }),
  );

/** PDF ouvert dans un nouvel onglet (ouvert avant le téléchargement pour éviter le blocage du navigateur). */
export async function openPayrollPdf(path: string): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const { blob } = await apiBlob(`/payroll/periods/${path}`);
    const url = URL.createObjectURL(blob);
    if (tab) tab.location.href = url;
    else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch (error) {
    tab?.close();
    throw error;
  }
}

export async function downloadPayrollXlsx(period: string): Promise<void> {
  const { blob } = await apiBlob(`/payroll/periods/${period}/report.xlsx`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `etat-paie_${period}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
