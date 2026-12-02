import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Ban, Banknote, BadgePercent, CircleDollarSign, FileText, HandCoins, History, Percent, Printer, Stethoscope, Wallet } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  COMMISSION_BALANCE_FILTER_LABELS,
  COMMISSION_BALANCE_FILTERS,
  commissionPercentSchema,
  convertCents,
  createPayoutSchema,
  fromCents,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  PAYMENT_METHODS_WITH_REFERENCE,
  PRESCRIBER_PAYOUT_STATUS_LABELS,
  toCents,
  todayIso,
  type CommissionBalanceFilter,
  type CommissionSummaryDto,
  type CommissionSummaryRowDto,
  type PaymentMethod,
} from '@lims/shared';
import { COMMISSION_CANCEL_ROLES, COMMISSION_PAYOUT_ROLES, COMMISSION_RATE_ROLES } from '@/auth/navigation';
import { useAuth } from '@/auth/useAuth';
import { Button } from '@/components/ui/Button';
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field';
import { Alert, Badge, EmptyState, LoadingBlock } from '@/components/ui/feedback';
import { IconAction } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { Card, PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { ReasonModal } from '@/components/ui/ReasonModal';
import { currentSessionQuery, openPrint, todayRateQuery } from '@/features/billing';
import {
  useCancelPayout,
  useCommissionSummary,
  useCreatePayout,
  usePayoutHistory,
  useSetDefaultCommissionRate,
  useSetPrescriberCommissionRate,
  type CommissionFilter,
} from '@/features/prescriberCommissions';
import { cn, errorMessage, formatDate, formatDateTime, formatMoney, zodFieldErrors } from '@/lib/utils';

/** Premier jour du mois de `iso` (« AAAA-MM-01 »). */
const monthStart = (iso: string) => `${iso.slice(0, 8)}01`;

/** Mois précédent : [1er ; dernier jour]. */
function previousMonth(iso: string): { from: string; to: string } {
  const [y, m] = iso.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 2, 1));
  const last = new Date(Date.UTC(y, m - 1, 0));
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
}

