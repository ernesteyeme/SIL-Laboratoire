import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type { ActivityCountsDto, ActivityResetDto, ActivityResetInput, LabLogoInput, LabSettingsDto, LabSettingsFormValues } from '@lims/shared';
import { api, apiBlob } from '@/lib/api';

export const settingsQuery = queryOptions({
  queryKey: ['settings', 'lab'],
  queryFn: ({ signal }) => api<LabSettingsDto>('/settings/lab', { signal }),
  staleTime: 5 * 60_000,
});

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: LabSettingsFormValues) => api<LabSettingsDto>('/settings/lab', { method: 'PUT', body }),
    onSuccess: (data) => {
      qc.setQueryData(settingsQuery.queryKey, data);
      void qc.invalidateQueries({ queryKey: ['audit'] });
    },
  });
}

// ---------------------------------------------------------------------------
// Logo du laboratoire (en-tête des résultats imprimés)
// ---------------------------------------------------------------------------

/** Aperçu du logo : URL d'objet (null si aucun logo). Rechargé après chaque changement. */
export const labLogoQuery = (enabled: boolean) =>
  queryOptions({
    queryKey: ['settings', 'lab-logo'],
    queryFn: async () => {
      const { blob } = await apiBlob('/settings/lab/logo');
      return URL.createObjectURL(blob);
    },
    enabled,
    staleTime: Infinity,
  });

function useLogoMutation<TVars>(fn: (vars: TVars) => Promise<LabSettingsDto>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data) => {
      qc.setQueryData(settingsQuery.queryKey, data);
      void qc.invalidateQueries({ queryKey: ['settings', 'lab-logo'] });
      void qc.invalidateQueries({ queryKey: ['audit'] });
    },
  });
}

export const useUploadLogo = () =>
  useLogoMutation((body: LabLogoInput) => api<LabSettingsDto>('/settings/lab/logo', { method: 'PUT', body }));
export const useDeleteLogo = () => useLogoMutation(() => api<LabSettingsDto>('/settings/lab/logo', { method: 'DELETE' }));

// ---------------------------------------------------------------------------
// Remise à zéro des données d'activité
// ---------------------------------------------------------------------------

export const activityCountsQuery = (enabled: boolean) =>
  queryOptions({
    queryKey: ['settings', 'activity-data'],
    queryFn: ({ signal }) => api<ActivityCountsDto>('/settings/activity-data', { signal }),
    enabled,
    staleTime: 0,
  });

export function useResetActivity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ActivityResetInput) => api<ActivityResetDto>('/settings/activity-data/reset', { method: 'POST', body }),
    // Toutes les listes déjà chargées sont périmées.
    onSuccess: () => {
      void qc.invalidateQueries();
    },
  });
}
