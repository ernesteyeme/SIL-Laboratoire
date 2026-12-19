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
import { cn, errorMessage, formatDateTime, formatMoney, zodFieldErrors } from '@/lib/utils';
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
            Saisissez la valeur du point (Barèmes), puis les agents, avant de préparer la première paie.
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
  const [form, setForm] = useState({ period: '', bonusEnvelope: '', workingDays: '26' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const first = overview.firstOpenPeriod;
    setForm({ period: first && first < overview.currentPeriod ? first : overview.currentPeriod, bonusEnvelope: '', workingDays: '26' });
    setErrors({});
    setError(null);
  }, [open, overview.firstOpenPeriod, overview.currentPeriod]);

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
      <EnvelopeFields form={form} errors={errors} currency={overview.currency} onChange={(patch) => setForm({ ...form, ...patch })} />
    </FormModal>
  );
}

function EnvelopeFields({ form, errors, currency, onChange }: { form: { bonusEnvelope: string; workingDays: string }; errors: Record<string, string>; currency: string; onChange: (patch: Partial<{ bonusEnvelope: string; workingDays: string }>) => void }) {
  return (
    <>
      <TextField label={`Enveloppe de primes (${currency})`} required inputMode="decimal" value={form.bonusEnvelope} onChange={(e) => onChange({ bonusEnvelope: e.target.value })} error={errors.bonusEnvelope} hint="Répartie selon le pourcentage de chaque agent. Saisissez 0 s’il n’y a pas de prime ce mois-ci." />
      <TextField label="Jours ouvrés du mois" required inputMode="numeric" value={form.workingDays} onChange={(e) => onChange({ workingDays: e.target.value })} error={errors.workingDays} hint="Sert à calculer la retenue pour absence." />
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
              Montants en {p.currency} · point {formatNumber(p.pointValue)} · enveloppe de primes {formatAmount(p.bonusEnvelope)}
              {Number(p.undistributedBonus) > 0 && ` (non attribué : ${formatAmount(p.undistributedBonus)})`} · {p.workingDays} jours ouvrés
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
                  Enveloppe et jours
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
                <Th right>Indice</Th>
                <Th right>%</Th>
                <Th right>Base</Th>
                <Th right>Prime</Th>
                <Th right>Autre gain</Th>
                <Th right>Absences</Th>
                <Th right>Sanctions</Th>
                <Th right>Avances, prêts</Th>
                <Th right>Net à payer</Th>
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
                      {s.gradeLabel && ` · ${s.gradeLabel}`}
                    </p>
                    {s.number && <p className="whitespace-nowrap font-mono text-xs text-slate-400">{s.number}</p>}
                  </Td>
                  <Td right>{formatNumber(s.payIndex)}</Td>
                  <Td right>{formatNumber(s.bonusPercent)}</Td>
                  <Td right>{formatAmount(s.baseSalary)}</Td>
                  <Td right>{formatAmount(s.bonus)}</Td>
                  <Amount value={s.otherGain} title={s.otherGainLabel} />
                  <Amount value={s.absenceDeduction} title={`${formatNumber(s.absenceDays)} jour(s)`} />
                  <Amount value={s.sanction} title={s.sanctionLabel} />
                  <Amount value={s.advanceRepayment} title={s.repayments.map((r) => `${r.advanceNumber} : solde ${formatAmount(r.balanceAfter)}`).join('\n')} />
                  <Td right className={cn('font-semibold', Number(s.net) < 0 ? 'text-red-700' : 'text-slate-900')}>
                    {formatAmount(s.net)}
                  </Td>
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
                <Td />
                <Td right>{formatNumber(p.totals.percent)}</Td>
                {[p.totals.base, p.totals.bonus, p.totals.otherGain, p.totals.absence, p.totals.sanction, p.totals.advances, p.totals.net].map((v, i) => (
                  <Td key={i} right>
                    {formatAmount(v)}
                  </Td>
                ))}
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
        description="Les absences, sanctions et autres saisies de ce mois seront perdues."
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
          {p.agentCount} bulletin(s), net à payer : <strong>{formatMoney(p.net, p.currency)}</strong>.
        </p>
        <p className="mt-2 text-sm text-slate-700">
          Les bulletins seront numérotés et verrouillés. Une paie clôturée ne peut être ni modifiée ni rouverte, même par l’administrateur : une erreur se corrige le mois suivant, par un autre gain ou une retenue.
        </p>
      </Modal>
    </div>
  );
}

