import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateEquipmentInput, EquipmentDto, UpdateEquipmentInput } from '@lims/shared';
import { api } from '@/lib/api';

/** Appareils et techniques (filtrés par service ; `activeOnly` pour la saisie des résultats). */
export function useEquipment(sectionId?: string, activeOnly = false, enabled = true) {
  return useQuery({
    queryKey: ['equipment', sectionId ?? 'all', activeOnly],
    queryFn: ({ signal }) => api<EquipmentDto[]>('/equipment', { query: { sectionId, active: activeOnly ? 'true' : undefined }, signal }),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useCreateEquipment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateEquipmentInput) => api<EquipmentDto>('/equipment', { method: 'POST', body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['equipment'] }),
  });
}

export function useUpdateEquipment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateEquipmentInput }) => api<EquipmentDto>(`/equipment/${id}`, { method: 'PATCH', body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['equipment'] }),
  });
}

/** Dernier appareil choisi par service, sur ce poste (proposé par défaut à la saisie suivante). */
const lastKey = (sectionId: string) => `lims.equipment.${sectionId}`;
export function lastEquipmentOf(sectionId: string): string | null {
  try {
    return localStorage.getItem(lastKey(sectionId));
  } catch {
    return null;
  }
}
export function rememberEquipment(sectionId: string, equipmentId: string | null): void {
  try {
    if (equipmentId) localStorage.setItem(lastKey(sectionId), equipmentId);
  } catch {
    /* stockage indisponible : sans conséquence */
  }
}
