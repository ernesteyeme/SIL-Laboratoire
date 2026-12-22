import { keepPreviousData, queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CatalogImportInput,
  CatalogImportReportDto,
  CreateExamInput,
  CreatePanelInput,
  PanelDto,
  UpdatePanelInput,
  CreateLabSectionInput,
  CreateParameterInput,
  CreateSampleTypeInput,
  ExamDetailDto,
  ExamListItemDto,
  ExamParameterDto,
  LabSectionDto,
  Paginated,
  ReferenceRangeDto,
  ReferenceRangeInput,
  SampleTypeDto,
  UpdateExamInput,
  UpdateLabSectionInput,
  UpdateParameterInput,
  UpdateSampleTypeInput,
} from '@lims/shared';
import { api, apiBlob } from '@/lib/api';

export const sectionsQuery = queryOptions({
  queryKey: ['catalog', 'sections'],
  queryFn: ({ signal }) => api<LabSectionDto[]>('/catalog/sections', { signal }),
});

export const sampleTypesQuery = queryOptions({
  queryKey: ['catalog', 'sample-types'],
  queryFn: ({ signal }) => api<SampleTypeDto[]>('/catalog/sample-types', { signal }),
});

export interface ExamsFilter {
  page: number;
  pageSize: number;
  q?: string;
  sectionId?: string;
  status: 'active' | 'inactive' | 'all';
}

export function useExams(filter: ExamsFilter) {
  return useQuery({
    queryKey: ['catalog', 'exams', filter],
    queryFn: ({ signal }) => api<Paginated<ExamListItemDto>>('/catalog/exams', { query: { ...filter }, signal }),
    placeholderData: keepPreviousData,
  });
}

/** Tous les examens actifs, sans limite de page (choix des examens à la réception). */
export const orderableExamsQuery = queryOptions({
  queryKey: ['catalog', 'exams', 'orderable'],
  queryFn: async ({ signal }) => {
    const pageSize = 100;
    const items: ExamListItemDto[] = [];
    for (let page = 1; ; page++) {
      const res = await api<Paginated<ExamListItemDto>>('/catalog/exams', { query: { page, pageSize, status: 'active' }, signal });
      items.push(...res.items);
      if (res.items.length < pageSize || items.length >= res.total) return items;
    }
  },
});

export const examQuery = (id: string) =>
  queryOptions({
    queryKey: ['catalog', 'exam', id],
    queryFn: ({ signal }) => api<ExamDetailDto>(`/catalog/exams/${id}`, { signal }),
  });

/** Toute écriture au catalogue invalide l'ensemble du cache catalogue et l'audit. */
function useCatalogMutation<TVars, TResult>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['catalog'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
    },
  });
}

export const useCreateSection = () =>
  useCatalogMutation((body: CreateLabSectionInput) => api<LabSectionDto>('/catalog/sections', { method: 'POST', body }));
export const useUpdateSection = () =>
  useCatalogMutation(({ id, body }: { id: string; body: UpdateLabSectionInput }) =>
    api<LabSectionDto>(`/catalog/sections/${id}`, { method: 'PATCH', body }),
  );

export const useCreateSampleType = () =>
  useCatalogMutation((body: CreateSampleTypeInput) => api<SampleTypeDto>('/catalog/sample-types', { method: 'POST', body }));
export const useUpdateSampleType = () =>
  useCatalogMutation(({ id, body }: { id: string; body: UpdateSampleTypeInput }) =>
    api<SampleTypeDto>(`/catalog/sample-types/${id}`, { method: 'PATCH', body }),
  );

export const useCreateExam = () =>
  useCatalogMutation((body: CreateExamInput) => api<ExamDetailDto>('/catalog/exams', { method: 'POST', body }));
export const useUpdateExam = () =>
  useCatalogMutation(({ id, body }: { id: string; body: UpdateExamInput }) =>
    api<ExamDetailDto>(`/catalog/exams/${id}`, { method: 'PATCH', body }),
  );

export const useCreateParameter = () =>
  useCatalogMutation(({ examId, body }: { examId: string; body: CreateParameterInput }) =>
    api<ExamParameterDto>(`/catalog/exams/${examId}/parameters`, { method: 'POST', body }),
  );
export const useUpdateParameter = () =>
  useCatalogMutation(({ id, body }: { id: string; body: UpdateParameterInput }) =>
    api<ExamParameterDto>(`/catalog/parameters/${id}`, { method: 'PATCH', body }),
  );

export const useSaveRange = () =>
  useCatalogMutation(({ parameterId, rangeId, body }: { parameterId: string; rangeId?: string; body: ReferenceRangeInput }) =>
    rangeId
      ? api<ReferenceRangeDto>(`/catalog/reference-ranges/${rangeId}`, { method: 'PUT', body })
      : api<ReferenceRangeDto>(`/catalog/parameters/${parameterId}/reference-ranges`, { method: 'POST', body }),
  );
export const useDeleteRange = () =>
  useCatalogMutation(({ id, reason }: { id: string; reason: string }) =>
    api<void>(`/catalog/reference-ranges/${id}`, { method: 'DELETE', body: { reason } }),
  );

// ---------------------------------------------------------------------------
// Import / export en masse (classeur Excel)
// ---------------------------------------------------------------------------

/** Télécharge le modèle d'import (vide) ou l'export du catalogue actuel (pré-rempli). */
export async function downloadCatalogTemplate(prefill: boolean): Promise<void> {
  const { blob } = await apiBlob(`/catalog/import/template${prefill ? '?prefill=true' : ''}`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = prefill ? `catalogue_${new Date().toISOString().slice(0, 10)}.xlsx` : 'modele_import_catalogue.xlsx';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Contenu d'un fichier en base64 (sans l'en-tête data:). */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('Lecture du fichier impossible.'));
    reader.readAsDataURL(file);
  });
}

export const useCatalogImportPreview = () =>
  useMutation({ mutationFn: (body: CatalogImportInput) => api<CatalogImportReportDto>('/catalog/import/preview', { method: 'POST', body }) });

export function useCatalogImportApply() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CatalogImportInput) => api<CatalogImportReportDto>('/catalog/import/apply', { method: 'POST', body }),
    onSuccess: (r) => {
      if (r.applied) for (const key of ['catalog', 'audit']) void qc.invalidateQueries({ queryKey: [key] });
    },
  });
}

// --- Bilans (profils d'examens) ---------------------------------------------------

export const panelsQuery = (status: 'active' | 'inactive' | 'all' = 'active') =>
  queryOptions({
    queryKey: ['catalog', 'panels', status],
    queryFn: ({ signal }) => api<PanelDto[]>('/catalog/panels', { query: { status }, signal }),
  });

export const useCreatePanel = () => useCatalogMutation((body: CreatePanelInput) => api<PanelDto>('/catalog/panels', { method: 'POST', body }));
export const useUpdatePanel = () =>
  useCatalogMutation(({ id, body }: { id: string; body: UpdatePanelInput }) => api<PanelDto>(`/catalog/panels/${id}`, { method: 'PATCH', body }));
