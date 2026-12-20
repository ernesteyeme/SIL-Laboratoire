import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { ACTIVITY_RESET_WORD, activityResetSchema, type ActivityCountsDto, type ActivityResetDto, type ActivityResetInput } from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { TextAreaField, TextField } from '@/components/ui/Field';
import { Alert, LoadingBlock } from '@/components/ui/feedback';
import { Modal } from '@/components/ui/Modal';
import { Card } from '@/components/ui/PageHeader';
import { activityCountsQuery, useResetActivity } from '@/features/settings';
import { applyApiFieldErrors, errorMessage } from '@/lib/utils';

const LINES: [Exclude<keyof ActivityCountsDto, 'total'>, string][] = [
  ['patients', 'Patients'],
  ['orders', 'Demandes d’examens'],
  ['samples', 'Échantillons'],
  ['results', 'Résultats'],
  ['invoices', 'Factures'],
  ['payments', 'Paiements'],
  ['cashSessions', 'Sessions de caisse'],
  ['cashOperations', 'Opérations de caisse'],
  ['journalEntries', 'Écritures comptables'],
  ['payrollAgents', 'Paie : agents'],
  ['payrollAdvances', 'Paie : avances et prêts'],
  ['payrollSlips', 'Paie : bulletins'],
  ['auditEntries', 'Piste d’audit et journal'],
];
const FIELDS = ['confirmation', 'reason', 'password'] as const;
const EMPTY = { confirmation: '', reason: '', password: '' } as unknown as ActivityResetInput;

/** Suppression de toutes les données d'activité : après une formation ou avant la mise en service. */
export function ActivityResetCard() {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<ActivityResetDto | null>(null);

  return (
    <Card className="border-red-200 p-6">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-red-700">Remise à zéro des données</h2>
      <p className="text-sm text-slate-600">
        Supprime les patients, demandes, échantillons, résultats, factures, reçus, opérations de caisse, écritures comptables, fiches de
        non-conformité et échanges DHIS2/VLSM, ainsi que toute la paie (agents, avances et prêts, bulletins, mois clôturés, journal) et la
        piste d’audit. La numérotation repart à 1.
      </p>
      <p className="mb-4 mt-2 text-sm text-slate-600">
        Sont conservés : utilisateurs, paramètres, catalogue, prescripteurs, zones de santé, appareils et automates, contrôle qualité et
        plan comptable.
      </p>
      <Button
        variant="danger"
        icon={Trash2}
        onClick={() => {
          setDone(null);
          setOpen(true);
        }}
      >
        Remettre à zéro
      </Button>
      {done && (
        <Alert tone="success" className="mt-4" title="Données remises à zéro">
          {done.deleted.patients} patient(s) et {done.deleted.orders} demande(s) supprimés. Une copie est gardée dans la base sous le nom{' '}
          <span className="font-mono">{done.archive}</span> : notez-le, il permet à l’administrateur du serveur de revenir en arrière.
        </Alert>
      )}
      <ResetModal open={open} onClose={() => setOpen(false)} onDone={setDone} />
    </Card>
  );
}

function ResetModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (r: ActivityResetDto) => void }) {
  const counts = useQuery(activityCountsQuery(open));
  const resetData = useResetActivity();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<ActivityResetInput>({ resolver: zodResolver(activityResetSchema), defaultValues: EMPTY });

  const close = () => {
    if (resetData.isPending) return;
    reset(EMPTY);
    setFormError(null);
    onClose();
  };
  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const result = await resetData.mutateAsync(values);
      reset(EMPTY);
      onDone(result);
      onClose();
    } catch (err) {
      if (!applyApiFieldErrors(err, setError, FIELDS)) setFormError(errorMessage(err));
    }
  });

  return (
    <Modal
      open={open}
      onClose={close}
      title="Remettre les données à zéro ?"
      description="Tous les postes sont concernés. Aucun bouton ne permet de revenir en arrière."
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={resetData.isPending}>
            Annuler
          </Button>
          <Button type="submit" form="activity-reset-form" variant="danger" loading={resetData.isPending} disabled={!counts.data}>
            Tout supprimer
          </Button>
        </>
      }
    >
      <form id="activity-reset-form" onSubmit={onSubmit} noValidate autoComplete="off" className="space-y-4">
        {counts.isError && <Alert tone="error">{errorMessage(counts.error)}</Alert>}
        {counts.isLoading && <LoadingBlock />}
        {counts.data && (
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1 rounded-md bg-slate-50 p-3 text-sm sm:grid-cols-2">
            {LINES.map(([key, label]) => (
              <div key={key} className="flex justify-between gap-2">
                <dt className="text-slate-600">{label}</dt>
                <dd className="font-semibold tabular-nums text-slate-900">{counts.data[key].toLocaleString('fr-FR')}</dd>
              </div>
            ))}
          </dl>
        )}
        <Alert tone="warning">
          Les mois de paie clôturés et la piste d’audit (exigée par l’ISO 15189) seront vidés : à réserver à la fin d’une formation ou à la
          mise en service. Ne renvoyez plus vers DHIS2 une période antérieure à la remise à zéro : des zéros pourraient y remplacer les vrais chiffres.
        </Alert>
        {formError && <Alert tone="error">{formError}</Alert>}
        <TextAreaField
          label="Motif (consigné dans la piste d’audit)"
          required
          rows={2}
          placeholder="Ex. fin de la formation, mise en service"
          error={errors.reason?.message}
          {...register('reason')}
        />
        <TextField
          label={`Tapez ${ACTIVITY_RESET_WORD} pour confirmer`}
          required
          autoComplete="off"
          className="font-mono"
          error={errors.confirmation?.message}
          {...register('confirmation')}
        />
        <TextField label="Votre mot de passe" type="password" required autoComplete="current-password" error={errors.password?.message} {...register('password')} />
      </form>
    </Modal>
  );
}
