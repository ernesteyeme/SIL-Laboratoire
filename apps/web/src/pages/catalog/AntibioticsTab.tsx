import { useQuery } from '@tanstack/react-query';
import { Pencil, Pill, Plus, RotateCcw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createAntibioticSchema, type AntibioticDto } from '@lims/shared';
import { useAuth } from '@/auth/useAuth';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/Field';
import { Alert, Badge, EmptyState, LoadingBlock } from '@/components/ui/feedback';
import { IconAction } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { Card } from '@/components/ui/PageHeader';
import { ReasonModal } from '@/components/ui/ReasonModal';
import { useAntibiotics, useCreateAntibiotic, useUpdateAntibiotic } from '@/features/antibiotics';
import { sectionsQuery, useUpdateSection } from '@/features/catalog';
import { enterToNextField } from '@/lib/enterNavigation';
import { errorMessage } from '@/lib/utils';

/** Antibiotiques proposés à la saisie de l'antibiogramme, et services où celui-ci est proposé. */
export function AntibioticsTab() {
  const { hasRole, canActOnSection } = useAuth();
  const isAdmin = hasRole('ADMIN');
  const list = useAntibiotics();
  const sections = useQuery(sectionsQuery);
  const updateSection = useUpdateSection();
  const update = useUpdateAntibiotic();
  const [editing, setEditing] = useState<AntibioticDto | null | undefined>(undefined);
  const [statusTarget, setStatusTarget] = useState<AntibioticDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (list.isLoading) return <LoadingBlock />;
  if (list.isError) return <Alert tone="error">{errorMessage(list.error)}</Alert>;
  const rows = list.data ?? [];
  const active = (sections.data ?? []).filter((s) => s.isActive);
  const canManage = isAdmin || (hasRole('BIOLOGISTE') && active.some((s) => s.antibiogram && canActOnSection(s.id)));

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <h2 className="text-sm font-semibold text-slate-900">Services qui font des antibiogrammes</h2>
        <p className="mb-3 text-sm text-slate-500">
          L’antibiogramme est proposé à la saisie des résultats de ces services.{!isAdmin && ' Seul l’administrateur peut changer ce choix.'}
        </p>
        {error && <Alert tone="error" className="mb-3">{error}</Alert>}
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {active.map((s) => (
            <label key={s.id} className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                className="size-4 accent-brand-700"
                checked={s.antibiogram}
                disabled={!isAdmin || updateSection.isPending}
                onChange={(e) => {
                  setError(null);
                  updateSection.mutate({ id: s.id, body: { antibiogram: e.target.checked } }, { onError: (err) => setError(errorMessage(err)) });
                }}
              />
              {s.name}
            </label>
          ))}
        </div>
      </Card>

      <Card>
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 p-4">
          <p className="text-sm text-slate-500">Désactivez les antibiotiques que le laboratoire ne teste pas : la saisie sera plus courte.</p>
          {canManage && (
            <Button icon={Plus} onClick={() => setEditing(null)}>
              Nouvel antibiotique
            </Button>
          )}
        </div>
        {rows.length === 0 ? (
          <EmptyState icon={Pill} title="Aucun antibiotique">Ajoutez les antibiotiques testés par le laboratoire.</EmptyState>
        ) : (
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Antibiotique</th>
                <th className="px-4 py-3">Famille</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((a) => (
                <tr key={a.id} className={a.isActive ? '' : 'text-slate-400'}>
                  <td className="px-4 py-2 font-mono text-xs font-semibold">{a.code}</td>
                  <td className="px-4 py-2 font-medium">
                    {a.name} {!a.isActive && <Badge tone="warning">Inactif</Badge>}
                  </td>
                  <td className="px-4 py-2">{a.family}</td>
                  <td className="px-4 py-2">
                    {canManage && (
                      <div className="flex justify-end gap-1">
                        <IconAction label="Modifier" icon={Pencil} onClick={() => setEditing(a)} />
                        <IconAction label={a.isActive ? 'Désactiver' : 'Réactiver'} icon={a.isActive ? X : RotateCcw} danger={a.isActive} onClick={() => setStatusTarget(a)} />
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <AntibioticFormModal open={editing !== undefined} antibiotic={editing ?? null} families={[...new Set(rows.map((a) => a.family))]} onClose={() => setEditing(undefined)} />
      <ReasonModal
        open={!!statusTarget}
        title={`${statusTarget?.isActive ? 'Désactiver' : 'Réactiver'} « ${statusTarget?.name ?? ''} »`}
        description={statusTarget?.isActive ? 'Il ne sera plus proposé à la saisie ; les antibiogrammes déjà enregistrés ne changent pas.' : undefined}
        confirmLabel={statusTarget?.isActive ? 'Désactiver' : 'Réactiver'}
        danger={statusTarget?.isActive}
        onClose={() => setStatusTarget(null)}
        onConfirm={(reason) => update.mutateAsync({ id: statusTarget!.id, body: { isActive: !statusTarget!.isActive, reason } })}
      />
    </div>
  );
}

function AntibioticFormModal({ open, antibiotic, families, onClose }: { open: boolean; antibiotic: AntibioticDto | null; families: string[]; onClose: () => void }) {
  const create = useCreateAntibiotic();
  const update = useUpdateAntibiotic();
  const [values, setValues] = useState({ code: '', name: '', family: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setValues({ code: antibiotic?.code ?? '', name: antibiotic?.name ?? '', family: antibiotic?.family ?? '' });
    setErrors({});
    setFormError(null);
  }, [open, antibiotic]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const parsed = createAntibioticSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    try {
      if (antibiotic) await update.mutateAsync({ id: antibiotic.id, body: { name: parsed.data.name, family: parsed.data.family } });
      else await create.mutateAsync(parsed.data);
      onClose();
    } catch (err) {
      setFormError(errorMessage(err));
    }
  };

  return (
    <Modal
      open={open}
      title={antibiotic ? `Modifier « ${antibiotic.name} »` : 'Nouvel antibiotique'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="antibiotic-form" loading={create.isPending || update.isPending}>
            Enregistrer
          </Button>
        </>
      }
    >
      <form id="antibiotic-form" onSubmit={(e) => void submit(e)} onKeyDown={enterToNextField} noValidate className="space-y-4">
        {formError && <Alert tone="error">{formError}</Alert>}
        <TextField label="Code" required placeholder="Ex. : AMP" className="font-mono uppercase" readOnly={!!antibiotic} value={values.code} onChange={(e) => setValues((v) => ({ ...v, code: e.target.value }))} error={errors.code} />
        <TextField label="Antibiotique" required maxLength={100} value={values.name} onChange={(e) => setValues((v) => ({ ...v, name: e.target.value }))} error={errors.name} />
        <TextField label="Famille" required maxLength={100} list="antibiotic-families" value={values.family} onChange={(e) => setValues((v) => ({ ...v, family: e.target.value }))} error={errors.family} />
        <datalist id="antibiotic-families">
          {families.map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
      </form>
    </Modal>
  );
}
