import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ClipboardPen, RefreshCw, Save } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  checkComplementaryForm,
  COMPLEMENTARY_FORM_LABELS,
  COMPLEMENTARY_FORM_STATUS_LABELS,
  COMPLEMENTARY_FORMS,
  complementaryFormStatus,
  isFieldShown,
  missingFormFields,
  todayIso,
  viralLoadLog,
  type ComplementaryFormData,
  type ComplementaryFormDto,
  type ComplementaryFormField,
  type ComplementaryFormStatus,
  type ComplementaryFormValue,
} from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { SelectField, TextField } from '@/components/ui/Field';
import { Alert, Badge, LoadingBlock } from '@/components/ui/feedback';
import { complementaryFormQuery, useSaveComplementaryForm } from '@/features/complementaryForms';
import { ApiError } from '@/lib/api';
import { enterToNextField } from '@/lib/enterNavigation';
import { cn, errorMessage, formatDateTime } from '@/lib/utils';

export function FormStatusBadge({ status }: { status: ComplementaryFormStatus }) {
  return <Badge tone={status === 'COMPLETE' ? 'success' : 'warning'}>Fiche : {COMPLEMENTARY_FORM_STATUS_LABELS[status].toLowerCase()}</Badge>;
}

const ignoreDirty = () => undefined;

/** Fiche complémentaire d'un examen (bons LNRS de charge virale et de PCR-DNA), remplie par le service. */
export function ComplementaryFormPanel({ itemId, onDirtyChange = ignoreDirty }: { itemId: string; onDirtyChange?: (dirty: boolean) => void }) {
  const form = useQuery(complementaryFormQuery(itemId));
  const [open, setOpen] = useState<boolean | null>(null);
  const status = form.data && complementaryFormStatus(form.data.kind, form.data.data, form.data.sex);
  // Ouverte tant qu'elle reste à compléter, sauf choix de la personne.
  const expanded = open ?? (status !== undefined && status !== 'COMPLETE');

  return (
    <section className="rounded-md border border-slate-200">
      <button type="button" aria-expanded={expanded} onClick={() => setOpen(!expanded)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50">
        <ClipboardPen className="size-4 text-brand-700" aria-hidden />
        <span className="font-medium text-slate-900">Informations complémentaires{form.data && ` — ${COMPLEMENTARY_FORM_LABELS[form.data.kind]}`}</span>
        {status && <FormStatusBadge status={status} />}
        <ChevronDown className={cn('ml-auto size-4 text-slate-400 transition-transform', expanded && 'rotate-180')} aria-hidden />
      </button>
      {form.isError && (
        <div className="p-3">
          <Alert tone="error">{errorMessage(form.error)}</Alert>
        </div>
      )}
      {form.isLoading && <LoadingBlock />}
      {/* Repliée, la fiche reste montée : une saisie non enregistrée n'est pas perdue. */}
      {form.data && (
        <div className={cn('border-t border-slate-200 p-3', !expanded && 'hidden')}>
          <FormBody itemId={itemId} form={form.data} onDirtyChange={onDirtyChange} onReload={() => void form.refetch()} />
        </div>
      )}
    </section>
  );
}

type Draft = Record<string, string | string[]>;
const toDraft = (data: ComplementaryFormData): Draft =>
  Object.fromEntries(Object.entries(data).map(([k, v]) => [k, Array.isArray(v) ? v : String(v).replace(/^([<>]?-?\d+)\.(\d+)$/, '$1,$2')]));

function FormBody({ itemId, form, onDirtyChange, onReload }: { itemId: string; form: ComplementaryFormDto; onDirtyChange: (dirty: boolean) => void; onReload: () => void }) {
  const save = useSaveComplementaryForm(itemId);
  const initial = useMemo(() => toDraft(form.data), [form.data]);
  const [draft, setDraft] = useState<Draft>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setDraft(initial);
    setErrors({});
    setError(null);
    setConflict(false);
  }, [initial, form.revision]);

  // Comparaison sur les valeurs contrôlées : une question masquée ou vidée ne compte pas comme une saisie.
  const clean = (d: Draft) => Object.entries(d).filter(([, v]) => (Array.isArray(v) ? v.length > 0 : v.trim() !== '')).sort(([a], [b]) => a.localeCompare(b));
  const dirty = JSON.stringify(clean(draft)) !== JSON.stringify(clean(initial));
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const set = (key: string, value: ComplementaryFormValue) => {
    setSaved(false);
    setDraft((d) => ({ ...d, [key]: value as string | string[] }));
    setErrors(({ [key]: _, ...rest }) => rest);
  };

  const submit = async () => {
    setError(null);
    const checked = checkComplementaryForm(form.kind, draft, form.sex, todayIso());
    if (checked.errors.length > 0) {
      setErrors(Object.fromEntries(checked.errors.map((e) => [e.path, e.message])));
      setError('Certains champs sont invalides : corrigez-les puis enregistrez.');
      return;
    }
    try {
      await save.mutateAsync({ data: checked.data, revision: form.revision });
      setErrors({});
      setSaved(true);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.fieldErrors.length > 0) setErrors(Object.fromEntries(err.fieldErrors.map((f) => [f.path, f.message])));
        setConflict(err.status === 409);
      }
      setError(errorMessage(err));
    }
  };

  const missing = missingFormFields(form.kind, draft, form.sex);

  return (
    <form
      noValidate
      onKeyDown={enterToNextField}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="space-y-4"
    >
      <details className="rounded-md bg-slate-50 px-3 py-2 text-sm" open={form.revision === 0}>
        <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-slate-500">Déjà connu de SmartLIS (à comparer avec le bon)</summary>
        <dl className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
          {form.known.map((k) => (
            <div key={k.label} className="min-w-0">
              <dt className="inline text-slate-500">{k.label} : </dt>
              <dd className="inline break-words text-slate-900">{k.value ?? '—'}</dd>
            </div>
          ))}
        </dl>
      </details>

      {COMPLEMENTARY_FORMS[form.kind].map((group) => {
        const fields = group.fields.filter((f) => isFieldShown(f, draft, form.sex));
        if (fields.length === 0) return null;
        return (
          <fieldset key={group.title}>
            <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{group.title}</legend>
            <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {fields.map((f) => (
                <FormField key={f.key} field={f} value={draft[f.key]} error={errors[f.key]} onChange={(v) => set(f.key, v)} />
              ))}
            </div>
          </fieldset>
        );
      })}

      {error && (
        <Alert tone="error">
          {error}
          {conflict && (
            <Button size="sm" variant="secondary" icon={RefreshCw} className="mt-2" onClick={onReload}>
              Recharger (la saisie en cours sera perdue)
            </Button>
          )}
        </Alert>
      )}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <p className="mr-auto text-xs text-slate-500">
          {missing.length > 0 ? `${missing.length} champ${missing.length > 1 ? 's' : ''} à compléter : ${missing.slice(0, 4).map((f) => f.label.replace(/ \?$/, '')).join(', ')}${missing.length > 4 ? '…' : ''}` : 'Tous les champs attendus sont remplis.'}
          {form.updatedAt && (
            <span className="block">
              Enregistrée par {form.updatedBy ?? '—'}, {formatDateTime(form.updatedAt)}
            </span>
          )}
        </p>
        {saved && !dirty && <span className="text-sm text-emerald-700">Fiche enregistrée.</span>}
        <Button type="submit" variant="secondary" icon={Save} disabled={!dirty} loading={save.isPending}>
          Enregistrer la fiche
        </Button>
      </div>
    </form>
  );
}

