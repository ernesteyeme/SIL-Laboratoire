import { useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, FileText, Files, Lock, Pencil, Plus, Settings2, Trash2, Wallet } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  createPayrollPeriodSchema,
  formatPayrollMonth,
  PAYROLL_ADVANCE_KIND_LABELS,
  PAYROLL_PERIOD_STATUS_LABELS,
  updatePayrollPeriodSchema,
  updatePayrollSlipSchema,
  type PayrollAmountsDto,
  type PayrollOverviewDto,
  type PayrollPeriodDto,
  type PayrollSlipDto,
} from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { SelectField, TextField } from '@/components/ui/Field';
import { Alert, Badge, EmptyState, LoadingBlock } from '@/components/ui/feedback';
import { IconAction } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { Card } from '@/components/ui/PageHeader';
import { ReasonModal } from '@/components/ui/ReasonModal';
import {
  downloadPayrollXlsx,
  openPayrollPdf,
  payrollOverviewQuery,
  payrollPeriodQuery,
  useClosePayrollPeriod,
  useCreatePayrollPeriod,
  useDiscardPayrollPeriod,
  useUpdatePayrollPeriod,
  useUpdatePayrollSlip,
} from '@/features/payroll';
import { cn, errorMessage, formatDate, formatDateTime, formatMoney, zodFieldErrors } from '@/lib/utils';
import { formatAmount, FormModal, formatNumber, Td, Th } from './common';

export function MonthTab() {
  const overview = useQuery(payrollOverviewQuery);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  if (overview.isLoading) return <LoadingBlock />;
  if (overview.isError) return <Alert tone="error">{errorMessage(overview.error)}</Alert>;
  const o = overview.data!;
  const draft = o.periods.find((p) => p.status === 'DRAFT');
  const period = o.periods.find((p) => p.period === selected)?.period ?? draft?.period ?? o.periods[0]?.period ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        {period ? (
          <SelectField label="Mois" value={period} onChange={(e) => setSelected(e.target.value)} containerClassName="w-72">
            {o.periods.map((p) => (
              <option key={p.id} value={p.period}>
                {formatPayrollMonth(p.period)} — {PAYROLL_PERIOD_STATUS_LABELS[p.status]}
              </option>
            ))}
          </SelectField>
        ) : (
          <span />
        )}
        {!draft && (
          <Button icon={Plus} onClick={() => setCreating(true)}>
            Préparer une paie
          </Button>
        )}
      </div>
      {period ? (
        <PeriodView key={period} period={period} />
      ) : (
        <Card>
          <EmptyState icon={Wallet} title="Aucune paie pour le moment">
            Enregistrez les agents et leur pourcentage, puis préparez la première paie.
          </EmptyState>
        </Card>
      )}
      <PeriodModal
        open={creating}
        overview={o}
        onClose={() => setCreating(false)}
        onCreated={(p) => {
          setSelected(p);
          setCreating(false);
        }}
      />
    </div>
  );
}

function PeriodModal({ open, overview, onClose, onCreated }: { open: boolean; overview: PayrollOverviewDto; onClose: () => void; onCreated: (period: string) => void }) {
  const create = useCreatePayrollPeriod();
  const [form, setForm] = useState({ period: '', envelopeCdf: '', envelopeUsd: '', cdfPerUsd: '', workingDays: '26' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const first = overview.firstOpenPeriod;
    setForm({ period: first && first < overview.currentPeriod ? first : overview.currentPeriod, envelopeCdf: '', envelopeUsd: '', cdfPerUsd: plainRate(overview.lastRate?.cdfPerUsd), workingDays: '26' });
    setErrors({});
    setError(null);
    // Les valeurs sont reprises à l'ouverture seulement.
  }, [open]);

  const submit = async () => {
    const parsed = createPayrollPeriodSchema.safeParse(form);
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error.issues));
    setErrors({});
    try {
      onCreated((await create.mutateAsync(parsed.data)).period);
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <FormModal open={open} title="Préparer une paie" description="Un brouillon est calculé pour tous les agents en service ce mois-là." submitLabel="Générer le brouillon" pending={create.isPending} error={error} onClose={onClose} onSubmit={submit}>
      <TextField label="Mois" type="month" required min={overview.firstOpenPeriod ?? undefined} max={overview.currentPeriod} value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })} error={errors.period} />
      <EnvelopeFields form={form} errors={errors} rateDate={overview.lastRate?.date} onChange={(patch) => setForm({ ...form, ...patch })} />
    </FormModal>
  );
}

