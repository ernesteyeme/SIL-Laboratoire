import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type { ComplementaryFormDto, ComplementaryFormKind, SaveComplementaryFormInput } from '@lims/shared';
import { api, apiBlob } from '@/lib/api';

/** Fiche d'un examen (personnel du service seulement). Pas de relecture automatique : une saisie peut être en cours. */
export const complementaryFormQuery = (itemId: string) =>
  queryOptions({
    queryKey: ['complementary-form', itemId],
    queryFn: ({ signal }) => api<ComplementaryFormDto>(`/complementary-forms/items/${itemId}`, { signal }),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

export const complementaryFormKindsQuery = queryOptions({
  queryKey: ['complementary-form-kinds'],
  queryFn: ({ signal }) => api<ComplementaryFormKind[]>('/complementary-forms/kinds', { signal }),
});

export function useSaveComplementaryForm(itemId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SaveComplementaryFormInput) => api<ComplementaryFormDto>(`/complementary-forms/items/${itemId}`, { method: 'PUT', body }),
    onSuccess: (saved) => {
      qc.setQueryData(complementaryFormQuery(itemId).queryKey, saved);
      void qc.invalidateQueries({ queryKey: ['worklist'] });
    },
  });
}

export async function downloadComplementaryForms(kind: ComplementaryFormKind, from: string, to: string): Promise<void> {
  const { blob, headers } = await apiBlob(`/complementary-forms/export.xlsx?kind=${kind}&from=${from}&to=${to}`);
  const match = /filename="([^"]+)"/.exec(headers.get('Content-Disposition') ?? '');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = match?.[1] ?? `fiches-${kind}-${from}_${to}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
