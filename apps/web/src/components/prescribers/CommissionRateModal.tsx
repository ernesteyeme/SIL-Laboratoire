import { useEffect, useState, type FormEvent } from 'react';
import { commissionPercentSchema } from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/Field';
import { Alert } from '@/components/ui/feedback';
import { Modal } from '@/components/ui/Modal';
import { useSetDefaultCommissionRate, useSetPrescriberCommissionRate } from '@/features/prescriberCommissions';
import { errorMessage } from '@/lib/utils';

export const formatPercent = (p: string) => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(Number(p))} %`;

/** Prescripteur à régler ; `percent` : taux propre, null = taux par défaut. */
export interface CommissionTarget {
  id: string;
  fullName: string;
  enabled: boolean;
  percent: string | null;
}

/** Rétrocession d'un prescripteur (accordée ou non, taux), ou taux par défaut du laboratoire. */
export function CommissionRateModal({
  target,
  defaultPercent,
  onClose,
  onSaved,
}: {
  target: CommissionTarget | 'default' | null;
  defaultPercent: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const setDefault = useSetDefaultCommissionRate();
  const setOwn = useSetPrescriberCommissionRate();
  const isDefault = target === 'default';
  const prescriber = target && target !== 'default' ? target : null;
  const key = prescriber?.id ?? target;
  const [enabled, setEnabled] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!key) return;
    setEnabled(prescriber?.enabled ?? true);
    setValue(String(Number(prescriber?.percent ?? defaultPercent)));
    setError(undefined);
    setFormError(null);
    // Réinitialisée à l'ouverture seulement : un rafraîchissement de la liste n'efface pas la saisie.
  }, [key]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const parsed = commissionPercentSchema.safeParse(value);
    if (!parsed.success && (isDefault || enabled)) {
      setError(parsed.error.issues[0]?.message);
      return;
    }
    try {
      if (isDefault) {
        const r = await setDefault.mutateAsync(parsed.data!);
        onSaved(`Taux par défaut : ${formatPercent(r.percent)} (paiements futurs).`);
      } else if (prescriber) {
        // Un taux égal au taux par défaut le suit, y compris s'il change ensuite.
        const percent = !enabled ? prescriber.percent : Number(parsed.data) === Number(defaultPercent) ? null : parsed.data!;
        const r = await setOwn.mutateAsync({ id: prescriber.id, enabled, percent });
        onSaved(r.enabled ? `Rétrocession de ${formatPercent(r.percent ?? defaultPercent)} accordée à ${prescriber.fullName} (paiements futurs).` : `${prescriber.fullName} ne reçoit pas de rétrocession (paiements futurs).`);
      }
      onClose();
    } catch (err) {
      setFormError(errorMessage(err));
    }
  };

  return (
    <Modal
      open={!!target}
      onClose={onClose}
      title={isDefault ? 'Taux de rétrocession par défaut' : 'Rétrocession du prescripteur'}
      description={
        isDefault
          ? 'S’applique aux prescripteurs à qui la rétrocession est accordée sans taux propre, pour les paiements encaissés à partir de maintenant.'
          : `${prescriber?.fullName ?? ''} — s’applique aux paiements encaissés à partir de maintenant.`
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="commission-rate-form" loading={setDefault.isPending || setOwn.isPending}>
            Enregistrer
          </Button>
        </>
      }
    >
      <form id="commission-rate-form" onSubmit={(e) => void submit(e)} noValidate className="space-y-3">
        {formError && <Alert tone="error">{formError}</Alert>}
        {prescriber && (
          <label className="flex items-center gap-2 text-sm font-medium text-slate-900">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="size-4 accent-brand-700" />
            Ce prescripteur reçoit une rétrocession
          </label>
        )}
        {(isDefault || enabled) && (
          <TextField
            label="Taux (%)"
            required
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            error={error}
            autoFocus={isDefault}
            hint={isDefault ? 'Entre 0 et 100, deux décimales au plus.' : `Taux par défaut du laboratoire : ${formatPercent(defaultPercent)}.`}
          />
        )}
        {prescriber?.enabled && !enabled && <p className="text-sm text-slate-600">Les sommes déjà dues sur les paiements encaissés restent dues.</p>}
      </form>
    </Modal>
  );
}
