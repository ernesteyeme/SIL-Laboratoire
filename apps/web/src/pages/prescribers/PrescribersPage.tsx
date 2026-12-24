import { Pencil, Percent, Plus, RotateCcw, Search, Stethoscope, UserX } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PrescriberDto } from '@lims/shared';
import { COMMISSION_RATE_ROLES, REGISTRATION_WRITE_ROLES } from '@/auth/navigation';
import { useAuth } from '@/auth/useAuth';
import { CommissionRateModal, formatPercent } from '@/components/prescribers/CommissionRateModal';
import { PrescriberFormModal } from '@/components/prescribers/PrescriberFormModal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextField } from '@/components/ui/Field';
import { Alert, Badge, EmptyState, LoadingBlock } from '@/components/ui/feedback';
import { IconAction } from '@/components/ui/IconAction';
import { Card, PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { ReasonModal } from '@/components/ui/ReasonModal';
import { usePrescribers, useUpdatePrescriber, type PrescribersFilter } from '@/features/prescribers';
import { errorMessage } from '@/lib/utils';

export function PrescribersPage() {
  const { hasRole, hasModule } = useAuth();
  const canWrite = hasRole(...REGISTRATION_WRITE_ROLES);
  const canRate = hasRole(...COMMISSION_RATE_ROLES) && hasModule('caisse');
  const [rateTarget, setRateTarget] = useState<PrescriberDto | null>(null);
  const [filter, setFilter] = useState<PrescribersFilter>({ page: 1, pageSize: 20, q: '', status: 'active' });
  const [searchInput, setSearchInput] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [formTarget, setFormTarget] = useState<PrescriberDto | null | undefined>(undefined);
  const [statusTarget, setStatusTarget] = useState<PrescriberDto | null>(null);
  const update = useUpdatePrescriber();

  useEffect(() => {
    const t = setTimeout(() => setFilter((f) => (f.q === searchInput ? f : { ...f, q: searchInput, page: 1 })), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const { data, isLoading, isError, error, isFetching } = usePrescribers(filter);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Prescripteurs"
        description="Médecins et structures demandeurs d’examens."
        actions={
          canWrite && (
            <Button icon={Plus} onClick={() => setFormTarget(null)}>
              Nouveau prescripteur
            </Button>
          )
        }
      />
      {notice && (
        <Alert tone="success" className="mb-4">
          {notice}
        </Alert>
      )}
      <Card>
        <div className="grid gap-3 border-b border-slate-200 p-4 sm:grid-cols-[1fr_180px]">
          <div className="relative">
            <TextField
              label="Rechercher"
              placeholder="Nom, structure ou n° d’Ordre"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="pl-9"
            />
            <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-slate-400" aria-hidden />
          </div>
          <SelectField
            label="Statut"
            value={filter.status}
            onChange={(e) => setFilter((f) => ({ ...f, status: e.target.value as PrescribersFilter['status'], page: 1 }))}
          >
            <option value="active">Actifs</option>
            <option value="inactive">Désactivés</option>
            <option value="all">Tous</option>
          </SelectField>
        </div>
        {isLoading ? (
          <LoadingBlock />
        ) : isError ? (
          <div className="p-4">
            <Alert tone="error">{errorMessage(error)}</Alert>
          </div>
        ) : !data || data.items.length === 0 ? (
          <EmptyState icon={Stethoscope} title="Aucun prescripteur trouvé" />
        ) : (
          <>
            <div className={`overflow-x-auto ${isFetching ? 'opacity-60' : ''}`}>
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Prescripteur</th>
                    <th className="px-4 py-3">Structure</th>
                    <th className="px-4 py-3">Contact</th>
                    <th className="px-4 py-3">N° d’Ordre</th>
                    {canRate && <th className="px-4 py-3">Rétrocession</th>}
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((p) => (
                    <tr key={p.id} className={p.isActive ? '' : 'bg-slate-50/60 text-slate-500'}>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{p.displayName}</p>
                        <p className="text-xs text-slate-500">
                          {p.specialty ?? '—'} {!p.isActive && <Badge tone="danger">Désactivé</Badge>}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{p.facility ?? '—'}</td>
                      <td className="px-4 py-3 text-slate-600">
                        {p.phone ?? '—'}
                        {p.email && <span className="block text-xs text-slate-500">{p.email}</span>}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">{p.licenseNumber ?? '—'}</td>
                      {canRate && (
                        <td className="px-4 py-3 text-slate-600">{p.commission?.enabled ? formatPercent(p.commission.percent ?? p.commission.defaultPercent) : 'Non'}</td>
                      )}
                      <td className="px-4 py-3">
                        {canWrite && (
                          <div className="flex justify-end gap-1">
                            {canRate && <IconAction label="Rétrocession" icon={Percent} onClick={() => setRateTarget(p)} />}
                            {p.isActive && <IconAction label="Modifier" icon={Pencil} onClick={() => setFormTarget(p)} />}
                            <IconAction
                              label={p.isActive ? 'Désactiver' : 'Réactiver'}
                              icon={p.isActive ? UserX : RotateCcw}
                              danger={p.isActive}
                              onClick={() => setStatusTarget(p)}
                            />
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={data.page} totalPages={data.totalPages} total={data.total} onChange={(page) => setFilter((f) => ({ ...f, page }))} />
          </>
        )}
      </Card>

      <PrescriberFormModal
        open={formTarget !== undefined}
        prescriber={formTarget ?? null}
        onClose={() => setFormTarget(undefined)}
        onSaved={(p, created) => setNotice(`${p.displayName} ${created ? 'ajouté' : 'mis à jour'}.`)}
      />

      <CommissionRateModal
        target={rateTarget && { id: rateTarget.id, fullName: rateTarget.displayName, enabled: !!rateTarget.commission?.enabled, percent: rateTarget.commission?.percent ?? null }}
        defaultPercent={rateTarget?.commission?.defaultPercent ?? '10.00'}
        onClose={() => setRateTarget(null)}
        onSaved={setNotice}
      />

      <ReasonModal
        open={!!statusTarget}
        title={`${statusTarget?.isActive ? 'Désactiver' : 'Réactiver'} ${statusTarget?.displayName ?? ''}`}
        confirmLabel={statusTarget?.isActive ? 'Désactiver' : 'Réactiver'}
        danger={statusTarget?.isActive}
        placeholder={statusTarget?.isActive ? 'Ex. : a quitté la structure' : 'Ex. : retour dans la structure'}
        onClose={() => setStatusTarget(null)}
        onConfirm={async (reason) => {
          if (!statusTarget) return;
          const saved = await update.mutateAsync({ id: statusTarget.id, body: { isActive: !statusTarget.isActive, reason } });
          setNotice(`${saved.displayName} ${saved.isActive ? 'réactivé' : 'désactivé'}.`);
        }}
      />
    </div>
  );
}
