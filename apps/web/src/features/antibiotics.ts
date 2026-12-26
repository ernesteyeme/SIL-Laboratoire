import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AntibioticDto, CreateAntibioticInput, UpdateAntibioticInput } from '@lims/shared';
import { api } from '@/lib/api';

export function useAntibiotics(enabled = true) {
  return useQuery({ queryKey: ['antibiotics'], queryFn: ({ signal }) => api<AntibioticDto[]>('/antibiotics', { signal }), enabled, staleTime: 5 * 60_000 });
}
export function useCreateAntibiotic() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateAntibioticInput) => api<AntibioticDto>('/antibiotics', { method: 'POST', body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['antibiotics'] }),
  });
}
export function useUpdateAntibiotic() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateAntibioticInput }) => api<AntibioticDto>(`/antibiotics/${id}`, { method: 'PATCH', body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['antibiotics'] }),
  });
}