function FormField({ field: f, value, error, onChange }: { field: ComplementaryFormField; value: string | string[] | undefined; error?: string; onChange: (v: string | string[]) => void }) {
  if (f.type === 'multi') {
    const chosen = Array.isArray(value) ? value : [];
    const toggle = (v: string) => {
      if (chosen.includes(v)) return onChange(chosen.filter((x) => x !== v));
      // « Rien » et « Inconnu » remplacent les autres réponses, et inversement.
      onChange(f.exclusive?.includes(v) ? [v] : [...chosen.filter((x) => !f.exclusive?.includes(x)), v]);
    };
    return (
      <div role="group" aria-label={f.label} className="space-y-1">
        <p className="text-sm font-medium text-slate-700">{f.label}</p>
        {f.options!.map((o) => (
          <label key={o.value} className="flex items-center gap-2 text-sm text-slate-800">
            <input type="checkbox" className="accent-brand-700" checked={chosen.includes(o.value)} onChange={() => toggle(o.value)} />
            {o.label}
          </label>
        ))}
        {error && <p className="text-xs text-red-600">{error}</p>}
      </div>
    );
  }
  const text = typeof value === 'string' ? value : '';
  if (f.type === 'choice') {
    return (
      <SelectField label={f.label} value={text} error={error} hint={f.hint} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        {f.options!.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </SelectField>
    );
  }
  const log = f.type === 'copies' ? viralLoadLog(text) : '';
  return (
    <TextField
      label={f.label}
      type={f.type === 'date' ? 'date' : f.type === 'datetime' ? 'datetime-local' : 'text'}
      inputMode={f.type === 'number' ? 'decimal' : undefined}
      max={f.type === 'date' ? todayIso() : undefined}
      maxLength={f.type === 'text' ? f.maxLength : undefined}
      value={text}
      error={error}
      hint={log ? `Log : ${log}` : f.hint}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
