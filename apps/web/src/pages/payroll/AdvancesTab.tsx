import { useQuery } from '@tanstack/react-query';
import { Ban, HandCoins, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPayrollAdvanceSchema, formatPayrollMonth, PAYROLL_ADVANCE_KIND_LABELS, PAYROLL_ADVANCE_KINDS, type PayrollAdvanceDto, type PayrollAdvanceKind } from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { SelectField, TextField } from '@/components/ui/Field';
import { Alert, Badge, EmptyState, LoadingBlock } from '@/components/ui/feedback';
import { IconAction } from '@/components/ui/IconAction';
import { Card } from '@/components/ui/PageHeader';
import { ReasonModal } from '@/components/ui/ReasonModal';
import { payrollAdvancesQuery, payrollAgentsQuery, payrollOverviewQuery, useCancelPayrollAdvance, useCreatePayrollAdvance } from '@/features/payroll';
import { errorMessage, zodFieldErrors } from '@/lib/utils';
import { currencyOptions, formatAmount, FormModal, newRequestKey, Td, Th, toPayrollCurrency, type PayrollCurrency } from './common';

export function AdvancesTab() {
  const advances = useQuery(payrollAdvancesQuery);
  const cancel = useCancelPayrollAdvance();
  const [creating, setCreating] = useState(false);
  const [cancelling, setCancelling] = useState<PayrollAdvanceDto | null>(null);
  if (advances.isLoading) return <LoadingBlock />;
  if (advances.isError) return <Alert tone="error">{errorMessage(advances.error)}</Alert>;
  const rows = advances.data!;
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
        <p className="max-w-2xl text-sm text-slate-500">
          Chaque avance est remboursée par une retenue mensuelle sur la paie. L’argent remis à l’agent se saisit à part, dans Finance et comptabilité.
        </p>
        <Button icon={Plus} onClick={() => setCreating(true)}>
          Nouvelle avance
        </Button>
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={HandCoins} title="Aucune avance ni aucun prêt" />
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50">
              <tr>
                <Th>N°</Th>
                <Th>Agent</Th>
                <Th>Nature et motif</Th>
                <Th>Devise</Th>
                <Th right>Montant</Th>
                <Th right>Par mois</Th>
                <Th>Première retenue</Th>
                <Th right>Déjà retenu</Th>
                <Th right>Solde</Th>
                <Th />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((a) => (
                <tr key={a.id} className={a.status === 'CANCELLED' ? 'text-slate-400' : 'hover:bg-slate-50'}>
                  <Td className="whitespace-nowrap font-mono text-xs">{a.number}</Td>
                  <Td>{a.agent.fullName}</Td>
                  <Td>
                    {PAYROLL_ADVANCE_KIND_LABELS[a.kind]} <span className="block text-xs text-slate-500">{a.reason}</span>
                  </Td>
                  <Td>{a.currency}</Td>
                  <Td right>{formatAmount(a.amount)}</Td>
                  <Td right>{formatAmount(a.installment)}</Td>
                  <Td>{formatPayrollMonth(a.firstPeriod)}</Td>
                  <Td right>{formatAmount(a.repaid)}</Td>
                  <Td right className="font-medium">
                    {a.status === 'CANCELLED' ? <Badge>Annulée</Badge> : Number(a.balance) === 0 ? <Badge tone="success">Soldée</Badge> : formatAmount(a.balance)}
                  </Td>
                  <Td right>{a.status === 'ACTIVE' && Number(a.repaid) === 0 && <IconAction icon={Ban} danger label={`Annuler ${a.number}`} onClick={() => setCancelling(a)} />}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <AdvanceModal open={creating} onClose={() => setCreating(false)} />
      <ReasonModal
        open={!!cancelling}
        title={`Annuler ${cancelling?.number ?? ''}`}
        description="Aucune retenue ne sera faite pour cette avance."
        confirmLabel="Annuler l’avance"
        danger
        onClose={() => setCancelling(null)}
        onConfirm={(reason) => cancel.mutateAsync({ id: cancelling!.id, reason })}
      />
    </Card>
  );
}

function AdvanceModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const agents = useQuery(payrollAgentsQuery);
  const overview = useQuery(payrollOverviewQuery);
  const create = useCreatePayrollAdvance();
  const [requestKey, setRequestKey] = useState('');
  const [form, setForm] = useState({ agentId: '', kind: 'ADVANCE' as PayrollAdvanceKind, currency: 'CDF' as PayrollCurrency, amount: '', installment: '', firstPeriod: '', reason: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const o = overview.data;
    setRequestKey(newRequestKey());
    setForm({ agentId: '', kind: 'ADVANCE', currency: toPayrollCurrency(o?.currency), amount: '', installment: '', firstPeriod: o ? (o.firstOpenPeriod && o.firstOpenPeriod > o.currentPeriod ? o.firstOpenPeriod : o.currentPeriod) : '', reason: '' });
    setErrors({});
    setError(null);
    // Les valeurs sont reprises à l'ouverture seulement.
  }, [open]);
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  const submit = async () => {
    // Une avance se retient en une fois ; un prêt demande une mensualité.
    const parsed = createPayrollAdvanceSchema.safeParse({ ...form, requestKey, installment: form.kind === 'ADVANCE' && !form.installment ? form.amount : form.installment });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error.issues));
    try {
      await create.mutateAsync(parsed.data);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  const currency = form.currency;
  return (
    <FormModal open={open} size="lg" title="Nouvelle avance ou nouveau prêt" pending={create.isPending} error={error} onClose={onClose} onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Agent" required value={form.agentId} onChange={(e) => set({ agentId: e.target.value })} error={errors.agentId}>
          <option value="">— Choisir —</option>
          {(agents.data ?? [])
            .filter((a) => a.isActive)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.fullName} ({a.matricule})
              </option>
            ))}
        </SelectField>
        <SelectField label="Nature" value={form.kind} onChange={(e) => set({ kind: e.target.value as PayrollAdvanceKind })}>
          {PAYROLL_ADVANCE_KINDS.map((k) => (
            <option key={k} value={k}>
              {PAYROLL_ADVANCE_KIND_LABELS[k]}
            </option>
          ))}
        </SelectField>
        <SelectField label="Devise" value={form.currency} onChange={(e) => set({ currency: e.target.value as PayrollCurrency })} error={errors.currency} hint="Retenue sur la prime dans cette devise ; si le mois n’a pas d’enveloppe dans cette devise, convertie au taux du mois." containerClassName="sm:col-span-2">
          {currencyOptions}
        </SelectField>
        <TextField label={`Montant (${currency})`} required inputMode="decimal" value={form.amount} onChange={(e) => set({ amount: e.target.value })} error={errors.amount} />
        <TextField label={`Retenue par mois (${currency})`} required={form.kind === 'LOAN'} inputMode="decimal" value={form.installment} onChange={(e) => set({ installment: e.target.value })} error={errors.installment} hint={form.kind === 'ADVANCE' ? 'Vide : retenue en une seule fois.' : undefined} />
        <TextField label="Première retenue" required type="month" min={overview.data?.firstOpenPeriod ?? undefined} value={form.firstPeriod} onChange={(e) => set({ firstPeriod: e.target.value })} error={errors.firstPeriod} />
        <TextField label="Motif" required value={form.reason} onChange={(e) => set({ reason: e.target.value })} error={errors.reason} />
      </div>
    </FormModal>
  );
}
