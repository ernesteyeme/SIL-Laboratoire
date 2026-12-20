import { queryOptions, useMutation } from '@tanstack/react-query';
import type { SetupCompleteInput, SetupResultDto, SetupStatusDto, VersionDto } from '@lims/shared';
import { api } from '@/lib/api';

export const setupStatusQuery = queryOptions({
  queryKey: ['setup', 'status'],
  queryFn: ({ signal }) => api<SetupStatusDto>('/setup/status', { signal }),
  staleTime: 30_000,
  retry: 1,
});

export const versionQuery = queryOptions({
  queryKey: ['setup', 'version'],
  queryFn: ({ signal }) => api<VersionDto>('/setup/version', { signal }),
  // Relu régulièrement et au retour sur l'onglet : une mise à jour du serveur est détectée sans recharger.
  staleTime: 60_000,
  refetchInterval: 5 * 60_000,
  refetchOnWindowFocus: true,
});

export const useVerifySetupToken = () => useMutation({ mutationFn: (token: string) => api<void>('/setup/verify-token', { method: 'POST', body: { token } }) });

export const useCompleteSetup = () => useMutation({ mutationFn: (body: SetupCompleteInput) => api<SetupResultDto>('/setup/complete', { method: 'POST', body }) });

/** Version affichée aux utilisateurs (sans l'identifiant technique du commit). */
export const formatVersion = (v: Pick<VersionDto, 'version'> | undefined) => (v ? `SmartLIS v${__DISPLAY_VERSION__}` : '');
