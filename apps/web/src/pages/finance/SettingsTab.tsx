import { useQuery } from '@tanstack/react-query';
import { Lock, Pencil, Plus, RefreshCw, Unlock } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  ACCOUNT_CLASS_LABELS,
  CASH_FLOW_DIRECTION_LABELS,
  categorySchema,
  createAccountSchema,
  todayIso,
  type CashFlowDirection,
  type CashOperationCategoryDto,
} from '@lims/shared';
import { useAuth } from '@/auth/useAuth';
import { Button } from '@/components/ui/Button';
import { SelectField, TextField } from '@/components/ui/Field';
import { Alert, Badge, LoadingBlock } from '@/components/ui/feedback';
import { IconAction } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { Card } from '@/components/ui/PageHeader';
import { ReasonModal } from '@/components/ui/ReasonModal';
import { accountsQuery, categoriesQuery, statusQuery, useBackfill, useClosePeriod, useCreateAccount, useReopenPeriod, useSaveCategory, useUpdateAccount } from '@/features/finance';
import { errorMessage, formatDate, formatDateTime, zodFieldErrors } from '@/lib/utils';

export function SettingsTab() {
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <div className="space-y-6">
      {notice && <Alert tone="success">{notice}</Alert>}
      <StatusCard onNotice={setNotice} />
      <CategoriesCard onNotice={setNotice} />
      <AccountsCard onNotice={setNotice} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// État, reprise, périodes
// ---------------------------------------------------------------------------

function StatusCard({ onNotice }: { onNotice: (m: string) => void }) {
  const { hasRole } = useAuth();
  const status = useQuery(statusQuery);
  const backfill = useBackfill();
  const close = useClosePeriod();
  const reopen = useReopenPeriod();
  const today = todayIso();
  const lastMonth = (() => {
    const [y, m] = today.split('-').map(Number);
    return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  })();
  const [period, setPeriod] = useState(lastMonth);
  const [error, setError] = useState<string | null>(null);
  const [reopenPeriod, setReopenPeriod] = useState<string | null>(null);

  if (status.isLoading) return <LoadingBlock />;
  if (status.isError) return <Alert tone="error">{errorMessage(status.error)}</Alert>;
  const s = status.data!;
  const pending = s.unposted.payments + s.unposted.payouts + s.unposted.cashSessions + s.unposted.cashOperations;

  return (
    <Card className="space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-slate-900">État de la comptabilité</h3>
          <p className="text-sm text-slate-500">
            {pending === 0
              ? 'Tous les documents de caisse sont comptabilisés.'
              : `${pending} document(s) à comptabiliser : ${s.unposted.payments} encaissement(s), ${s.unposted.payouts} rétrocession(s), ${s.unposted.cashOperations} opération(s), ${s.unposted.cashSessions} clôture(s).`}
            {s.lastEntryDate && ` Dernière écriture : ${formatDate(s.lastEntryDate)}.`}
          </p>
        </div>
        <Button
          variant="secondary"
          icon={RefreshCw}
          loading={backfill.isPending}
          onClick={async () => {
            setError(null);
            try {
              const r = await backfill.mutateAsync();
              onNotice(r.skipped ? 'Une reprise est déjà en cours.' : `Reprise : ${r.posted} document(s) comptabilisé(s)${r.failed ? `, ${r.failed} en échec (voir le journal de l’API)` : ''}.`);
            } catch (err) {
              setError(errorMessage(err));
            }
          }}
        >
          Comptabiliser les documents en attente
        </Button>
      </div>

      <div>
        <h4 className="mb-2 text-sm font-semibold text-slate-800">Clôture mensuelle</h4>
        <p className="mb-2 text-sm text-slate-500">Une fois un mois clôturé, plus aucune écriture ne peut y être datée. Seul l’administrateur peut rouvrir un mois.</p>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            try {
              await close.mutateAsync({ period });
              onNotice(`Période ${period} clôturée.`);
            } catch (err) {
              setError(errorMessage(err));
            }
          }}
        >
          <TextField label="Mois à clôturer" type="month" value={period} max={lastMonth} onChange={(e) => setPeriod(e.target.value)} containerClassName="w-48" />
          <Button type="submit" icon={Lock} loading={close.isPending}>
            Clôturer
          </Button>
        </form>
        {error && (
          <Alert tone="error" className="mt-2">
            {error}
          </Alert>
        )}
        {s.closedPeriods.length > 0 && (
          <ul className="mt-3 divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
            {s.closedPeriods.map((p) => (
              <li key={p.period} className="flex items-center justify-between px-3 py-2">
                <span>
                  <span className="font-mono font-medium">{p.period}</span>
                  <span className="text-slate-500">
                    {' '}
                    · clôturé le {formatDateTime(p.closedAt)} par {p.closedBy ?? '—'}
                    {p.note && ` · ${p.note}`}
                  </span>
                </span>
                {hasRole('ADMIN') && <IconAction label="Rouvrir le mois" icon={Unlock} onClick={() => setReopenPeriod(p.period)} />}
              </li>
            ))}
          </ul>
        )}
      </div>
      <ReasonModal
        open={!!reopenPeriod}
        title={`Rouvrir la période ${reopenPeriod ?? ''}`}
        description="Des écritures pourront de nouveau être datées de ce mois. La réouverture est tracée dans la piste d’audit."
        confirmLabel="Rouvrir"
        onClose={() => setReopenPeriod(null)}
        onConfirm={async (reason) => {
          await reopen.mutateAsync({ period: reopenPeriod!, reason });
          onNotice(`Période ${reopenPeriod} rouverte.`);
        }}
      />
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Rubriques de caisse
// ---------------------------------------------------------------------------

function CategoriesCard({ onNotice }: { onNotice: (m: string) => void }) {
  const categories = useQuery(categoriesQuery);
  const [editing, setEditing] = useState<CashOperationCategoryDto | 'new' | null>(null);
  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="font-semibold text-slate-900">Rubriques de caisse</h3>
          <p className="text-sm text-slate-500">Chaque rubrique de dépense ou d’entrée est rattachée au compte qui sera débité ou crédité.</p>
        </div>
        <Button size="sm" icon={Plus} onClick={() => setEditing('new')}>
          Nouvelle rubrique
        </Button>
      </div>
      {categories.data && (
        <div className="grid gap-4 md:grid-cols-2">
          {(['OUT', 'IN'] as CashFlowDirection[]).map((d) => (
            <div key={d}>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{d === 'OUT' ? 'Sorties' : 'Entrées'}</p>
              <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
                {categories.data
                  .filter((c) => c.direction === d)
                  .map((c) => (
                    <li key={c.id} className="flex items-center justify-between px-3 py-1.5">
                      <span className={c.isActive ? '' : 'text-slate-400 line-through'}>
                        {c.label} <span className="font-mono text-xs text-slate-500">{c.account.number}</span>
                      </span>
                      <IconAction label="Modifier" icon={Pencil} onClick={() => setEditing(c)} />
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      <CategoryModal target={editing} onClose={() => setEditing(null)} onSaved={(m) => onNotice(m)} />
    </Card>
  );
}

function CategoryModal({ target, onClose, onSaved }: { target: CashOperationCategoryDto | 'new' | null; onClose: () => void; onSaved: (m: string) => void }) {
  const accounts = useQuery({ ...accountsQuery, enabled: !!target });
  const save = useSaveCategory();
  const [form, setForm] = useState({ code: '', label: '', direction: 'OUT' as CashFlowDirection, accountId: '', isActive: true, sortOrder: '0' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setErrors({});
    setFormError(null);
    setForm(
      target === 'new'
        ? { code: '', label: '', direction: 'OUT', accountId: '', isActive: true, sortOrder: '100' }
        : { code: target.code, label: target.label, direction: target.direction, accountId: target.account.id, isActive: target.isActive, sortOrder: String(target.sortOrder) },
    );
  }, [target]);

  const allowed = form.direction === 'OUT' ? [2, 4, 5, 6] : [1, 4, 5, 7];
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = categorySchema.safeParse(form);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error.issues));
      return;
    }
    try {
      const c = await save.mutateAsync({ id: target !== 'new' && target ? target.id : undefined, body: parsed.data });
      onSaved(`Rubrique « ${c.label} » enregistrée.`);
      onClose();
    } catch (err) {
      setFormError(errorMessage(err));
    }
  };
  return (
    <Modal
      open={!!target}
      onClose={onClose}
      title={target === 'new' ? 'Nouvelle rubrique de caisse' : 'Modifier la rubrique'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="category-form" loading={save.isPending}>
            Enregistrer
          </Button>
        </>
      }
    >
      <form id="category-form" onSubmit={submit} noValidate className="space-y-3">
        {formError && <Alert tone="error">{formError}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Code" required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} error={errors.code} />
          <SelectField label="Sens" value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value as CashFlowDirection, accountId: '' })}>
            <option value="OUT">{CASH_FLOW_DIRECTION_LABELS.OUT}</option>
            <option value="IN">{CASH_FLOW_DIRECTION_LABELS.IN}</option>
          </SelectField>
        </div>
        <TextField label="Libellé" required value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} error={errors.label} />
        <SelectField label="Compte de contrepartie" required value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })} error={errors.accountId}>
          <option value="">— Choisir —</option>
          {(accounts.data ?? [])
            .filter((a) => a.isActive && allowed.includes(a.class))
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.number} {a.label}
              </option>
            ))}
        </SelectField>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Ordre d’affichage" inputMode="numeric" value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: e.target.value })} />
          <label className="flex items-center gap-2 pt-7 text-sm">
            <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Active
          </label>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Plan comptable
