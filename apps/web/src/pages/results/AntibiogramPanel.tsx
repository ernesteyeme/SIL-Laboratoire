import { Pill, Plus, Save, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  ANTIBIOGRAM_INTERPRETATIONS,
  ANTIBIOGRAM_MAX_ISOLATES,
  ANTIBIOGRAM_STANDARD_LABELS,
  ANTIBIOGRAM_STANDARDS,
  GERM_SUGGESTIONS,
  interpretationLabel,
  normalizeMic,
  type AnalysisItemDto,
  type AntibiogramInterpretation,
  type AntibiogramStandard,
  type AntibioticDto,
  type IsolateDto,
} from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/Field';
import { Alert } from '@/components/ui/feedback';
import { useAntibiotics } from '@/features/antibiotics';
import { useSaveAntibiogram } from '@/features/results';
import { cn, errorMessage, formatDateTime } from '@/lib/utils';

interface LineDraft {
  interpretation: AntibiogramInterpretation | '';
  diameter: string;
  mic: string;
}
interface IsolateDraft {
  key: number;
  germ: string;
  count: string;
  standard: AntibiogramStandard | '';
  comment: string;
  lines: Record<string, LineDraft>;
}
const EMPTY: LineDraft = { interpretation: '', diameter: '', mic: '' };
const TONES: Record<AntibiogramInterpretation, string> = {
  S: 'border-emerald-700 bg-emerald-700 text-white',
  I: 'border-amber-500 bg-amber-500 text-slate-900',
  R: 'border-red-700 bg-red-700 text-white',
};

/** Dernier référentiel choisi sur ce poste. */
const STANDARD_KEY = 'lims.antibiogram.standard';
function lastStandard(): AntibiogramStandard | '' {
  try {
    const v = localStorage.getItem(STANDARD_KEY);
    return ANTIBIOGRAM_STANDARDS.find((s) => s === v) ?? '';
  } catch {
    return '';
  }
}

let nextKey = 1;
const toDraft = (i: IsolateDto): IsolateDraft => ({
  key: nextKey++,
  germ: i.germ,
  count: i.count ?? '',
  standard: i.standard,
  comment: i.comment ?? '',
  lines: Object.fromEntries(i.lines.map((l) => [l.antibioticId, { interpretation: l.interpretation, diameter: l.diameter === null ? '' : String(l.diameter), mic: l.mic ?? '' }])),
});
const isUsed = (l: LineDraft) => l.interpretation !== '' || l.diameter.trim() !== '' || l.mic.trim() !== '';

/** Première erreur d'un germe, en clair ; null si tout est correct. */
function problemOf(d: IsolateDraft, names: Map<string, string>): string | null {
  if (d.germ.trim().length < 2) return 'Indiquez le germe isolé.';
  if (!d.standard) return 'Choisissez le référentiel d’interprétation.';
  const used = Object.entries(d.lines).filter(([, l]) => isUsed(l));
  if (used.length === 0) return 'Renseignez au moins un antibiotique.';
  for (const [id, l] of used) {
    const name = names.get(id) ?? 'Antibiotique';
    if (!l.interpretation) return `${name} : choisissez S, I ou R.`;
    if (l.diameter.trim() && !/^\d{1,2}$/.test(l.diameter.trim())) return `${name} : diamètre en mm, nombre entier.`;
    if (l.mic.trim() && normalizeMic(l.mic) === null) return `${name} : CMI attendue sous la forme 0,5 ou ≤0,25.`;
  }
  return null;
}

