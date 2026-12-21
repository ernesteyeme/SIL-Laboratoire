import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Boxes, Pencil, Plus, Power, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPanelSchema, updatePanelSchema, PRICE_VIEW_ROLES, type PanelDto } from '@lims/shared';
import { CATALOG_EXAM_CREATE_ROLES, CATALOG_EXAM_EDIT_ROLES } from '@/auth/navigation';
import { useAuth } from '@/auth/useAuth';
import { Button } from '@/components/ui/Button';
import { SelectField, TextField } from '@/components/ui/Field';
import { Alert, Badge, EmptyState, LoadingBlock } from '@/components/ui/feedback';
import { IconAction } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { Card } from '@/components/ui/PageHeader';
import { ReasonModal } from '@/components/ui/ReasonModal';
import { panelsQuery, useCreatePanel, useExams, useUpdatePanel } from '@/features/catalog';
import { settingsQuery } from '@/features/settings';
import { ApiError } from '@/lib/api';
import { cn, errorMessage, formatMoney, zodFieldErrors } from '@/lib/utils';

/**
 * Bilans (profils) : groupes d'examens demandés en une fois à la réception (ex. BILAN LIPIDIQUE), à prix forfaitaire.
 * Au service, chaque examen du bilan reste un examen distinct (saisie et validation séparées).
 */
