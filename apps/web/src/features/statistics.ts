import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query';
import type { Paginated, ReceptionRegisterRowDto, ReceptionStatsDto, ResistanceReportDto, SectionRegisterRowDto, SectionStatsDto, StatsSectionDto } from '@lims/shared';
import { api, apiBlob } from '@/lib/api';

export const statsSectionsQuery = queryOptions({
  queryKey: ['statistics', 'sections'],
  queryFn: ({ signal }) => api<StatsSectionDto[]>('/statistics/sections', { signal }),
  staleTime: 5 * 60_000,
});

export const sectionStatsQuery = (sectionId: string, from: string, to: string) =>
  queryOptions({
    queryKey: ['statistics', 'section', sectionId, from, to],
    queryFn: ({ signal }) => api<SectionStatsDto>(`/statistics/sections/${sectionId}`, { query: { from, to }, signal }),
    enabled: !!sectionId && from <= to,
    placeholderData: keepPreviousData,
  });

export interface RegisterFilter {
  from: string;
  to: string;
  page: number;
  pageSize: number;
  q: string;
  flag: 'ALL' | 'ABNORMAL' | 'CRITICAL';
}

export function useSectionRegister(sectionId: string, filter: RegisterFilter, enabled: boolean) {
  return useQuery({
    queryKey: ['statistics', 'register', sectionId, filter],
    queryFn: ({ signal }) => api<Paginated<SectionRegisterRowDto>>(`/statistics/sections/${sectionId}/register`, { query: { ...filter }, signal }),
    enabled: enabled && !!sectionId && filter.from <= filter.to,
    placeholderData: keepPreviousData,
  });
}

/** Téléchargement du classeur Excel du service. */
export async function downloadSectionXlsx(sectionId: string, from: string, to: string, name: string): Promise<void> {
  const { blob, headers } = await apiBlob(`/statistics/sections/${sectionId}/export.xlsx?from=${from}&to=${to}`);
  const match = /filename="([^"]+)"/.exec(headers.get('Content-Disposition') ?? '');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = match?.[1] ?? `statistiques-${name}-${from}_${to}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Rapport PDF A4 du service, ouvert dans un nouvel onglet (ouvert avant le téléchargement pour éviter le blocage). */
export async function openSectionPdf(sectionId: string, from: string, to: string): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const { blob } = await apiBlob(`/statistics/sections/${sectionId}/report.pdf?from=${from}&to=${to}`);
    const url = URL.createObjectURL(blob);
    if (tab) tab.location.href = url;
    else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch (error) {
    tab?.close();
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Activité de la réception (tous services)
// ---------------------------------------------------------------------------

export const receptionStatsQuery = (from: string, to: string) =>
  queryOptions({
    queryKey: ['statistics', 'reception', from, to],
    queryFn: ({ signal }) => api<ReceptionStatsDto>('/statistics/reception', { query: { from, to }, signal }),
    enabled: from <= to,
    placeholderData: keepPreviousData,
  });

export interface ReceptionRegisterFilter {
  from: string;
  to: string;
  page: number;
  pageSize: number;
  q: string;
  cancelled: 'EXCLUDE' | 'ONLY';
}

export function useReceptionRegister(filter: ReceptionRegisterFilter, enabled: boolean) {
  return useQuery({
    queryKey: ['statistics', 'reception-register', filter],
    queryFn: ({ signal }) => api<Paginated<ReceptionRegisterRowDto>>('/statistics/reception/register', { query: { ...filter }, signal }),
    enabled: enabled && filter.from <= filter.to,
    placeholderData: keepPreviousData,
  });
}

export async function downloadReceptionXlsx(from: string, to: string): Promise<void> {
  const { blob, headers } = await apiBlob(`/statistics/reception/export.xlsx?from=${from}&to=${to}`);
  const match = /filename="([^"]+)"/.exec(headers.get('Content-Disposition') ?? '');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = match?.[1] ?? `statistiques-reception-${from}_${to}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function openReceptionPdf(from: string, to: string): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const { blob } = await apiBlob(`/statistics/reception/report.pdf?from=${from}&to=${to}`);
    const url = URL.createObjectURL(blob);
    if (tab) tab.location.href = url;
    else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch (error) {
    tab?.close();
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Résistances aux antibiotiques
// ---------------------------------------------------------------------------

export interface ResistanceFilter {
  from: string;
  to: string;
  sectionId?: string;
  isolates: 'FIRST' | 'ALL';
}
const resistanceParams = (f: ResistanceFilter) => new URLSearchParams({ from: f.from, to: f.to, isolates: f.isolates, ...(f.sectionId ? { sectionId: f.sectionId } : {}) }).toString();

export const resistanceQuery = (filter: ResistanceFilter) =>
  queryOptions({
    queryKey: ['statistics', 'resistance', filter],
    queryFn: ({ signal }) => api<ResistanceReportDto>('/statistics/resistance', { query: { ...filter }, signal }),
    enabled: filter.from <= filter.to,
    placeholderData: keepPreviousData,
  });

export async function downloadResistanceXlsx(filter: ResistanceFilter): Promise<void> {
  const { blob } = await apiBlob(`/statistics/resistance/export.xlsx?${resistanceParams(filter)}`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `resistances-${filter.from}_${filter.to}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function openResistancePdf(filter: ResistanceFilter): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const { blob } = await apiBlob(`/statistics/resistance/report.pdf?${resistanceParams(filter)}`);
    const url = URL.createObjectURL(blob);
    if (tab) tab.location.href = url;
    else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch (error) {
    tab?.close();
    throw error;
  }
}
