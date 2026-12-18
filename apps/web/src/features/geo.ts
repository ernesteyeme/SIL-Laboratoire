import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { GeoImportInput, GeoImportReportDto, GeoSummaryDto } from '@lims/shared';
import { api } from '@/lib/api';

/** Zones de santé d'une province (référentiel importé). */
export function useHealthZones(province: string | null | undefined) {
  return useQuery({
    queryKey: ['geo', 'zones', province],
    queryFn: ({ signal }) => api<string[]>('/geo/zones', { query: { province: province! }, signal }),
    enabled: !!province,
    staleTime: 10 * 60_000,
  });
}

/** ESS d'une zone de santé. */
export function useHealthFacilities(province: string | null | undefined, zone: string | null | undefined) {
  return useQuery({
    queryKey: ['geo', 'facilities', province, zone],
    queryFn: ({ signal }) => api<string[]>('/geo/facilities', { query: { province: province!, zone: zone! }, signal }),
    enabled: !!province && !!zone,
    staleTime: 10 * 60_000,
  });
}

export const geoSummaryQuery = queryOptions({
  queryKey: ['geo', 'summary'],
  queryFn: ({ signal }) => api<GeoSummaryDto>('/geo/summary', { signal }),
});

export const useGeoImportPreview = () =>
  useMutation({ mutationFn: (body: GeoImportInput) => api<GeoImportReportDto>('/geo/import/preview', { method: 'POST', body }) });

export function useGeoImportApply() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: GeoImportInput) => api<GeoImportReportDto>('/geo/import/apply', { method: 'POST', body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['geo'] }),
  });
}
