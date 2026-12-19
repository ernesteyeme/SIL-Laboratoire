import { useQuery } from '@tanstack/react-query';
import { Microscope, Pencil, Plus, RotateCcw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createEquipmentSchema, type EquipmentDto } from '@lims/shared';
import { useAuth } from '@/auth/useAuth';
import { Button } from '@/components/ui/Button';
import { SelectField, TextField } from '@/components/ui/Field';
import { Alert, Badge, EmptyState, LoadingBlock } from '@/components/ui/feedback';
import { IconAction } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { Card } from '@/components/ui/PageHeader';
import { ReasonModal } from '@/components/ui/ReasonModal';
import { sectionsQuery } from '@/features/catalog';
import { useCreateEquipment, useEquipment, useUpdateEquipment } from '@/features/equipment';
import { enterToNextField } from '@/lib/enterNavigation';
import { errorMessage } from '@/lib/utils';

/**
 * Appareils et techniques de chaque service : proposés à la saisie des résultats, la technique est imprimée sur le
 * bon de résultats. Gestion : administrateur et biologistes (leurs services).
 */
export function EquipmentTab() {
  const { hasRole, canActOnSection } = useAuth();
  const canManage = hasRole('ADMIN', 'BIOLOGISTE');
  const list = useEquipment();
  const sections = useQuery(sectionsQuery);
  const [editing, setEditing] = useState<EquipmentDto | null | undefined>(undefined);
  const [statusTarget, setStatusTarget] = useState<EquipmentDto | null>(null);
  const update = useUpdateEquipment();

  if (list.isLoading) return <LoadingBlock />;
  if (list.isError) return <Alert tone="error">{errorMessage(list.error)}</Alert>;
  const manageable = (sectionId: string) => canManage && canActOnSection(sectionId);

  return (
    <Card>
      <div className="flex items-center justify-between gap-4 border-b border-slate-200 p-4">
        <p className="text-sm text-slate-500">
          Appareils de chaque service et technique utilisée. À la saisie des résultats, le technicien choisit l’appareil ; la technique est
          imprimée sur le bon de résultats sous le nom de l’examen.
        </p>
        {canManage && (
          <Button icon={Plus} onClick={() => setEditing(null)}>
            Nouvel appareil
          </Button>
        )}
      </div>
      {(list.data ?? []).length === 0 ? (
        <EmptyState icon={Microscope} title="Aucun appareil">Ajoutez les appareils de chaque service avec leur technique (ex. GeneXpert IV — PCR en temps réel).</EmptyState>
      ) : (
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Service</th>
              <th className="px-4 py-3">Appareil</th>
              <th className="px-4 py-3">Technique</th>
              <th className="px-4 py-3 text-right">Examens</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {list.data!.map((e) => (
              <tr key={e.id} className={e.isActive ? '' : 'text-slate-400'}>
                <td className="px-4 py-3">{e.section.name}</td>
                <td className="px-4 py-3 font-medium">
                  {e.name} {!e.isActive && <Badge tone="warning">Inactif</Badge>}
                </td>
                <td className="px-4 py-3">{e.technique}</td>
                <td className="px-4 py-3 text-right tabular-nums">{e.usageCount}</td>
                <td className="px-4 py-3">
                  {manageable(e.section.id) && (
                    <div className="flex justify-end gap-1">
                      <IconAction label="Modifier" icon={Pencil} onClick={() => setEditing(e)} />
                      <IconAction label={e.isActive ? 'Désactiver' : 'Réactiver'} icon={e.isActive ? X : RotateCcw} danger={e.isActive} onClick={() => setStatusTarget(e)} />
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <EquipmentFormModal
        open={editing !== undefined}
        equipment={editing ?? null}
        sections={(sections.data ?? []).filter((s) => s.isActive && manageable(s.id))}
        onClose={() => setEditing(undefined)}
      />
      <ReasonModal
        open={!!statusTarget}
        title={statusTarget?.isActive ? `Désactiver « ${statusTarget.name} »` : `Réactiver « ${statusTarget?.name ?? ''} »`}
        description={statusTarget?.isActive ? 'L’appareil ne sera plus proposé à la saisie ; les résultats déjà enregistrés gardent leur technique.' : undefined}
        confirmLabel={statusTarget?.isActive ? 'Désactiver' : 'Réactiver'}
        danger={statusTarget?.isActive}
        onClose={() => setStatusTarget(null)}
        onConfirm={(reason) => update.mutateAsync({ id: statusTarget!.id, body: { isActive: !statusTarget!.isActive, reason } })}
      />
    </Card>
  );
}

function EquipmentFormModal({
  open,
  equipment,
  sections,
  onClose,
}: {
  open: boolean;
  equipment: EquipmentDto | null;
  sections: { id: string; name: string }[];
  onClose: () => void;
}) {
  const create = useCreateEquipment();
  const update = useUpdateEquipment();
  const [values, setValues] = useState({ sectionId: '', name: '', technique: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setValues({ sectionId: equipment?.section.id ?? (sections.length === 1 ? sections[0].id : ''), name: equipment?.name ?? '', technique: equipment?.technique ?? '' });
    setErrors({});
    setFormError(null);
  }, [open, equipment, sections]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const parsed = createEquipmentSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    try {
      if (equipment) await update.mutateAsync({ id: equipment.id, body: { name: parsed.data.name, technique: parsed.data.technique } });
      else await create.mutateAsync(parsed.data);
      onClose();
    } catch (err) {
      setFormError(errorMessage(err));
    }
  };

  return (
    <Modal
      open={open}
      title={equipment ? `Modifier « ${equipment.name} »` : 'Nouvel appareil'}
      description="La technique est imprimée sur le bon de résultats des examens réalisés avec cet appareil."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="equipment-form" loading={create.isPending || update.isPending}>
            Enregistrer
          </Button>
        </>
      }
    >
      <form id="equipment-form" onSubmit={(e) => void submit(e)} onKeyDown={enterToNextField} noValidate className="space-y-4">
        {formError && <Alert tone="error">{formError}</Alert>}
        <SelectField
          label="Service"
          required
          disabled={!!equipment}
          value={values.sectionId}
          onChange={(e) => setValues((v) => ({ ...v, sectionId: e.target.value }))}
          error={errors.sectionId}
        >
          <option value="">— Choisir —</option>
          {(equipment ? [equipment.section] : sections).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
        <TextField
          label="Appareil"
          required
          placeholder="Ex. : GeneXpert IV, Cobas c311, Mindray BC-3000"
          maxLength={120}
          value={values.name}
          onChange={(e) => setValues((v) => ({ ...v, name: e.target.value }))}
          error={errors.name}
        />
        <TextField
          label="Technique"
          required
          placeholder="Ex. : PCR en temps réel, Spectrophotométrie, Impédancemétrie"
          maxLength={150}
          value={values.technique}
          onChange={(e) => setValues((v) => ({ ...v, technique: e.target.value }))}
          error={errors.technique}
        />
      </form>
    </Modal>
  );
}
