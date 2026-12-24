import { Plus, X } from 'lucide-react';
import { useEffect, useState, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { ORDER_ENTRY_ROLES } from '@/auth/navigation';
import { useAuth } from '@/auth/useAuth';
import { TextField } from '@/components/ui/Field';
import { usePrescribers } from '@/features/prescribers';
import { PrescriberFormModal } from './PrescriberFormModal';

/** Prescripteur choisi : identifiant, nom affiché et structure. */
export interface PrescriberRef {
  id: string;
  displayName: string;
  facility: string | null;
}

const stop = (e: SyntheticEvent) => e.stopPropagation();
/** React fait remonter les événements d'un portail : Échap (« cancel », absent des types d'un div) fermerait aussi la fiche patient. */
const isolated = { onSubmit: stop, onKeyDown: stop, onClick: stop, onCancel: stop };

/** Recherche d'un prescripteur actif (médecin ou structure), facultatif. Absent de la liste, il s'ajoute ici. */
export function PrescriberPicker({ prescriber, onChange }: { prescriber: PrescriberRef | null; onChange: (p: PrescriberRef | null) => void }) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [adding, setAdding] = useState(false);
  const canAdd = useAuth().hasRole(...ORDER_ENTRY_ROLES);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 300);
    return () => clearTimeout(t);
  }, [q]);
  const results = usePrescribers({ page: 1, pageSize: 6, q: debounced, status: 'active' });

  if (prescriber) {
    return (
      <div>
        <span className="mb-1 block text-sm font-medium text-slate-700">Prescripteur</span>
        <div className="flex items-center justify-between rounded-md border border-slate-300 px-3 py-2 text-sm">
          <span>
            {prescriber.displayName}
            {prescriber.facility && <span className="text-slate-500"> · {prescriber.facility}</span>}
          </span>
          <button type="button" onClick={() => onChange(null)} className="text-slate-400 hover:text-slate-700" aria-label="Retirer le prescripteur">
            <X className="size-4" />
          </button>
        </div>
      </div>
    );
  }
  return (
    <div>
      <TextField label="Prescripteur (facultatif)" placeholder="Rechercher un médecin ou une structure" value={q} onChange={(e) => setQ(e.target.value)} />
      {debounced.trim().length >= 2 && (
        <ul className="mt-1 divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
          {results.data?.items.length === 0 && <li className="p-2 text-slate-500">Aucun prescripteur trouvé.</li>}
          {results.data?.items.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => {
                  onChange({ id: p.id, displayName: p.displayName, facility: p.facility ?? null });
                  setQ('');
                }} className="w-full p-2 text-left hover:bg-slate-50">
                {p.displayName}
                {p.facility && <span className="text-xs text-slate-500"> · {p.facility}</span>}
              </button>
            </li>
          ))}
          {/* Proposé après la recherche seulement : on vérifie d'abord que le prescripteur n'existe pas déjà. */}
          {canAdd && results.data && !results.isFetching && (
            <li>
              <button type="button" onClick={() => setAdding(true)} className="flex w-full items-center gap-1 p-2 text-left font-medium text-brand-700 hover:bg-slate-50">
                <Plus className="size-4" aria-hidden /> Ajouter un prescripteur
              </button>
            </li>
          )}
        </ul>
      )}
      {/* Hors du formulaire patient (portail) ; ses événements ne doivent pas l'enregistrer ni le fermer. */}
      {adding &&
        createPortal(
          <div {...isolated}>
            <PrescriberFormModal
              open
              prescriber={null}
              initialName={q.trim()}
              onClose={() => setAdding(false)}
              onSaved={(p) => {
                onChange({ id: p.id, displayName: p.displayName, facility: p.facility ?? null });
                setQ('');
              }}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}
