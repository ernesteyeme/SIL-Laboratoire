import { keepPreviousData, queryOptions, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  AcknowledgeAlertInput,
  AnalysisItemDto,
  OrderResultsDto,
  Paginated,
  ReportDto,
  SaveAntibiogramBody,
  SaveResultsInput,
  ValidationInput,
  WorklistItemDto,
} from '@lims/shared';
import { api, apiBlob } from '@/lib/api';

export type WorklistStatus = 'TO_ENTER' | 'ENTERED' | 'VALIDATED';

export interface WorklistFilter {
  page: number;
  pageSize: number;
  status: WorklistStatus;
  sectionId?: string;
  q?: string;
}

export function useWorklist(filter: WorklistFilter) {
  return useQuery({
    queryKey: ['worklist', filter],
    queryFn: ({ signal }) => api<Paginated<WorklistItemDto>>('/results/worklist', { query: { ...filter }, signal }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
}

/** Examens proposés en une fois à la validation groupée (taille de page maximale de l'API). */
export const BULK_VALIDATION_MAX = 100;

/** Examens à valider, avec leurs valeurs. Toujours relus à l'ouverture, jamais rafraîchis pendant le contrôle. */
export const bulkValidationQuery = (filter: Pick<WorklistFilter, 'sectionId' | 'q'>) =>
  queryOptions({
    queryKey: ['bulk-validation', filter],
    queryFn: ({ signal }) =>
      api<Paginated<WorklistItemDto>>('/results/worklist', { query: { ...filter, status: 'ENTERED', page: 1, pageSize: BULK_VALIDATION_MAX }, signal }),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

export const orderResultsQuery = (orderId: string) =>
  queryOptions({
    queryKey: ['order-results', orderId],
    queryFn: ({ signal }) => api<OrderResultsDto>(`/results/orders/${orderId}`, { signal }),
  });

/** À appeler après toute écriture sur les résultats. */
export function invalidateResults(qc: QueryClient): void {
  for (const key of ['order-results', 'worklist', 'orders', 'order', 'audit']) void qc.invalidateQueries({ queryKey: [key] });
}

/** Validation d'un examen, sans commentaire (validation groupée). */
export const validateItem = (itemId: string) => api<AnalysisItemDto>(`/results/items/${itemId}/validation`, { method: 'POST', body: {} });

function useResultsMutation<TVars, TResult>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      invalidateResults(qc);
    },
  });
}

export const useSaveResults = () =>
  useResultsMutation(({ itemId, body }: { itemId: string; body: SaveResultsInput }) =>
    api<AnalysisItemDto>(`/results/items/${itemId}`, { method: 'PUT', body }),
  );
export const useSaveAntibiogram = () =>
  useResultsMutation(({ itemId, body }: { itemId: string; body: SaveAntibiogramBody }) =>
    api<AnalysisItemDto>(`/results/items/${itemId}/antibiogram`, { method: 'PUT', body }),
  );
/** Validation des résultats (étape unique : il n'y a plus de validation biologique). */
export const useValidateResults = () =>
  useResultsMutation(({ itemId, body }: { itemId: string; body: ValidationInput }) =>
    api<AnalysisItemDto>(`/results/items/${itemId}/validation`, { method: 'POST', body }),
  );
export const useReturnToEntry = () =>
  useResultsMutation(({ itemId, reason }: { itemId: string; reason: string }) =>
    api<AnalysisItemDto>(`/results/items/${itemId}/return`, { method: 'POST', body: { reason } }),
  );
export const useAmend = () =>
  useResultsMutation(({ itemId, reason }: { itemId: string; reason: string }) =>
    api<AnalysisItemDto>(`/results/items/${itemId}/amend`, { method: 'POST', body: { reason } }),
  );
export const useAcknowledgeAlert = () =>
  useResultsMutation(({ alertId, body }: { alertId: string; body: AcknowledgeAlertInput }) =>
    api<AnalysisItemDto>(`/results/alerts/${alertId}/acknowledge`, { method: 'POST', body }),
  );
export const useIssuePartialReport = () =>
  useResultsMutation((orderId: string) => api<ReportDto>(`/reports/orders/${orderId}/partial`, { method: 'POST' }));

/** Ouvre un PDF servi par l'API dans un nouvel onglet (ouvert avant le téléchargement pour éviter le blocage). */
async function openPdf(path: string): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const { blob } = await apiBlob(path);
    const url = URL.createObjectURL(blob);
    if (tab) tab.location.href = url;
    else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch (error) {
    tab?.close();
    throw error;
  }
}

/** « Imprimer les résultats » : examens validés de la demande que l'utilisateur est habilité à voir. */
export function openResultsPrint(orderId: string): Promise<void> {
  return openPdf(`/reports/orders/${orderId}/print`);
}

/** Liste de transmission des échantillons demandés sur la période (un service, ou tous ceux de l'utilisateur). */
export function openTransmissionList(filter: { sectionId?: string; from: string; to: string }): Promise<void> {
  const query = new URLSearchParams({ from: filter.from, to: filter.to });
  if (filter.sectionId) query.set('sectionId', filter.sectionId);
  return openPdf(`/results/transmission-list.pdf?${query.toString()}`);
}

/**
 * Ouvre le PDF archivé dans un nouvel onglet. L'onglet est ouvert avant le téléchargement
 * (sinon les navigateurs bloquent la fenêtre surgissante), puis reçoit le document.
 */
export async function openReportPdf(report: Pick<ReportDto, 'id' | 'number'>): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const { blob } = await apiBlob(`/reports/${report.id}/pdf`);
    const url = URL.createObjectURL(blob);
    if (tab) tab.location.href = url;
    else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch (error) {
    tab?.close();
    throw error;
  }
}