const Amount = ({ value, title }: { value: string; title?: string | null }) => (
  <Td right className={Number(value) === 0 ? 'text-slate-300' : ''}>
    <span title={Number(value) === 0 ? undefined : (title ?? undefined)}>{Number(value) === 0 ? '—' : formatAmount(value)}</span>
  </Td>
);

function SettingsModal({ open, period, onClose }: { open: boolean; period: PayrollPeriodDto; onClose: () => void }) {
  const update = useUpdatePayrollPeriod();
  const [form, setForm] = useState({ bonusEnvelope: '', workingDays: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setForm({ bonusEnvelope: period.bonusEnvelope, workingDays: String(period.workingDays) });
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
    <FormModal open={open} title="Enveloppe de primes et jours ouvrés" pending={update.isPending} error={error} onClose={onClose} onSubmit={submit}>
      <EnvelopeFields form={form} errors={errors} currency={period.currency} onChange={(patch) => setForm({ ...form, ...patch })} />
    </FormModal>
  );
}

const plain = (v: string) => (Number(v) === 0 ? '0' : String(Number(v)));

function SlipModal({ period, slip, onClose }: { period: PayrollPeriodDto; slip: PayrollSlipDto | null; onClose: () => void }) {
  const update = useUpdatePayrollSlip();
  const [form, setForm] = useState({ absenceDays: '0', sanction: '0', sanctionLabel: '', otherGain: '0', otherGainLabel: '' });
  const [repayments, setRepayments] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!slip) return;
    setForm({ absenceDays: plain(slip.absenceDays), sanction: plain(slip.sanction), sanctionLabel: slip.sanctionLabel ?? '', otherGain: plain(slip.otherGain), otherGainLabel: slip.otherGainLabel ?? '' });
    setRepayments(Object.fromEntries(slip.repayments.map((r) => [r.advanceId, r.isManual ? plain(r.amount) : ''])));
    setErrors({});
    setError(null);
  }, [slip]);
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });

  const submit = async () => {
    const parsed = updatePayrollSlipSchema.safeParse({
      ...form,
      absenceDays: form.absenceDays || '0',
      sanction: form.sanction || '0',
      otherGain: form.otherGain || '0',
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
    <FormModal open={!!slip} size="lg" title={slip ? `${slip.fullName} — ${formatPayrollMonth(period.period)}` : ''} description={`Montants en ${period.currency}. Le net est recalculé à l’enregistrement.`} pending={update.isPending} error={error} onClose={onClose} onSubmit={submit}>
      <TextField label="Jours d’absence à retenir" inputMode="decimal" value={form.absenceDays} onChange={(e) => set({ absenceDays: e.target.value })} error={errors.absenceDays} hint={`Retenue : salaire de base × jours / ${period.workingDays}. Demi-journées admises (0,5).`} containerClassName="sm:w-1/2" />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Sanction (montant retenu)" inputMode="decimal" value={form.sanction} onChange={(e) => set({ sanction: e.target.value })} error={errors.sanction} />
        <TextField label="Motif de la sanction" value={form.sanctionLabel} onChange={(e) => set({ sanctionLabel: e.target.value })} error={errors.sanctionLabel} />
        <TextField label="Autre gain" inputMode="decimal" value={form.otherGain} onChange={(e) => set({ otherGain: e.target.value })} error={errors.otherGain} />
        <TextField label="Libellé du gain" placeholder="Ex. rappel de novembre" value={form.otherGainLabel} onChange={(e) => set({ otherGainLabel: e.target.value })} error={errors.otherGainLabel} />
      </div>
      {slip && slip.repayments.length > 0 && (
        <fieldset className="space-y-3 border-t border-slate-200 pt-3">
          <legend className="sr-only">Avances et prêts</legend>
          {errors.repayments && <Alert tone="error">{errors.repayments}</Alert>}
          {slip.repayments.map((r) => (
            <TextField
              key={r.advanceId}
              label={`Retenue sur ${PAYROLL_ADVANCE_KIND_LABELS[r.kind].toLowerCase()} ${r.advanceNumber}`}
              inputMode="decimal"
              placeholder={r.isManual ? undefined : `${formatAmount(r.amount)} (automatique)`}
              value={repayments[r.advanceId] ?? ''}
              onChange={(e) => setRepayments({ ...repayments, [r.advanceId]: e.target.value })}
              hint={`Solde avant cette paie : ${formatAmount(String(Number(r.amount) + Number(r.balanceAfter)))}. Laissez vide pour retenir la mensualité prévue, 0 pour suspendre.`}
            />
          ))}
        </fieldset>
      )}
    </FormModal>
  );
}
