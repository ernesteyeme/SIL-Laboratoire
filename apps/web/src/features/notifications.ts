import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { NotificationsDto } from '@lims/shared';
import { api } from '@/lib/api';

const KEY = ['notifications'] as const;

/** Notifications du service : relues toutes les 30 s (10 s tant qu'un échantillon attend sa réception) et au retour sur l'onglet. */
export function useNotifications(enabled: boolean) {
  return useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => api<NotificationsDto>('/notifications', { signal }),
    enabled,
    refetchInterval: (q) => ((q.state.data?.awaitingReception ?? 0) > 0 ? 10_000 : 30_000),
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
    staleTime: 10_000,
  });
}

export function useMarkNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids?: string[]) => api<NotificationsDto>('/notifications/read', { method: 'POST', body: ids ? { ids } : {} }),
    onSuccess: (data) => qc.setQueryData(KEY, data),
  });
}