export function PanelsTab() {
  const { hasRole } = useAuth();
  const canCreate = hasRole(...CATALOG_EXAM_CREATE_ROLES);
  const canEdit = hasRole(...CATALOG_EXAM_EDIT_ROLES);
  const showPrices = hasRole(...PRICE_VIEW_ROLES);
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active');
  const [editing, setEditing] = useState<PanelDto | 'new' | null>(null);
  const [statusTarget, setStatusTarget] = useState<PanelDto | null>(null);
  const settings = useQuery(settingsQuery);
  const currency = settings.data?.priceCurrency;
  const { data, isLoading, isError, error } = useQuery(panelsQuery(status));
  const update = useUpdatePanel();

  return (
    <Card>
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 p-4">
        <p className="max-w-2xl text-sm text-slate-600">
          Un bilan se choisit en une fois à la réception et se facture à son prix forfaitaire. Au service, chacun de ses examens
          apparaît séparément pour la saisie des résultats ; le bon de résultats les regroupe sous le nom du bilan.
        </p>
        <div className="flex items-end gap-3">
          <SelectField label="Statut" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="active">Actifs</option>
            <option value="inactive">Inactifs</option>
            <option value="all">Tous</option>
          </SelectField>
          {canCreate && (
            <Button icon={Plus} onClick={() => setEditing('new')}>
              Nouveau bilan
            </Button>
          )}
        </div>
      </div>

      {isLoading ? (
        <LoadingBlock />
      ) : isError ? (
        <div className="p-4">
          <Alert tone="error">{errorMessage(error)}</Alert>
        </div>
      ) : !data || data.length === 0 ? (
        <EmptyState icon={Boxes} title="Aucun bilan">
          {canCreate && 'Créez un bilan pour regrouper des examens demandés ensemble.'}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Bilan</th>
                <th className="px-4 py-3">Examens</th>
                {showPrices && <th className="px-4 py-3 text-right">Tarif du bilan</th>}
                {showPrices && <th className="px-4 py-3 text-right">Examens séparés</th>}
                <th className="px-4 py-3">Statut</th>
                {canEdit && <th className="px-4 py-3" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((p) => {
                const inactiveExams = p.exams.filter((e) => !e.isActive);
                return (
                  <tr key={p.id} className="align-top">
                    <td className="px-4 py-3 font-mono text-xs font-semibold">{p.code}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">{p.name}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {p.exams.map((e) => (
                        <span key={e.id} className={cn('mr-2 inline-block', !e.isActive && 'text-amber-700 line-through')}>
                          {e.name}
                        </span>
                      ))}
                      {p.isActive && inactiveExams.length > 0 && (
                        <span className="block text-xs text-amber-700">
                          Non commandable : {inactiveExams.map((e) => e.code).join(', ')} inactif(s) au catalogue.
                        </span>
                      )}
                    </td>
                    {showPrices && <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">{p.price !== null && formatMoney(p.price, currency)}</td>}
                    {showPrices && (
                      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-500">{p.examsTotal !== null && formatMoney(p.examsTotal, currency)}</td>
                    )}
                    <td className="px-4 py-3">{p.isActive ? <Badge tone="success">Actif</Badge> : <Badge tone="warning">Inactif</Badge>}</td>
                    {canEdit && (
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1">
                          <IconAction label="Modifier le bilan" icon={Pencil} onClick={() => setEditing(p)} />
                          <IconAction label={p.isActive ? 'Désactiver' : 'Réactiver'} icon={Power} danger={p.isActive} onClick={() => setStatusTarget(p)} />
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <PanelFormModal panel={editing} onClose={() => setEditing(null)} currency={currency} showPrices={showPrices} />
      <ReasonModal
        open={!!statusTarget}
        title={`${statusTarget?.isActive ? 'Désactiver' : 'Réactiver'} le bilan ${statusTarget?.name ?? ''}`}
        confirmLabel={statusTarget?.isActive ? 'Désactiver' : 'Réactiver'}
        danger={statusTarget?.isActive}
        onClose={() => setStatusTarget(null)}
        onConfirm={(reason) => update.mutateAsync({ id: statusTarget!.id, body: { isActive: !statusTarget!.isActive, reason } })}
      />
    </Card>
  );
}

type ExamChoice = { id: string; code: string; name: string; isActive: boolean };

function PanelFormModal({ panel, onClose, currency, showPrices }: { panel: PanelDto | 'new' | null; onClose: () => void; currency?: string; showPrices: boolean }) {
  const { hasRole } = useAuth();
  const isNew = panel === 'new';
  const current = panel && panel !== 'new' ? panel : null;
  /** Le tarif d'un bilan existant n'est modifiable que par l'administrateur (comme celui d'un examen). */
  const canEditPrice = isNew ? showPrices : hasRole('ADMIN');
  const create = useCreatePanel();
  const update = useUpdatePanel();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [chosen, setChosen] = useState<ExamChoice[]>([]);
  const [q, setQ] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const exams = useExams({ page: 1, pageSize: 100, q, status: 'all' });

  useEffect(() => {
    if (!panel) return;
    setCode(current?.code ?? '');
    setName(current?.name ?? '');
    setPrice(current?.price ?? (showPrices ? '' : '0'));
    setChosen(current?.exams.map((e) => ({ id: e.id, code: e.code, name: e.name, isActive: e.isActive })) ?? []);
    setQ('');
    setErrors({});
    setFormError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel]);

  const isChosen = (id: string) => chosen.some((e) => e.id === id);
  const toggle = (e: ExamChoice) => setChosen((c) => (c.some((x) => x.id === e.id) ? c.filter((x) => x.id !== e.id) : [...c, e]));
  const move = (index: number, step: -1 | 1) =>
    setChosen((c) => {
      const next = [...c];
      const target = index + step;
      if (target < 0 || target >= next.length) return c;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const examIds = chosen.map((x) => x.id);
    const parsed = isNew
      ? createPanelSchema.safeParse({ code, name, price, examIds })
      : updatePanelSchema.safeParse({ name, examIds, ...(canEditPrice && price !== current?.price ? { price } : {}) });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    try {
      if (isNew) await create.mutateAsync(parsed.data as Parameters<typeof create.mutateAsync>[0]);
      else await update.mutateAsync({ id: current!.id, body: parsed.data as Parameters<typeof update.mutateAsync>[0]['body'] });
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors.length > 0) {
        setErrors(zodFieldErrors(err.fieldErrors.map((f) => ({ path: [f.path], message: f.message }))));
      }
      setFormError(errorMessage(err));
    }
  };

  return (
    <Modal
      open={!!panel}
      onClose={onClose}
      size="lg"
      title={isNew ? 'Nouveau bilan' : `Modifier le bilan ${current?.name ?? ''}`}
      description="Choisissez les examens du bilan (au moins deux), dans l’ordre où ils seront imprimés."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="panel-form" loading={create.isPending || update.isPending}>
            Enregistrer
          </Button>
        </>
      }
    >
      <form id="panel-form" onSubmit={submit} noValidate className="space-y-4">
        {formError && <Alert tone="error">{formError}</Alert>}
        <div className="grid gap-4 sm:grid-cols-[140px_1fr_160px]">
          <TextField
            label="Code"
            required
            placeholder="BILIP"
            className="font-mono uppercase"
            disabled={!isNew}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            error={errors.code}
          />
          <TextField label="Nom du bilan" required placeholder="Bilan lipidique" value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />
          {showPrices && (
            <TextField
              label={`Tarif du bilan (${currency ?? 'CDF'})`}
              required
              inputMode="decimal"
              disabled={!canEditPrice}
              hint={!canEditPrice ? 'Modifiable par un administrateur.' : undefined}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              error={errors.price}
            />
          )}
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <p className="mb-1 text-sm font-medium text-slate-700">Examens du catalogue</p>
            <div className="relative mb-2">
              <TextField label="Rechercher" placeholder="Code ou nom (HDL, cholestérol…)" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
              <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-slate-400" aria-hidden />
            </div>
            <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200 text-sm">
              {(exams.data?.items ?? []).map((e) => (
                <li key={e.id}>
                  <label className={cn('flex cursor-pointer items-start gap-2 px-3 py-2 hover:bg-slate-50', isChosen(e.id) && 'bg-brand-50')}>
                    <input
                      type="checkbox"
                      className="mt-0.5 accent-brand-700"
                      checked={isChosen(e.id)}
                      onChange={() => toggle({ id: e.id, code: e.code, name: e.name, isActive: e.isActive })}
                    />
                    <span>
                      <span className="font-mono text-xs font-semibold">{e.code}</span> {e.name}
                      <span className="block text-xs text-slate-500">
                        {e.section.name} · {e.sampleType.name}
                        {!e.isActive && ' · inactif'}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
              {exams.data?.items.length === 0 && <li className="p-3 text-slate-500">Aucun examen ne correspond.</li>}
            </ul>
          </div>
          <div>
            <p className="mb-1 text-sm font-medium text-slate-700">Composition du bilan ({chosen.length})</p>
            {errors.examIds && <p className="mb-1 text-xs text-red-600">{errors.examIds}</p>}
            {chosen.length === 0 ? (
              <p className="rounded-md border border-dashed border-slate-300 p-3 text-sm text-slate-500">Cochez les examens à gauche.</p>
            ) : (
              <ol className="divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
                {chosen.map((e, i) => (
                  <li key={e.id} className="flex items-center gap-2 px-3 py-2">
                    <span className="w-5 text-xs text-slate-400">{i + 1}.</span>
                    <span className="flex-1">
                      <span className="font-mono text-xs font-semibold">{e.code}</span> {e.name}
                      {!e.isActive && <span className="text-xs text-amber-700"> · inactif (à activer pour commander le bilan)</span>}
                    </span>
                    <IconAction label="Monter" icon={ArrowUp} onClick={() => move(i, -1)} />
                    <IconAction label="Descendre" icon={ArrowDown} onClick={() => move(i, 1)} />
                    <IconAction label="Retirer" icon={X} danger onClick={() => toggle(e)} />
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      </form>
    </Modal>
  );
}
