import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type { MyTrainingDto, TrainingAttemptResultDto, TrainingAuthorizationDto, TrainingProgressDto } from '@lims/shared';
import { api } from '@/lib/api';

export const myTrainingQuery = queryOptions({ queryKey: ['training', 'me'], queryFn: ({ signal }) => api<MyTrainingDto>('/training/me', { signal }) });
export const trainingProgressQuery = queryOptions({ queryKey: ['training', 'progress'], queryFn: ({ signal }) => api<TrainingProgressDto[]>('/training/progress', { signal }) });
export const trainingAuthorizationQuery = (id: string) =>
  queryOptions({ queryKey: ['training', 'authorization', id], queryFn: ({ signal }) => api<TrainingAuthorizationDto>(`/training/authorizations/${id}`, { signal }) });

function useTrainingMutation<TVars, TResult>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ['training'] }), qc.invalidateQueries({ queryKey: ['audit'] })]),
  });
}

export const useTrainingAttempt = () =>
  useTrainingMutation(({ lessonId, answers }: { lessonId: string; answers: number[] }) =>
    api<TrainingAttemptResultDto>(`/training/lessons/${lessonId}/attempts`, { method: 'POST', body: { answers } }),
  );
export const useAuthorizeTraining = () =>
  useTrainingMutation(({ userId, note }: { userId: string; note: string }) =>
    api<TrainingAuthorizationDto>(`/training/users/${userId}/authorizations`, { method: 'POST', body: { note } }),
  );
export const useRevokeTraining = () =>
  useTrainingMutation(({ id, reason }: { id: string; reason: string }) =>
    api<TrainingAuthorizationDto>(`/training/authorizations/${id}/revoke`, { method: 'POST', body: { reason } }),
  );