interface EnvelopeForm {
  envelopeCdf: string;
  envelopeUsd: string;
  cdfPerUsd: string;
  workingDays: string;
}

/** « 2800.0000 » → « 2800 » */
const plainRate = (v?: string | null) => (v ? String(Number(v)) : '');

function EnvelopeFields({ form, errors, rateDate, onChange }: { form: EnvelopeForm; errors: Record<string, string>; rateDate?: string; onChange: (patch: Partial<EnvelopeForm>) => void }) {
  return (
    <>
      <p className="text-sm text-slate-600">Remplissez une enveloppe ou les deux. Chacune est répartie selon le pourcentage de chaque agent.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Enveloppe en francs (CDF)" inputMode="decimal" placeholder="0" value={form.envelopeCdf} onChange={(e) => onChange({ envelopeCdf: e.target.value })} error={errors.envelopeCdf} />
        <TextField label="Enveloppe en dollars (USD)" inputMode="decimal" placeholder="0" value={form.envelopeUsd} onChange={(e) => onChange({ envelopeUsd: e.target.value })} error={errors.envelopeUsd} />
        <TextField label="Taux : CDF pour 1 USD" inputMode="decimal" value={form.cdfPerUsd} onChange={(e) => onChange({ cdfPerUsd: e.target.value })} error={errors.cdfPerUsd} hint={`${rateDate ? `Proposé : taux de la caisse du ${formatDate(rateDate)}. ` : ''}Sert à afficher le net converti et à retenir une avance dont la devise n’a pas d’enveloppe.`} />
        <TextField label="Jours ouvrés du mois" required inputMode="numeric" value={form.workingDays} onChange={(e) => onChange({ workingDays: e.target.value })} error={errors.workingDays} hint="Sert à calculer la retenue pour absence." />
      </div>
    </>
  );
}