/** Germes isolés et antibiogramme d'un examen. Le parent change la clé quand les germes enregistrés changent. */
export function AntibiogramPanel({
  item,
  editable,
  onDirtyChange,
  onNotice,
}: {
  item: AnalysisItemDto;
  editable: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onNotice: (text: string, tone?: 'success' | 'error') => void;
}) {
  const [drafts, setDrafts] = useState<IsolateDraft[]>(() => item.isolates.map(toDraft));
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const antibiotics = useAntibiotics(editable && drafts.length > 0);
  const save = useSaveAntibiogram();

  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  // Antibiotiques actifs, plus ceux déjà saisis et désactivés depuis.
  const list = useMemo<Pick<AntibioticDto, 'id' | 'name' | 'family'>[]>(() => {
    const active = (antibiotics.data ?? []).filter((a) => a.isActive);
    const known = new Set(active.map((a) => a.id));
    const kept = new Map(item.isolates.flatMap((i) => i.lines).filter((l) => !known.has(l.antibioticId)).map((l) => [l.antibioticId, { id: l.antibioticId, name: l.name, family: l.family }]));
    return [...active, ...kept.values()];
  }, [antibiotics.data, item.isolates]);

  if (!editable) return <AntibiogramView isolates={item.isolates} />;

  const change = (key: number, patch: Partial<IsolateDraft>) => {
    setDirty(true);
    setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  };
  const add = () => {
    setDirty(true);
    setDrafts((ds) => [...ds, { key: nextKey++, germ: '', count: '', standard: ds[ds.length - 1]?.standard || lastStandard(), comment: '', lines: {} }]);
  };
  const remove = (key: number) => {
    const rest = drafts.filter((d) => d.key !== key);
    setError(null);
    setDrafts(rest);
    setDirty(rest.length > 0 || item.isolates.length > 0);
  };

  const submit = async () => {
    setError(null);
    const names = new Map(list.map((a) => [a.id, a.name]));
    for (const d of drafts) {
      const problem = problemOf(d, names);
      if (problem) return setError(`${d.germ.trim() || 'Nouveau germe'} — ${problem}`);
    }
    try {
      await save.mutateAsync({
        itemId: item.id,
        body: {
          baseIds: item.isolates.map((i) => i.id),
          isolates: drafts.map((d) => ({
            germ: d.germ,
            count: d.count || undefined,
            standard: d.standard as AntibiogramStandard,
            comment: d.comment || undefined,
            lines: Object.entries(d.lines)
              .filter(([, l]) => isUsed(l))
              .map(([antibioticId, l]) => ({
                antibioticId,
                interpretation: l.interpretation as AntibiogramInterpretation,
                diameter: l.diameter.trim() ? Number(l.diameter) : null,
                mic: l.mic.trim() || null,
              })),
          })),
        },
      });
      try {
        const last = drafts[drafts.length - 1]?.standard;
        if (last) localStorage.setItem(STANDARD_KEY, last);
      } catch {
        /* stockage indisponible : sans conséquence */
      }
      setDirty(false);
      onNotice(`${item.examName} : antibiogramme ${drafts.length > 0 ? 'enregistré' : 'retiré'}.`);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <section className="space-y-3 rounded-md border border-slate-200 p-3" aria-label="Antibiogramme">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          <Pill className="size-4 text-brand-700" aria-hidden /> Antibiogramme
          {drafts.length === 0 && <span className="font-normal text-slate-500">facultatif</span>}
        </h3>
        {drafts.length < ANTIBIOGRAM_MAX_ISOLATES && (
          <Button size="sm" variant="secondary" icon={Plus} onClick={add}>
            {drafts.length === 0 ? 'Ajouter un antibiogramme' : 'Ajouter un autre germe'}
          </Button>
        )}
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      {drafts.length > 0 && antibiotics.isError && <Alert tone="error">{errorMessage(antibiotics.error)}</Alert>}
      <datalist id="germs">
        {GERM_SUGGESTIONS.map((g) => (
          <option key={g} value={g} />
        ))}
      </datalist>

      {drafts.map((d) => (
        <IsolateEditor key={d.key} draft={d} antibiotics={list} onChange={(patch) => change(d.key, patch)} onRemove={() => remove(d.key)} />
      ))}

      {dirty && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          <p className="text-xs text-amber-800">Antibiogramme non enregistré</p>
          <Button icon={Save} loading={save.isPending} onClick={() => void submit()}>
            Enregistrer l’antibiogramme
          </Button>
        </div>
      )}
    </section>
  );
}