/** UUID v4 (clé d'idempotence) — aussi hors contexte sécurisé (HTTP sur le réseau local). */
function newRequestKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const formatPercent = (p: string) => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(Number(p))} %`;

export function PrescriberCommissionsPage() {
  const { hasRole } = useAuth();
  const canPay = hasRole(...COMMISSION_PAYOUT_ROLES);
  const canRate = hasRole(...COMMISSION_RATE_ROLES);
  const today = todayIso();

  const [draft, setDraft] = useState<CommissionFilter>({ from: monthStart(today), to: today, status: 'all' });
  const [filter, setFilter] = useState<CommissionFilter>(draft);
  const [filterError, setFilterError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; payoutId?: string } | null>(null);
  const [payFor, setPayFor] = useState<CommissionSummaryRowDto | null>(null);
  const [historyFor, setHistoryFor] = useState<CommissionSummaryRowDto | null>(null);
  const [rateFor, setRateFor] = useState<CommissionSummaryRowDto | 'default' | null>(null);

  const summary = useCommissionSummary(filter);
  // Liste des médecins du filtre : prescripteurs ayant une activité sur la période (même sans droit de lecture du référentiel).
  const options = useCommissionSummary({ from: filter.from, to: filter.to, status: 'all' });
  const data = summary.data;
  const cur = data?.currency ?? 'CDF';

  const apply = (next: CommissionFilter) => {
    if (next.from > next.to) {
      setFilterError('La date de début doit précéder la date de fin.');
      return;
    }
    setFilterError(null);
    setDraft(next);
    setFilter(next);
  };

  const printStatement = (row: CommissionSummaryRowDto) =>
    openPrint(`/impression/retrocessions/releve/${row.prescriber.id}?du=${filter.from}&au=${filter.to}`);

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Collaboration médecins"
        description="Rétrocessions aux prescripteurs : un pourcentage du montant réellement encaissé sur leurs prescriptions (paiements annulés, impayés et part tiers payant exclus)."
        actions={
          <Link to="/caisse" className="inline-flex h-10 items-center gap-2 rounded-md border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <ArrowLeft className="size-4" aria-hidden /> Caisse
          </Link>
        }
      />

      {notice && (
        <Alert tone="success" className="mb-4">
          <span>{notice.text}</span>
          {notice.payoutId && (
            <button type="button" className="ml-2 font-medium underline" onClick={() => openPrint(`/impression/retrocessions/versement/${notice.payoutId}`)}>
              Imprimer le reçu
            </button>
          )}
        </Alert>
      )}

      {/* Taux par défaut */}
      {data && (
        <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex items-center gap-3">
            <BadgePercent className="size-5 text-brand-700" aria-hidden />
            <div>
              <p className="font-semibold text-slate-900">Taux de rétrocession par défaut : {formatPercent(data.defaultPercent)}</p>
              <p className="text-xs text-slate-500">
                Appliqué à chaque paiement au moment de l’encaissement (un taux propre à un médecin le remplace). Modifier le taux n’affecte pas les paiements déjà
                enregistrés.
              </p>
            </div>
          </div>
          {canRate && (
            <Button size="sm" variant="secondary" icon={Percent} onClick={() => setRateFor('default')}>
              Modifier le taux
            </Button>
          )}
        </Card>
      )}

      {/* Filtres */}
      <Card className="mb-4 p-4">
        <form
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            apply(draft);
          }}
        >
          <TextField label="Date début" type="date" value={draft.from} max={today} onChange={(e) => setDraft({ ...draft, from: e.target.value })} required />
          <TextField label="Date fin" type="date" value={draft.to} max={today} onChange={(e) => setDraft({ ...draft, to: e.target.value })} required />
          <SelectField label="Médecin" value={draft.prescriberId ?? ''} onChange={(e) => setDraft({ ...draft, prescriberId: e.target.value || undefined })}>
            <option value="">Tous les médecins</option>
            {(options.data?.rows ?? []).map((r) => (
              <option key={r.prescriber.id} value={r.prescriber.id}>
                {r.prescriber.fullName}
              </option>
            ))}
          </SelectField>
          <SelectField label="Statut" value={draft.status} onChange={(e) => apply({ ...draft, status: e.target.value as CommissionBalanceFilter })}>
            {COMMISSION_BALANCE_FILTERS.map((s) => (
              <option key={s} value={s}>
                {COMMISSION_BALANCE_FILTER_LABELS[s]}
              </option>
            ))}
          </SelectField>
          <div className="flex items-end">
            <Button type="submit" className="w-full">
              Afficher
            </Button>
          </div>
        </form>
        <div className="mt-3 flex flex-wrap gap-2 text-sm">
          <span className="text-slate-500">Raccourcis :</span>
          <button type="button" className="text-brand-700 hover:underline" onClick={() => apply({ ...draft, from: monthStart(today), to: today })}>
            Ce mois-ci
          </button>
          <button type="button" className="text-brand-700 hover:underline" onClick={() => apply({ ...draft, ...previousMonth(today) })}>
            Mois précédent
          </button>
          <button type="button" className="text-brand-700 hover:underline" onClick={() => apply({ ...draft, from: `${today.slice(0, 4)}-01-01`, to: today })}>
            Depuis le 1er janvier
          </button>
        </div>
        {filterError && (
          <Alert tone="error" className="mt-3">
            {filterError}
          </Alert>
        )}
      </Card>

      {summary.isError ? (
        <Alert tone="error">{errorMessage(summary.error)}</Alert>
      ) : !data ? (
        <LoadingBlock />
      ) : (
        <>
          <Kpis data={data} />
          <SummaryTable
            data={data}
            loading={summary.isFetching}
            canPay={canPay}
            canRate={canRate}
            onPay={setPayFor}
            onHistory={setHistoryFor}
            onRate={setRateFor}
            onPrint={printStatement}
          />
        </>
      )}

      <PayoutModal
        row={payFor}
        filter={filter}
        currency={cur}
        secondary={data?.secondaryCurrency ?? null}
        onClose={() => setPayFor(null)}
        onSaved={(text, payoutId) => setNotice({ text, payoutId })}
      />
      <HistoryModal row={historyFor} currency={cur} onClose={() => setHistoryFor(null)} onNotice={(text) => setNotice({ text })} />
      <RateModal
        target={rateFor}
        defaultPercent={data?.defaultPercent ?? '10.00'}
        onClose={() => setRateFor(null)}
        onSaved={(text) => setNotice({ text })}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Indicateurs
// ---------------------------------------------------------------------------

function Kpis({ data }: { data: CommissionSummaryDto }) {
  const cur = data.currency;
  const share = toCents(data.labCollected) > 0 ? (toCents(data.totals.collected) * 100) / toCents(data.labCollected) : 0;
  const items = [
    {
      label: 'Encaissé via prescripteurs',
      value: formatMoney(data.totals.collected, cur),
      hint: `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(share)} % des recettes (${formatMoney(data.labCollected, cur)})`,
      icon: Wallet,
      tone: 'text-brand-700 bg-brand-50',
    },
    { label: 'Rétrocessions générées', value: formatMoney(data.totals.commissionDue, cur), hint: 'Taux figé sur chaque paiement', icon: BadgePercent, tone: 'text-sky-700 bg-sky-50' },
    { label: 'Déjà versé', value: formatMoney(data.totals.paid, cur), hint: 'Versements couvrant la période', icon: HandCoins, tone: 'text-emerald-700 bg-emerald-50' },
    {
      label: 'Reste à payer',
      value: formatMoney(data.totals.balance, cur),
      hint: `${data.rows.filter((r) => toCents(r.balance) > 0).length} médecin(s) à régler`,
      icon: CircleDollarSign,
      tone: toCents(data.totals.balance) > 0 ? 'text-amber-700 bg-amber-50' : 'text-slate-600 bg-slate-100',
    },
  ];
  return (
    <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((k) => (
        <Card key={k.label} className="flex items-start gap-3 p-4">
          <span className={cn('rounded-md p-2', k.tone)}>
            <k.icon className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{k.label}</p>
            <p className="mt-0.5 text-lg font-semibold tabular-nums text-slate-900">{k.value}</p>
            <p className="truncate text-xs text-slate-500">{k.hint}</p>
          </div>
        </Card>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tableau par médecin
// ---------------------------------------------------------------------------

function SummaryTable({
  data,
  loading,
  canPay,
  canRate,
  onPay,
  onHistory,
  onRate,
  onPrint,
}: {
  data: CommissionSummaryDto;
  loading: boolean;
  canPay: boolean;
  canRate: boolean;
  onPay: (r: CommissionSummaryRowDto) => void;
  onHistory: (r: CommissionSummaryRowDto) => void;
  onRate: (r: CommissionSummaryRowDto) => void;
  onPrint: (r: CommissionSummaryRowDto) => void;
}) {
  const cur = data.currency;
  if (data.rows.length === 0) {
    return (
      <Card>
        <EmptyState icon={Stethoscope} title="Aucune rétrocession sur cette période">
          Aucun paiement encaissé sur une demande avec prescripteur, ni versement, ne correspond aux filtres.
        </EmptyState>
      </Card>
    );
  }
  return (
    <Card className={cn('overflow-x-auto transition-opacity', loading && 'opacity-60')}>
      <table className="min-w-full whitespace-nowrap text-sm">
        <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-2.5 py-2">Médecin</th>
            <th className="px-2.5 py-2 text-right">Examens</th>
            <th className="px-2.5 py-2 text-right">Encaissé · part</th>
            <th className="px-2.5 py-2 text-right">Rétrocession · taux</th>
            <th className="px-2.5 py-2 text-right">Déjà versé</th>
            <th className="px-2.5 py-2 text-right">Reste à payer</th>
            <th className="px-2.5 py-2 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {data.rows.map((r) => {
            const balance = toCents(r.balance);
            const payable = Math.min(balance, toCents(r.overallBalance));
            return (
              <tr key={r.prescriber.id} className="hover:bg-slate-50/60">
                <td className="px-2.5 py-2">
                  <p className="font-medium text-slate-900">{r.prescriber.fullName}</p>
                  <p className="text-xs text-slate-500">
                    {[r.prescriber.specialty, r.prescriber.facility].filter(Boolean).join(' · ') || '—'}
                    {!r.prescriber.isActive && ' · inactif'}
                  </p>
                </td>
                <td className="px-2.5 py-2 text-right tabular-nums" title={`${r.invoiceCount} facture(s)`}>
                  {r.examCount}
                </td>
                <td className="px-2.5 py-2 text-right tabular-nums">
                  <p>{formatMoney(r.collected, cur)}</p>
                  <p className="text-xs text-slate-500">{formatPercent(r.sharePercent)} des recettes</p>
                </td>
                <td className="px-2.5 py-2 text-right tabular-nums">
                  <p className="font-medium">{formatMoney(r.commissionDue, cur)}</p>
                  <p className="text-xs text-slate-500" title="Taux appliqué aux prochains paiements">
                    {r.hasCustomPercent ? 'taux propre ' : 'taux '}
                    {formatPercent(r.currentPercent)}
                  </p>
                </td>
                <td className="px-2.5 py-2 text-right tabular-nums">{formatMoney(r.paid, cur)}</td>
                <td className="px-2.5 py-2 text-right tabular-nums">
                  {balance > 0 ? (
                    <span className="font-semibold text-amber-700">{formatMoney(r.balance, cur)}</span>
                  ) : balance < 0 ? (
                    <span title="Versé au-delà du dû de la période (versement couvrant une autre période)">
                      <Badge tone="warning">Trop versé {formatMoney(-balance / 100, cur)}</Badge>
                    </span>
                  ) : (
                    <Badge tone="success">Soldé</Badge>
                  )}
                </td>
                <td className="px-2.5 py-2">
                  <div className="flex items-center justify-end gap-1">
                    {canPay && (
                      <Button size="sm" icon={Banknote} className="whitespace-nowrap" disabled={payable <= 0} onClick={() => onPay(r)} title={payable <= 0 ? 'Rien à verser sur cette période' : undefined}>
                        Enregistrer un versement
                      </Button>
                    )}
                    <IconAction label="Imprimer le relevé de rétrocession" icon={Printer} onClick={() => onPrint(r)} />
                    <IconAction label="Historique des versements" icon={History} onClick={() => onHistory(r)} />
                    {canRate && <IconAction label="Taux propre à ce médecin" icon={Percent} onClick={() => onRate(r)} />}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
          <tr>
            <td className="px-2.5 py-2">Total ({data.rows.length} médecin·s)</td>
            <td className="px-2.5 py-2 text-right tabular-nums">{data.rows.reduce((n, r) => n + r.examCount, 0)}</td>
            <td className="px-2.5 py-2 text-right tabular-nums">{formatMoney(data.totals.collected, cur)}</td>
            <td className="px-2.5 py-2 text-right tabular-nums">{formatMoney(data.totals.commissionDue, cur)}</td>
            <td className="px-2.5 py-2 text-right tabular-nums">{formatMoney(data.totals.paid, cur)}</td>
            <td className="px-2.5 py-2 text-right tabular-nums">{formatMoney(data.totals.balance, cur)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Versement
// ---------------------------------------------------------------------------

function PayoutModal({
  row,
  filter,
  currency,
  secondary,
  onClose,
  onSaved,
}: {
  row: CommissionSummaryRowDto | null;
  filter: CommissionFilter;
  currency: string;
  secondary: string | null;
  onClose: () => void;
  onSaved: (text: string, payoutId: string) => void;
}) {
  const create = useCreatePayout();
  const { data: rate } = useQuery({ ...todayRateQuery, enabled: !!row && !!secondary });
  const { data: session } = useQuery({ ...currentSessionQuery, enabled: !!row, retry: false });
  const [requestKey, setRequestKey] = useState('');
  const [form, setForm] = useState({ periodStart: '', periodEnd: '', amount: '', currency, method: 'CASH' as PaymentMethod, reference: '', note: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  // Reste à verser en devise de base : plafonné par le solde global (versements de périodes qui se chevauchent).
  const maxCents = row ? Math.max(0, Math.min(toCents(row.balance), toCents(row.overallBalance))) : 0;

  /** Montant pré-rempli dans la devise choisie (arrondi par défaut pour ne jamais dépasser le dû). */
  const prefill = (cur: string) => {
    if (cur === currency || !rate) return fromCents(maxCents);
    const converted = convertCents(maxCents, currency, cur, rate.cdfPerUsd);
    const back = convertCents(converted, cur, currency, rate.cdfPerUsd);
    return fromCents(back > maxCents ? converted - 1 : converted);
  };

  useEffect(() => {
    if (row) {
      setRequestKey(newRequestKey());
      setForm({ periodStart: filter.from, periodEnd: filter.to, amount: fromCents(maxCents), currency, method: 'CASH', reference: '', note: '' });
      setErrors({});
      setFormError(null);
    }
  }, [row]);

  const appliedCents = useMemo(() => {
    try {
      const c = toCents(form.amount);
      if (form.currency === currency) return c;
      return rate ? convertCents(c, form.currency, currency, rate.cdfPerUsd) : null;
    } catch {
      return null;
    }
  }, [form.amount, form.currency, currency, rate]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!row) return;
    setFormError(null);
    const parsed = createPayoutSchema.safeParse({ requestKey, prescriberId: row.prescriber.id, ...form, reference: form.reference || null, note: form.note || null });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error.issues));
      return;
    }
    if (appliedCents !== null && appliedCents > maxCents && form.periodStart === filter.from && form.periodEnd === filter.to) {
      setErrors({ amount: `Le montant dépasse le reste à payer (${formatMoney(fromCents(maxCents), currency)}).` });
      return;
    }
    setErrors({});
    try {
      const saved = await create.mutateAsync(parsed.data);
      onSaved(`Versement ${saved.number} enregistré : ${formatMoney(saved.tenderedAmount, saved.currency)} à ${saved.prescriber.fullName}.`, saved.id);
      onClose();
    } catch (err) {
      setFormError(errorMessage(err));
    }
  };

  const needsRef = PAYMENT_METHODS_WITH_REFERENCE.includes(form.method);
  return (
    <Modal
      open={!!row}
      onClose={onClose}
      size="lg"
      title="Enregistrer un versement de rétrocession"
      description={row ? `${row.prescriber.fullName} · taux ${formatPercent(row.currentPercent)}` : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="payout-form" icon={HandCoins} loading={create.isPending}>
            Enregistrer le versement
          </Button>
        </>
      }
    >
      {row && (
        <form id="payout-form" onSubmit={submit} noValidate className="space-y-4">
          {formError && <Alert tone="error">{formError}</Alert>}
          <div className="grid gap-3 rounded-md bg-slate-50 p-3 text-sm sm:grid-cols-3">
            <div>
              <p className="text-xs uppercase text-slate-500">Rétrocession de la période</p>
              <p className="font-semibold tabular-nums">{formatMoney(row.commissionDue, currency)}</p>
            </div>
            <div>
              <p className="text-xs uppercase text-slate-500">Déjà versé</p>
              <p className="font-semibold tabular-nums">{formatMoney(row.paid, currency)}</p>
            </div>
            <div>
              <p className="text-xs uppercase text-slate-500">Reste à payer</p>
              <p className="font-semibold tabular-nums text-amber-700">{formatMoney(fromCents(maxCents), currency)}</p>
            </div>
            {toCents(row.overallBalance) < toCents(row.balance) && (
              <p className="text-xs text-slate-600 sm:col-span-3">
                Plafonné par le solde global ({formatMoney(row.overallBalance, currency)}) : des versements couvrent déjà une période qui chevauche celle-ci.
              </p>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label="Période couverte : du" type="date" required value={form.periodStart} onChange={(e) => setForm({ ...form, periodStart: e.target.value })} error={errors.periodStart} />
            <TextField label="au" type="date" required value={form.periodEnd} onChange={(e) => setForm({ ...form, periodEnd: e.target.value })} error={errors.periodEnd} />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <TextField
              label="Montant remis"
              required
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              error={errors.amount}
              containerClassName="sm:col-span-2"
              hint={
                form.currency !== currency
                  ? rate
                    ? `≈ ${appliedCents !== null ? formatMoney(fromCents(appliedCents), currency) : '—'} imputés (1 USD = ${Number(rate.cdfPerUsd).toLocaleString('fr-FR')} CDF)`
                    : 'Taux du jour non saisi : versement en devise impossible.'
                  : undefined
              }
            />
            <SelectField
              label="Devise"
              value={form.currency}
              onChange={(e) => setForm({ ...form, currency: e.target.value, amount: prefill(e.target.value) })}
              error={errors.currency}
            >
              <option value={currency}>{currency}</option>
              {secondary && <option value={secondary}>{secondary}</option>}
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
              label="Référence"
              required={needsRef}
              value={form.reference}
              onChange={(e) => setForm({ ...form, reference: e.target.value })}
              error={errors.reference}
              hint={needsRef ? 'N° de transaction, de virement ou ticket TPE.' : 'Facultatif (n° de bon, de chèque…).'}
            />
          </div>
          {form.method === 'CASH' &&
            (session ? (
              <Alert tone="info">
                Les espèces sortent de votre session de caisse {session.number} : elles seront déduites des espèces attendues à la clôture.
              </Alert>
            ) : (
              <Alert tone="warning">Un versement en espèces exige une session de caisse ouverte à votre nom.</Alert>
            ))}
          <TextAreaField label="Note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} error={errors.note} placeholder="Ex. acompte, solde du mois…" />
        </form>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Historique des versements
// ---------------------------------------------------------------------------

function HistoryModal({ row, currency, onClose, onNotice }: { row: CommissionSummaryRowDto | null; currency: string; onClose: () => void; onNotice: (m: string) => void }) {
  const { hasRole } = useAuth();
  const canCancel = hasRole(...COMMISSION_CANCEL_ROLES);
  const [page, setPage] = useState(1);
  const history = usePayoutHistory(row?.prescriber.id ?? null, page);
  const cancel = useCancelPayout();
  const [cancelId, setCancelId] = useState<string | null>(null);

  useEffect(() => setPage(1), [row]);

  return (
    <Modal open={!!row} onClose={onClose} size="lg" title="Historique des versements" description={row?.prescriber.fullName}>
      {history.isLoading ? (
        <LoadingBlock />
      ) : history.isError ? (
        <Alert tone="error">{errorMessage(history.error)}</Alert>
      ) : !history.data || history.data.items.length === 0 ? (
        <EmptyState icon={FileText} title="Aucun versement enregistré" />
      ) : (
        <>
          <ul className="divide-y divide-slate-100">
            {history.data.items.map((p) => (
              <li key={p.id} className={cn('flex flex-wrap items-start justify-between gap-2 py-2.5', p.status === 'CANCELLED' && 'opacity-60')}>
                <div className="min-w-0 text-sm">
                  <p className="font-medium text-slate-900">
                    <span className="font-mono">{p.number}</span> · {formatMoney(p.tenderedAmount, p.currency)}
                    {p.currency !== currency && <span className="text-slate-500"> (imputé {formatMoney(p.amount, currency)})</span>}{' '}
                    <Badge tone={p.status === 'CANCELLED' ? 'danger' : 'success'}>{PRESCRIBER_PAYOUT_STATUS_LABELS[p.status]}</Badge>
                  </p>
                  <p className="text-xs text-slate-500">
                    Période du {formatDate(p.periodStart)} au {formatDate(p.periodEnd)} · {PAYMENT_METHOD_LABELS[p.method]}
                    {p.reference && ` · réf. ${p.reference}`} · {formatDateTime(p.paidAt)} par {p.paidBy ?? '—'}
                    {p.cashSessionNumber && ` · session ${p.cashSessionNumber}`}
                  </p>
                  {p.note && <p className="text-xs text-slate-600">{p.note}</p>}
                  {p.status === 'CANCELLED' && (
                    <p className="text-xs text-red-700">
                      Annulé le {formatDateTime(p.cancelledAt)} par {p.cancelledBy ?? '—'} : {p.cancellationReason}
                    </p>
                  )}
                </div>
                <div className="flex gap-1">
                  <IconAction label="Imprimer le reçu" icon={Printer} onClick={() => openPrint(`/impression/retrocessions/versement/${p.id}`)} />
                  {canCancel && p.status === 'RECORDED' && <IconAction label="Annuler ce versement" icon={Ban} danger onClick={() => setCancelId(p.id)} />}
                </div>
              </li>
            ))}
          </ul>
          {history.data.totalPages > 1 && <Pagination page={page} totalPages={history.data.totalPages} total={history.data.total} onChange={setPage} />}
        </>
      )}
      <ReasonModal
        open={!!cancelId}
        title="Annuler le versement"
        description="Le versement reste visible (annulé) dans l’historique et la piste d’audit ; le montant redevient dû au médecin. Un versement en espèces ne peut plus être annulé après la clôture de sa session."
        confirmLabel="Annuler le versement"
        danger
        onClose={() => setCancelId(null)}
        onConfirm={async (reason) => {
          const p = await cancel.mutateAsync({ id: cancelId!, reason });
          onNotice(`Versement ${p.number} annulé.`);
        }}
      />
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Taux
// ---------------------------------------------------------------------------

function RateModal({
  target,
  defaultPercent,
  onClose,
  onSaved,
}: {
  target: CommissionSummaryRowDto | 'default' | null;
  defaultPercent: string;
  onClose: () => void;
  onSaved: (m: string) => void;
}) {
  const setDefault = useSetDefaultCommissionRate();
  const setOwn = useSetPrescriberCommissionRate();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const isDefault = target === 'default';
  const row = target && target !== 'default' ? target : null;

  useEffect(() => {
    if (target) {
      setValue(String(Number(isDefault ? defaultPercent : row?.hasCustomPercent ? row.currentPercent : defaultPercent)));
      setError(undefined);
      setFormError(null);
    }
  }, [target]);

  const save = async (percent: string | null) => {
    setFormError(null);
    try {
      if (isDefault) {
        const r = await setDefault.mutateAsync(percent!);
        onSaved(`Taux par défaut : ${formatPercent(r.percent)} (paiements futurs).`);
      } else if (row) {
        const r = await setOwn.mutateAsync({ id: row.prescriber.id, percent });
        onSaved(r.percent ? `Taux propre de ${row.prescriber.fullName} : ${formatPercent(r.percent)} (paiements futurs).` : `${row.prescriber.fullName} revient au taux par défaut.`);
      }
      onClose();
    } catch (err) {
      setFormError(errorMessage(err));
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = commissionPercentSchema.safeParse(value);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message);
      return;
    }
    void save(parsed.data);
  };

  return (
    <Modal
      open={!!target}
      onClose={onClose}
      title={isDefault ? 'Taux de rétrocession par défaut' : 'Taux propre au médecin'}
      description={
        isDefault
          ? 'S’applique à tous les médecins sans taux propre, pour les paiements encaissés à partir de maintenant.'
          : `${row?.prescriber.fullName ?? ''} — s’applique aux paiements encaissés à partir de maintenant.`
      }
      footer={
        <>
          {row?.hasCustomPercent && (
            <Button variant="ghost" className="mr-auto" onClick={() => void save(null)} loading={setOwn.isPending}>
              Revenir au taux par défaut ({formatPercent(defaultPercent)})
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="commission-rate-form" loading={setDefault.isPending || setOwn.isPending}>
            Enregistrer
          </Button>
        </>
      }
    >
      <form id="commission-rate-form" onSubmit={submit} noValidate className="space-y-3">
        {formError && <Alert tone="error">{formError}</Alert>}
        <TextField label="Taux (%)" required inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} error={error} autoFocus hint="Entre 0 et 100, deux décimales au plus." />
      </form>
    </Modal>
  );
}