// ---------------------------------------------------------------------------

function AccountsCard({ onNotice }: { onNotice: (m: string) => void }) {
  const accounts = useQuery(accountsQuery);
  const create = useCreateAccount();
  const update = useUpdateAccount();
  const [form, setForm] = useState({ number: '', label: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [cls, setCls] = useState<number | null>(null);

  const list = (accounts.data ?? []).filter((a) => cls === null || a.class === cls);
  return (
    <Card className="p-4">
      <div className="mb-3">
        <h3 className="font-semibold text-slate-900">Plan comptable (SYSCOHADA révisé)</h3>
        <p className="text-sm text-slate-500">Les comptes marqués « système » servent à la comptabilisation automatique et ne peuvent pas être désactivés.</p>
      </div>
      <form
        className="mb-3 flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          const parsed = createAccountSchema.safeParse(form);
          if (!parsed.success) {
            setErrors(zodFieldErrors(parsed.error.issues));
            return;
          }
          setErrors({});
          try {
            const a = await create.mutateAsync(parsed.data);
            onNotice(`Compte ${a.number} créé.`);
            setForm({ number: '', label: '' });
          } catch (err) {
            setError(errorMessage(err));
          }
        }}
      >
        <TextField label="N° de compte" inputMode="numeric" value={form.number} onChange={(e) => setForm({ ...form, number: e.target.value })} error={errors.number} containerClassName="w-36" />
        <TextField label="Intitulé" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} error={errors.label} containerClassName="min-w-64 flex-1" />
        <Button type="submit" icon={Plus} loading={create.isPending}>
          Ajouter
        </Button>
        <SelectField label="Classe" value={cls ?? ''} onChange={(e) => setCls(e.target.value ? Number(e.target.value) : null)} containerClassName="ml-auto w-72">
          <option value="">Toutes les classes</option>
          {Object.entries(ACCOUNT_CLASS_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {k} — {v}
            </option>
          ))}
        </SelectField>
      </form>
      {error && (
        <Alert tone="error" className="mb-2">
          {error}
        </Alert>
      )}
      <div className="max-h-96 overflow-y-auto rounded-md border border-slate-200">
        <table className="min-w-full text-sm">
          <tbody className="divide-y divide-slate-100">
            {list.map((a) => (
              <tr key={a.id} className={a.isActive ? '' : 'text-slate-400'}>
                <td className="w-24 px-3 py-1.5 font-mono">{a.number}</td>
                <td className="px-3 py-1.5">
                  {a.label}{' '}
                  {a.isSystem && (
                    <span className="ml-1">
                      <Badge tone="info">système</Badge>
                    </span>
                  )}
                </td>
                <td className="w-32 px-3 py-1.5 text-right">
                  {!a.isSystem && (
                    <button
                      type="button"
                      className="text-xs text-brand-700 hover:underline"
                      onClick={async () => {
                        try {
                          await update.mutateAsync({ id: a.id, body: { isActive: !a.isActive } });
                        } catch (err) {
                          setError(errorMessage(err));
                        }
                      }}
                    >
                      {a.isActive ? 'Désactiver' : 'Réactiver'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
