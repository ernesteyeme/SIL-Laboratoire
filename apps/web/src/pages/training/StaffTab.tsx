import { useQuery } from '@tanstack/react-query';
import { Award, Ban, Printer } from 'lucide-react';
import { useState } from 'react';
import { ROLE_LABELS, TRAINING_AUTHORIZATION_STATUS_LABELS, type TrainingProgressDto } from '@lims/shared';
import { TextField } from '@/components/ui/Field';
import { Alert, Badge, LoadingBlock } from '@/components/ui/feedback';
import { IconAction } from '@/components/ui/IconAction';
import { Card } from '@/components/ui/PageHeader';
import { ReasonModal } from '@/components/ui/ReasonModal';
import { trainingProgressQuery, useAuthorizeTraining, useRevokeTraining } from '@/features/training';
import { errorMessage, formatDate } from '@/lib/utils';
import { AUTHORIZATION_TONES } from './TrainingPage';

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Avancement du personnel actif ; habilitation délivrée ou retirée. */
export function StaffTab() {
  const { data, isLoading, error } = useQuery(trainingProgressQuery);
  const authorize = useAuthorizeTraining();
  const revoke = useRevokeTraining();
  const [search, setSearch] = useState('');
  const [onlyPending, setOnlyPending] = useState(false);
  const [granting, setGranting] = useState<TrainingProgressDto | null>(null);
  const [revoking, setRevoking] = useState<TrainingProgressDto | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (isLoading) return <LoadingBlock />;
  if (error || !data) return <Alert tone="error">{errorMessage(error)}</Alert>;
  const valid = data.filter((r) => r.authorizationStatus === 'VALID').length;
  const rows = data.filter((r) => fold(`${r.user.fullName} ${r.user.username}`).includes(fold(search.trim())) && (!onlyPending || r.authorizationStatus !== 'VALID'));

  return (
    <>
      {notice && (
        <Alert tone="success" className="mb-4">
          {notice}
        </Alert>
      )}
      <p className="mb-4 text-slate-700">
        {valid} agent{valid > 1 ? 's' : ''} habilité{valid > 1 ? 's' : ''} sur {data.length}. L’habilitation est un suivi : elle n’ouvre et ne bloque aucun accès.
      </p>
      <div className="mb-4 flex flex-wrap items-end gap-4">
        <div className="w-72">
          <TextField label="Rechercher un agent" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm text-slate-700">
          <input type="checkbox" checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} className="size-4 accent-brand-700" />
          Sans habilitation valable
        </label>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 text-left text-slate-500">
            <tr>
              <th className="px-4 py-3">Agent</th>
              <th className="px-4 py-3">Rôles et services</th>
              <th className="px-4 py-3">Leçons</th>
              <th className="px-4 py-3">Habilitation</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.user.id} className="align-top">
                <td className="px-4 py-3">
                  <p className="font-medium text-slate-900">{r.user.fullName}</p>
                  <p className="text-xs text-slate-500">{r.user.username}</p>
                </td>
                <td className="px-4 py-3 text-slate-700">
                  {r.roles.map((x) => ROLE_LABELS[x]).join(', ')}
                  {r.sections.length > 0 && <p className="text-xs text-slate-500">{r.sections.join(', ')}</p>}
                </td>
                <td className="max-w-64 px-4 py-3">
                  <p className="font-medium text-slate-900">
                    {r.passed} / {r.required}
                  </p>
                  {r.missing.length > 0 && <p className="text-xs text-slate-500">Reste : {r.missing.join(', ')}</p>}
                </td>
                <td className="px-4 py-3">
                  <Badge tone={AUTHORIZATION_TONES[r.authorizationStatus]}>{TRAINING_AUTHORIZATION_STATUS_LABELS[r.authorizationStatus]}</Badge>
                  {r.authorization && r.authorizationStatus !== 'REVOKED' && (
                    <p className="mt-1 text-xs text-slate-500">
                      jusqu’au {formatDate(r.authorization.expiresAt)}
                      <br />
                      par {r.authorization.grantedBy}
                    </p>
                  )}
                  {r.authorizationStatus === 'REVOKED' && <p className="mt-1 max-w-48 text-xs text-slate-500">{r.authorization?.revokeReason}</p>}
                </td>
                <td className="px-4 py-3">
                  <div className="flex justify-end gap-1">
                    {r.canAuthorize && <IconAction label={r.authorizationStatus === 'VALID' ? 'Renouveler l’habilitation' : 'Délivrer l’habilitation'} icon={Award} onClick={() => setGranting(r)} />}
                    {r.authorization && r.authorizationStatus === 'VALID' && (
                      <>
                        <IconAction label="Imprimer l’attestation" icon={Printer} onClick={() => window.open(`/impression/habilitation/${r.authorization!.id}`, '_blank')} />
                        <IconAction label="Retirer l’habilitation" icon={Ban} onClick={() => setRevoking(r)} />
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  Aucun agent ne correspond.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      <ReasonModal
        open={!!granting}
        title="Délivrer l’habilitation"
        description={`${granting?.user.fullName ?? ''} a réussi toutes ses leçons. Décrivez l’exercice pratique que vous avez observé.`}
        placeholder="Ex. Réception de 3 échantillons et saisie d’une NFS, sans aide."
        label="Exercice pratique observé"
        confirmLabel="Délivrer pour 12 mois"
        onClose={() => setGranting(null)}
        onConfirm={async (note) => {
          await authorize.mutateAsync({ userId: granting!.user.id, note });
          setNotice(`Habilitation délivrée à ${granting!.user.fullName}.`);
          setGranting(null);
        }}
      />
      <ReasonModal
        open={!!revoking}
        title="Retirer l’habilitation"
        description={`${revoking?.user.fullName ?? ''} devra refaire l’exercice pratique. Son compte reste actif : désactivez-le ou changez ses rôles si nécessaire.`}
        confirmLabel="Retirer"
        danger
        onClose={() => setRevoking(null)}
        onConfirm={async (reason) => {
          await revoke.mutateAsync({ id: revoking!.authorization!.id, reason });
          setNotice(`Habilitation de ${revoking!.user.fullName} retirée.`);
          setRevoking(null);
        }}
      />
    </>
  );
}