function IsolateEditor({
  draft,
  antibiotics,
  onChange,
  onRemove,
}: {
  draft: IsolateDraft;
  antibiotics: Pick<AntibioticDto, 'id' | 'name' | 'family'>[];
  onChange: (patch: Partial<IsolateDraft>) => void;
  onRemove: () => void;
}) {
  const setLine = (id: string, patch: Partial<LineDraft>) => onChange({ lines: { ...draft.lines, [id]: { ...(draft.lines[id] ?? EMPTY), ...patch } } });
  const used = Object.values(draft.lines).filter(isUsed).length;
  const input = 'w-20 rounded-md border border-slate-300 px-2 py-1 text-sm tabular-nums';

  return (
    <div className="space-y-3 rounded-md bg-slate-50 p-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem_auto] sm:items-end">
        <TextField label="Germe isolé" required list="germs" maxLength={150} placeholder="Ex. : Escherichia coli" value={draft.germ} onChange={(e) => onChange({ germ: e.target.value })} />
        <TextField label="Numération" maxLength={60} placeholder="Ex. : 10⁵ UFC/mL" value={draft.count} onChange={(e) => onChange({ count: e.target.value })} />
        <Button variant="ghost" icon={Trash2} onClick={onRemove}>
          Retirer
        </Button>
      </div>
      <fieldset className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-slate-700">
        <legend className="float-left mr-4 font-medium">
          Référentiel <span className="text-red-600">*</span>
        </legend>
        {ANTIBIOGRAM_STANDARDS.map((s) => (
          <label key={s} className="flex items-center gap-2">
            <input type="radio" className="size-4 accent-brand-700" name={`standard-${draft.key}`} checked={draft.standard === s} onChange={() => onChange({ standard: s })} />
            {ANTIBIOGRAM_STANDARD_LABELS[s]}
          </label>
        ))}
      </fieldset>

      <div className="max-h-[28rem] overflow-auto rounded-md border border-slate-200 bg-white">
        <table className="min-w-full text-sm">
          <thead className="sticky top-0 z-10 bg-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2">Antibiotique</th>
              <th className="px-3 py-2">Interprétation</th>
              <th className="px-3 py-2">Diamètre (mm)</th>
              <th className="px-3 py-2">CMI (mg/L)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {antibiotics.map((a) => {
              const l = draft.lines[a.id] ?? EMPTY;
              return (
                <tr key={a.id} className={cn(isUsed(l) && 'bg-brand-50/50')}>
                  <td className="px-3 py-1.5">
                    <span className="font-medium text-slate-800">{a.name}</span>
                    <span className="block text-[11px] text-slate-500">{a.family}</span>
                  </td>
                  <td className="px-3 py-1.5">
                    <div className="flex gap-1" role="group" aria-label={`Interprétation ${a.name}`}>
                      {ANTIBIOGRAM_INTERPRETATIONS.map((v) => (
                        <button
                          key={v}
                          type="button"
                          aria-pressed={l.interpretation === v}
                          title={interpretationLabel(v, draft.standard || 'EUCAST')}
                          onClick={() => setLine(a.id, { interpretation: l.interpretation === v ? '' : v })}
                          className={cn('size-8 rounded-md border text-sm font-semibold', l.interpretation === v ? TONES[v] : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100')}
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-1.5">
                    <input aria-label={`Diamètre ${a.name}`} inputMode="numeric" maxLength={2} className={input} value={l.diameter} onChange={(e) => setLine(a.id, { diameter: e.target.value })} />
                  </td>
                  <td className="px-3 py-1.5">
                    <input aria-label={`CMI ${a.name}`} maxLength={12} className={input} value={l.mic} onChange={(e) => setLine(a.id, { mic: e.target.value })} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">
        {used} antibiotique{used > 1 ? 's' : ''} renseigné{used > 1 ? 's' : ''} ; les autres ne seront pas imprimés. SmartLIS ne calcule pas S, I ou R : l’interprétation est celle du laboratoire.
      </p>
      <TextField label="Commentaire (imprimé avec l’antibiogramme)" maxLength={500} placeholder="Ex. : BLSE détectée" value={draft.comment} onChange={(e) => onChange({ comment: e.target.value })} />
    </div>
  );
}

function AntibiogramView({ isolates }: { isolates: IsolateDto[] }) {
  return (
    <section className="space-y-3 rounded-md border border-slate-200 p-3" aria-label="Antibiogramme">
      {isolates.map((i) => (
        <div key={i.id}>
          <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800">
            <Pill className="size-4 text-brand-700" aria-hidden /> Antibiogramme : {i.germ}
            {i.count && <span className="font-normal text-slate-600">({i.count})</span>}
          </h3>
          <table className="mt-1 min-w-full text-sm">
            <tbody className="divide-y divide-slate-100">
              {i.lines.map((l) => (
                <tr key={l.antibioticId}>
                  <td className="py-1 pr-3">{l.name}</td>
                  <td className={cn('py-1 pr-3', l.interpretation === 'R' ? 'font-semibold text-red-700' : l.interpretation === 'I' ? 'font-semibold text-slate-900' : 'text-slate-700')}>
                    {l.interpretation} — {interpretationLabel(l.interpretation, i.standard)}
                  </td>
                  <td className="py-1 pr-3 tabular-nums text-slate-600">{l.diameter !== null && `${l.diameter} mm`}</td>
                  <td className="py-1 tabular-nums text-slate-600">{l.mic && `CMI ${l.mic} mg/L`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-xs text-slate-500">
            Référentiel {ANTIBIOGRAM_STANDARD_LABELS[i.standard]} · saisi par {i.enteredBy ?? '—'} le {formatDateTime(i.enteredAt)}
          </p>
          {i.comment && <p className="text-sm text-slate-800">{i.comment}</p>}
        </div>
      ))}
    </section>
  );
}