function PeriodView({ period }: { period: string }) {
  const q = useQuery(payrollPeriodQuery(period));
  const close = useClosePayrollPeriod();
  const discard = useDiscardPayrollPeriod();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<PayrollSlipDto | null>(null);
  const [settings, setSettings] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  if (q.isLoading) return <LoadingBlock />;
  if (q.isError) return <Alert tone="error">{errorMessage(q.error)}</Alert>;
  const p = q.data!;
  const draft = p.status === 'DRAFT';
  // Salaire de base et autre gain : seulement dans les paies clôturées avec la version 1.37.0.
  const legacy = p.totals.some((t) => Number(t.base) > 0 || Number(t.otherGain) > 0);

  const file = async (key: string, action: () => Promise<void>) => {
    setError(null);
    setBusy(key);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}
      {p.blockers.map((b) => (
        <Alert key={b} tone="error">
          {b}
        </Alert>
      ))}
      {p.warnings.map((w) => (
        <Alert key={w} tone="warning">
          {w}
        </Alert>
      ))}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 p-4">
          <div>
            <h2 className="flex items-center gap-2 font-semibold text-slate-900">
              Paie de {formatPayrollMonth(p.period)} <Badge tone={draft ? 'warning' : 'success'}>{PAYROLL_PERIOD_STATUS_LABELS[p.status]}</Badge>
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Enveloppe de primes :{' '}
              {p.envelopes.map((e) => `${formatAmount(e.amount)} ${e.currency}${Number(e.undistributed) > 0 ? ` (non attribué : ${formatAmount(e.undistributed)})` : ''}`).join(' et ')}
              {p.cdfPerUsd && ` · 1 USD = ${formatNumber(p.cdfPerUsd)} CDF`}
              {p.pointValue && ` · point ${formatNumber(p.pointValue)}`} · {p.workingDays} jours ouvrés
              {p.closedAt && ` · clôturée le ${formatDateTime(p.closedAt)} par ${p.closedBy}`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" icon={FileText} loading={busy === 'pdf'} onClick={() => file('pdf', () => openPayrollPdf(`${period}/report.pdf`))}>
              État PDF
            </Button>
            <Button variant="secondary" size="sm" icon={FileSpreadsheet} loading={busy === 'xlsx'} onClick={() => file('xlsx', () => downloadPayrollXlsx(period))}>
              État Excel
            </Button>
            <Button variant="secondary" size="sm" icon={Files} disabled={p.slips.length === 0} loading={busy === 'slips'} onClick={() => file('slips', () => openPayrollPdf(`${period}/slips.pdf`))}>
              Tous les bulletins
            </Button>
            {draft && (
              <>
                <Button variant="secondary" size="sm" icon={Settings2} onClick={() => setSettings(true)}>
                  Enveloppes, taux, jours
                </Button>
                <Button variant="secondary" size="sm" icon={Trash2} onClick={() => setDiscarding(true)}>
                  Supprimer le brouillon
                </Button>
                <Button size="sm" icon={Lock} disabled={p.blockers.length > 0} onClick={() => setConfirming(true)}>
                  Clôturer
                </Button>
              </>
            )}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50">
              <tr>
                <Th>Agent</Th>
                <Th right>%</Th>
                <Th>Devise</Th>
                {legacy && <Th right>Base</Th>}
                <Th right>Prime</Th>
                {legacy && <Th right>Autre gain</Th>}
                <Th right>Absences</Th>
                <Th right>Sanctions</Th>
                <Th right>Avances, prêts</Th>
                <Th right>Net à payer</Th>
                {p.equivalentCurrency && <Th right>{p.currencies.length > 1 ? 'Total' : 'Net'} en {p.equivalentCurrency}</Th>}
                <Th />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {p.slips.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50">
                  <Td>
                    <p className="whitespace-nowrap font-medium text-slate-900">{s.fullName}</p>
                    <p className="whitespace-nowrap text-xs text-slate-500">
                      {s.matricule}
                      {(s.jobTitle ?? s.gradeLabel) && ` · ${s.jobTitle ?? s.gradeLabel}`}
                    </p>
                    {s.number && <p className="whitespace-nowrap font-mono text-xs text-slate-400">{s.number}</p>}
                  </Td>
                  <Td right>{formatNumber(s.bonusPercent)}</Td>
                  <AmountCells
                    amounts={s.amounts}
                    legacy={legacy}
                    titles={{
                      otherGain: s.otherGainLabel,
                      absence: `${formatNumber(s.absenceDays)} jour(s)`,
                      sanction: s.sanctionLabel,
                      advances: s.repayments.map((r) => `${r.advanceNumber} : solde ${formatAmount(r.balanceAfter)} ${r.advanceCurrency}`).join('\n'),
                    }}
                  />
                  {p.equivalentCurrency && (
                    <Td right className="text-slate-600">
                      {s.netEquivalent ? formatAmount(s.netEquivalent) : '—'}
                    </Td>
                  )}
                  <Td right>
                    {draft && <IconAction icon={Pencil} label={`Modifier : ${s.fullName}`} onClick={() => setEditing(s)} />}
                    <IconAction icon={FileText} label={`Bulletin PDF : ${s.fullName}`} disabled={busy === s.id} onClick={() => file(s.id, () => openPayrollPdf(`${period}/slips/${s.id}/pdf`))} />
                  </Td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
              <tr>
                <Td>Total ({p.agentCount})</Td>
                <Td right>{formatNumber(p.percent)}</Td>
                <AmountCells amounts={p.totals} legacy={legacy} />
                {p.equivalentCurrency && <Td right>{p.netEquivalent ? formatAmount(p.netEquivalent) : '—'}</Td>}
                <Td />
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      <SlipModal period={p} slip={editing} onClose={() => setEditing(null)} />
      <SettingsModal open={settings} period={p} onClose={() => setSettings(false)} />
      <ReasonModal
        open={discarding}
        title="Supprimer le brouillon"
        description="Les absences, sanctions et retenues saisies pour ce mois seront perdues."
        confirmLabel="Supprimer"
        danger
        onClose={() => setDiscarding(false)}
        onConfirm={(reason) => discard.mutateAsync({ period, reason })}
      />
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title={`Clôturer la paie de ${formatPayrollMonth(period)} ?`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Annuler
            </Button>
            <Button
              icon={Lock}
              loading={close.isPending}
              onClick={async () => {
                setError(null);
                try {
                  await close.mutateAsync({ period, fingerprint: p.fingerprint });
                } catch (err) {
                  setError(errorMessage(err));
                }
                setConfirming(false);
              }}
            >
              Clôturer définitivement
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-700">
          {p.agentCount} bulletin(s), net à payer : <strong>{p.totals.map((t) => formatMoney(t.net, t.currency)).join(' et ')}</strong>
          {p.netEquivalent && p.equivalentCurrency && ` (soit ${formatMoney(p.netEquivalent, p.equivalentCurrency)})`}.
        </p>
        <p className="mt-2 text-sm text-slate-700">
          Les bulletins seront numérotés et verrouillés. Une paie clôturée ne peut être ni modifiée ni rouverte, même par l’administrateur : une erreur se corrige sur la paie du mois suivant.
        </p>
      </Modal>
    </div>
  );
}

/** Cellules de montants : une ligne par devise dans chaque cellule, alignées avec la colonne « Devise ». */
function AmountCells({ amounts, legacy, titles = {} }: { amounts: PayrollAmountsDto[]; legacy: boolean; titles?: Partial<Record<keyof PayrollAmountsDto, string | null>> }) {
  const cell = (key: Exclude<keyof PayrollAmountsDto, 'currency'>, className?: string) => (
    <Td right className={className}>
      {amounts.map((a) => {
        const value = Number(a[key]);
        return (
          <p key={a.currency} title={value === 0 ? undefined : (titles[key] ?? undefined)} className={cn('leading-6', value === 0 && 'text-slate-300', value < 0 && 'text-red-700')}>
            {value === 0 ? '—' : formatAmount(a[key])}
          </p>
        );
      })}
    </Td>
  );
  return (
    <>
      <Td>
        {amounts.map((a) => (
          <p key={a.currency} className="text-xs font-medium leading-6 text-slate-500">
            {a.currency}
          </p>
        ))}
      </Td>
      {legacy && cell('base')}
      {cell('bonus')}
      {legacy && cell('otherGain')}
      {cell('absence')}
      {cell('sanction')}
      {cell('advances')}
      {cell('net', 'font-semibold text-slate-900')}
    </>
  );
}

function SettingsModal({ open, period, onClose }: { open: boolean; period: PayrollPeriodDto; onClose: () => void }) {
  const update = useUpdatePayrollPeriod();
  const [form, setForm] = useState({ envelopeCdf: '', envelopeUsd: '', cdfPerUsd: '', workingDays: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const envelope = (c: string) => plain(period.envelopes.find((e) => e.currency === c)?.amount ?? '0');
    setForm({ envelopeCdf: envelope('CDF'), envelopeUsd: envelope('USD'), cdfPerUsd: plainRate(period.cdfPerUsd), workingDays: String(period.workingDays) });
    setErrors({});
    setError(null);
    // Les valeurs sont reprises à l'ouverture seulement.
  }, [open]);
  const submit = async () => {
    const parsed = updatePayrollPeriodSchema.safeParse({ ...form, note: period.note });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error.issues));
    try {
      await update.mutateAsync({ period: period.period, body: parsed.data });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <FormModal open={open} title="Enveloppes, taux et jours ouvrés" pending={update.isPending} error={error} onClose={onClose} onSubmit={submit}>
      <EnvelopeFields form={form} errors={errors} onChange={(patch) => setForm({ ...form, ...patch })} />
    </FormModal>
  );
}

const plain = (v: string) => (Number(v) === 0 ? '0' : String(Number(v)));

function SlipModal({ period, slip, onClose }: { period: PayrollPeriodDto; slip: PayrollSlipDto | null; onClose: () => void }) {
  const update = useUpdatePayrollSlip();
  const [form, setForm] = useState({ absenceDays: '0', sanctionCdf: '0', sanctionUsd: '0', sanctionLabel: '' });
  const [repayments, setRepayments] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!slip) return;
    const sanction = (c: string) => plain(slip.amounts.find((a) => a.currency === c)?.sanction ?? '0');
    setForm({ absenceDays: plain(slip.absenceDays), sanctionCdf: sanction('CDF'), sanctionUsd: sanction('USD'), sanctionLabel: slip.sanctionLabel ?? '' });
    setRepayments(Object.fromEntries(slip.repayments.map((r) => [r.advanceId, r.isManual ? plain(r.amount) : ''])));
    setErrors({});
    setError(null);
  }, [slip]);
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });

  const submit = async () => {
    const parsed = updatePayrollSlipSchema.safeParse({
      ...form,
      absenceDays: form.absenceDays || '0',
      repayments: Object.entries(repayments).map(([advanceId, amount]) => ({ advanceId, amount: amount.trim() === '' ? null : amount })),
    });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error.issues));
    try {
      await update.mutateAsync({ period: period.period, slipId: slip!.id, body: parsed.data });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <FormModal open={!!slip} size="lg" title={slip ? `${slip.fullName} — ${formatPayrollMonth(period.period)}` : ''} description="Le net est recalculé à l’enregistrement." pending={update.isPending} error={error} onClose={onClose} onSubmit={submit}>
      <TextField label="Jours d’absence à retenir" inputMode="decimal" value={form.absenceDays} onChange={(e) => set({ absenceDays: e.target.value })} error={errors.absenceDays} hint={`Retenue : prime × jours / ${period.workingDays}. Demi-journées admises (0,5).${period.currencies.length > 1 ? ' Appliquée aux deux primes.' : ''}`} containerClassName="sm:w-1/2" />
      <div className="grid gap-3 sm:grid-cols-2">
        {period.currencies.map((c) => {
          const key = c === 'USD' ? 'sanctionUsd' : 'sanctionCdf';
          return <TextField key={c} label={`Sanction (retenue en ${c})`} inputMode="decimal" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} error={errors[key]} />;
        })}
        <TextField label="Motif de la sanction" value={form.sanctionLabel} onChange={(e) => set({ sanctionLabel: e.target.value })} error={errors.sanctionLabel} />
      </div>
      {slip && slip.repayments.length > 0 && (
        <fieldset className="space-y-3 border-t border-slate-200 pt-3">
          <legend className="sr-only">Avances et prêts</legend>
          {errors.repayments && <Alert tone="error">{errors.repayments}</Alert>}
          {slip.repayments.map((r) => (
            <TextField
              key={r.advanceId}
              label={`Retenue sur ${PAYROLL_ADVANCE_KIND_LABELS[r.kind].toLowerCase()} ${r.advanceNumber} (en ${r.currency})`}
              inputMode="decimal"
              placeholder={r.isManual ? undefined : `${formatAmount(r.amount)} (automatique)`}
              value={repayments[r.advanceId] ?? ''}
              onChange={(e) => setRepayments({ ...repayments, [r.advanceId]: e.target.value })}
              hint={`Solde avant cette paie : ${formatAmount(String(Number(r.advanceAmount) + Number(r.balanceAfter)))} ${r.advanceCurrency}. Laissez vide pour retenir la mensualité prévue, 0 pour suspendre.`}
            />
          ))}
        </fieldset>
      )}
    </FormModal>
  );
}
