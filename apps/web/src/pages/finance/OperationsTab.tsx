import { useQuery } from '@tanstack/react-query';
import { ArrowDownCircle, ArrowUpCircle, Ban, Printer, Receipt } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  CASH_FLOW_DIRECTION_LABELS,
  convertCents,
  createCashOperationSchema,
  fromCents,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  PAYMENT_METHODS_WITH_REFERENCE,
  toCents,
  todayIso,
  type CashFlowDirection,
  type PaymentMethod,
} from '@lims/shared';
import { useAuth } from '@/auth/useAuth';
import { Button } from '@/components/ui/Button';
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field';
import { Alert, Badge, EmptyState, LoadingBlock } from '@/components/ui/feedback';
import { IconAction } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { Card } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { ReasonModal } from '@/components/ui/ReasonModal';
import { currentSessionQuery, openPrint, todayRateQuery } from '@/features/billing';
import { categoriesQuery, useCancelCashOperation, useCashOperations, useCreateCashOperation, type OperationsFilter } from '@/features/finance';
import { cn, errorMessage, formatDateTime, formatMoney, zodFieldErrors } from '@/lib/utils';
import { monthStart } from './ReportPanel';

function newRequestKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function OperationsTab({ currencies }: { currencies: string[] }) {
  const { hasRole } = useAuth();
  const canCancel = hasRole('ADMIN');
  const today = todayIso();
  const [filter, setFilter] = useState<OperationsFilter>({ page: 1, pageSize: 20, from: monthStart(today), to: today });
  const list = useCashOperations(filter);
  const categories = useQuery(categoriesQuery);
  const [creating, setCreating] = useState<CashFlowDirection | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; id?: string } | null>(null);
  const cancel = useCancelCashOperation();
  const base = currencies[0] ?? 'CDF';

  return (
    <div className="space-y-4">
      {notice && (
        <Alert tone="success">
          {notice.text}
          {notice.id && (
            <button type="button" className="ml-2 font-medium underline" onClick={() => openPrint(`/impression/finance/bon/${notice.id}`)}>
              Imprimer le bon de caisse
            </button>
          )}
        </Alert>
      )}
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <TextField label="Du" type="date" value={filter.from ?? ''} max={today} onChange={(e) => setFilter({ ...filter, from: e.target.value || undefined, page: 1 })} containerClassName="w-40" />
        <TextField label="Au" type="date" value={filter.to ?? ''} max={today} onChange={(e) => setFilter({ ...filter, to: e.target.value || undefined, page: 1 })} containerClassName="w-40" />
        <SelectField
          label="Sens"
          value={filter.direction ?? ''}
          onChange={(e) => setFilter({ ...filter, direction: (e.target.value || undefined) as CashFlowDirection | undefined, page: 1 })}
          containerClassName="w-36"
        >
          <option value="">Tous</option>
          <option value="OUT">Sorties</option>
          <option value="IN">Entrées</option>
        </SelectField>
        <SelectField label="Rubrique" value={filter.categoryId ?? ''} onChange={(e) => setFilter({ ...filter, categoryId: e.target.value || undefined, page: 1 })} containerClassName="w-64">
          <option value="">Toutes</option>
          {(categories.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {CASH_FLOW_DIRECTION_LABELS[c.direction]} · {c.label}
            </option>
          ))}
        </SelectField>
        <div className="ml-auto flex gap-2">
          <Button icon={ArrowUpCircle} onClick={() => setCreating('OUT')}>
            Nouvelle dépense
          </Button>
          <Button variant="secondary" icon={ArrowDownCircle} onClick={() => setCreating('IN')}>
            Nouvelle entrée
          </Button>
        </div>
      </Card>

      {list.isError ? (
        <Alert tone="error">{errorMessage(list.error)}</Alert>
      ) : !list.data ? (
        <LoadingBlock />
      ) : list.data.items.length === 0 ? (
        <Card>
          <EmptyState icon={Receipt} title="Aucune opération de caisse">
            Enregistrez ici les dépenses (réactifs, carburant, loyer…), les recettes diverses et les mouvements de fonds (versement en banque, approvisionnement).
          </EmptyState>
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">N° · date</th>
                <th className="px-3 py-2">Rubrique</th>
                <th className="px-3 py-2">Bénéficiaire / remettant · objet</th>
                <th className="px-3 py-2">Mode</th>
                <th className="px-3 py-2 text-right">Montant</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.data.items.map((o) => (
                <tr key={o.id} className={cn(o.status === 'CANCELLED' && 'opacity-60')}>
                  <td className="whitespace-nowrap px-3 py-2">
                    <p className="font-mono text-xs font-medium">{o.number}</p>
                    <p className="text-xs text-slate-500">{formatDateTime(o.performedAt)}</p>
                  </td>
                  <td className="px-3 py-2">
                    <Badge tone={o.direction === 'OUT' ? 'warning' : 'success'}>{CASH_FLOW_DIRECTION_LABELS[o.direction]}</Badge> <span className="ml-1">{o.category.label}</span>
                    <p className="text-xs text-slate-500">Compte {o.category.accountNumber}</p>
                  </td>
                  <td className="px-3 py-2">
                    <p className="font-medium text-slate-800">{o.counterparty}</p>
                    <p className="text-xs text-slate-500">
                      {o.description}
                      {o.documentRef && ` · pièce ${o.documentRef}`}
                    </p>
                    {o.status === 'CANCELLED' && (
                      <p className="text-xs text-red-700">
                        Annulée par {o.cancelledBy ?? '—'} : {o.cancellationReason}
                      </p>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-600">
                    {PAYMENT_METHOD_LABELS[o.method]}
                    {o.reference && <p>réf. {o.reference}</p>}
                    {o.cashSessionNumber && <p>session {o.cashSessionNumber}</p>}
                    <p>par {o.performedBy ?? '—'}</p>
                  </td>
                  <td className={cn('whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums', o.direction === 'OUT' ? 'text-amber-800' : 'text-emerald-700')}>
                    {o.direction === 'OUT' ? '− ' : '+ '}
                    {formatMoney(o.tenderedAmount, o.currency)}
                    {o.currency !== base && <p className="text-xs font-normal text-slate-500">{formatMoney(o.amount, base)}</p>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    <IconAction label="Imprimer le bon de caisse" icon={Printer} onClick={() => openPrint(`/impression/finance/bon/${o.id}`)} />
                    {canCancel && o.status === 'RECORDED' && <IconAction label="Annuler l’opération" icon={Ban} danger onClick={() => setCancelId(o.id)} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.data.totalPages > 1 && <Pagination page={filter.page} totalPages={list.data.totalPages} total={list.data.total} onChange={(page) => setFilter({ ...filter, page })} />}
        </Card>
      )}

      <OperationModal
        direction={creating}
        currencies={currencies}
        onClose={() => setCreating(null)}
        onSaved={(o) => setNotice({ text: `Opération ${o.number} enregistrée et comptabilisée.`, id: o.id })}
      />
      <ReasonModal
        open={!!cancelId}
        title="Annuler l’opération de caisse"
        description="L’opération reste visible (annulée) et son écriture est contre-passée. En espèces, l’annulation n’est possible que tant que la session de caisse est ouverte."
        confirmLabel="Annuler l’opération"
        danger
        onClose={() => setCancelId(null)}
        onConfirm={async (reason) => {
          const o = await cancel.mutateAsync({ id: cancelId!, reason });
          setNotice({ text: `Opération ${o.number} annulée.` });
        }}
      />
    </div>
  );
}

function OperationModal({
  direction,
  currencies,
  onClose,
  onSaved,
}: {
  direction: CashFlowDirection | null;
  currencies: string[];
  onClose: () => void;
  onSaved: (o: { id: string; number: string }) => void;
}) {
  const create = useCreateCashOperation();
  const categories = useQuery(categoriesQuery);
  const session = useQuery({ ...currentSessionQuery, enabled: !!direction, retry: false });
  const base = currencies[0] ?? 'CDF';
  const { data: rate } = useQuery({ ...todayRateQuery, enabled: !!direction && currencies.length > 1 });
  const [requestKey, setRequestKey] = useState('');
  const empty = { categoryId: '', amount: '', currency: base, method: 'CASH' as PaymentMethod, reference: '', counterparty: '', description: '', documentRef: '' };
  const [form, setForm] = useState(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (direction) {
      setRequestKey(newRequestKey());
      setForm({ ...empty, currency: base });
      setErrors({});
      setFormError(null);
    }
  }, [direction]);

  const options = (categories.data ?? []).filter((c) => c.direction === direction && c.isActive);
  const converted = useMemo(() => {
    if (form.currency === base || !rate) return null;
    try {
      return convertCents(toCents(form.amount), form.currency, base, rate.cdfPerUsd);
    } catch {
      return null;
    }
  }, [form.amount, form.currency, base, rate]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const parsed = createCashOperationSchema.safeParse({
      requestKey,
      direction,
      ...form,
      reference: form.reference || null,
      documentRef: form.documentRef || null,
    });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    try {
      const o = await create.mutateAsync(parsed.data);
      onSaved(o);
      onClose();
    } catch (err) {
      setFormError(errorMessage(err));
    }
  };

  const out = direction === 'OUT';
  return (
    <Modal
      open={!!direction}
      onClose={onClose}
      size="lg"
      title={out ? 'Nouvelle dépense ou sortie de fonds' : 'Nouvelle entrée de fonds'}
      description="L’opération est comptabilisée automatiquement (compte de la rubrique / compte de trésorerie du mode de paiement)."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="cash-op-form" loading={create.isPending}>
            Enregistrer
          </Button>
        </>
      }
    >
      <form id="cash-op-form" onSubmit={submit} noValidate className="space-y-4">
        {formError && <Alert tone="error">{formError}</Alert>}
        <SelectField label="Rubrique" required value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} error={errors.categoryId}>
          <option value="">— Choisir —</option>
          {options.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label} ({c.account.number})
            </option>
          ))}
        </SelectField>
        <div className="grid gap-3 sm:grid-cols-3">
          <TextField
            label="Montant"
            required
            inputMode="decimal"
            value={form.amount}
            onChange={(e) => setForm({ ...form, amount: e.target.value })}
            error={errors.amount}
            containerClassName="sm:col-span-2"
            hint={form.currency !== base ? (rate ? `≈ ${converted !== null ? formatMoney(fromCents(converted), base) : '—'} au taux du jour` : 'Taux du jour non saisi.') : undefined}
          />
          <SelectField label="Devise" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
            {currencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </SelectField>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Mode de paiement" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value as PaymentMethod })}>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {PAYMENT_METHOD_LABELS[m]}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Référence de la transaction"
            required={PAYMENT_METHODS_WITH_REFERENCE.includes(form.method)}
            value={form.reference}
            onChange={(e) => setForm({ ...form, reference: e.target.value })}
            error={errors.reference}
          />
        </div>
        {form.method === 'CASH' &&
          (session.data ? (
            <Alert tone="info">Mouvement d’espèces de votre session {session.data.number} : il sera pris en compte dans les espèces attendues à la clôture.</Alert>
          ) : (
            <Alert tone="warning">Une opération en espèces exige une session de caisse ouverte à votre nom.</Alert>
          ))}
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label={out ? 'Bénéficiaire' : 'Remettant'}
            required
            value={form.counterparty}
            onChange={(e) => setForm({ ...form, counterparty: e.target.value })}
            error={errors.counterparty}
          />
          <TextField
            label="N° de pièce justificative"
            value={form.documentRef}
            onChange={(e) => setForm({ ...form, documentRef: e.target.value })}
            error={errors.documentRef}
            hint="Facture fournisseur, bon, bordereau…"
          />
        </div>
        <TextAreaField label="Objet" required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} error={errors.description} />
      </form>
    </Modal>
  );
}
