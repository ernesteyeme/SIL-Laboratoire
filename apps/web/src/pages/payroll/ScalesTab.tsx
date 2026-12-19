import { useQuery } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatPayrollMonth, payrollGradeSchema, payrollPointValueSchema, type PayrollGradeDto } from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/Field';
import { Alert, LoadingBlock } from '@/components/ui/feedback';
import { IconAction } from '@/components/ui/IconAction';
import { Card } from '@/components/ui/PageHeader';
import { payrollGradesQuery, payrollOverviewQuery, payrollPointValuesQuery, useSavePayrollGrade, useSetPayrollPointValue } from '@/features/payroll';
import { errorMessage, formatDateTime, zodFieldErrors } from '@/lib/utils';
import { FormModal, formatNumber, Td, Th } from './common';

export function ScalesTab() {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <PointCard />
      <GradesCard />
    </div>
  );
}

function PointCard() {
  const points = useQuery(payrollPointValuesQuery);
  const overview = useQuery(payrollOverviewQuery);
  const save = useSetPayrollPointValue();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ value: '', effectiveFrom: '', reason: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const currency = overview.data?.currency ?? '';
  const start = () => {
    const o = overview.data;
    setForm({ value: '', effectiveFrom: o ? (o.firstOpenPeriod ?? o.currentPeriod) : '', reason: '' });
    setErrors({});
    setError(null);
    setOpen(true);
  };
  const submit = async () => {
    const parsed = payrollPointValueSchema.safeParse(form);
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error.issues));
    try {
      await save.mutateAsync(parsed.data);
      setOpen(false);
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <Card className="p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-slate-900">Valeur du point indiciaire</h3>
          <p className="text-sm text-slate-500">
            {overview.data?.pointValue ? `Ce mois-ci : ${formatNumber(overview.data.pointValue.value)} ${currency}` : 'À saisir avant la première paie.'}
          </p>
        </div>
        <Button size="sm" icon={Plus} className="shrink-0 whitespace-nowrap" onClick={start}>
          Nouvelle valeur
        </Button>
      </div>
      {points.isLoading && <LoadingBlock />}
      {points.isError && <Alert tone="error">{errorMessage(points.error)}</Alert>}
      <ul className="divide-y divide-slate-100 text-sm">
        {points.data?.map((p) => (
          <li key={p.id} className="py-2">
            <p className="font-medium text-slate-900">
              {formatNumber(p.value)} {currency} dès {formatPayrollMonth(p.effectiveFrom)}
            </p>
            <p className="text-xs text-slate-500">
              {p.reason} — {p.createdBy}, {formatDateTime(p.createdAt)}
            </p>
          </li>
        ))}
      </ul>
      <FormModal open={open} title="Nouvelle valeur du point" description="Les paies déjà clôturées ne changent pas." pending={save.isPending} error={error} onClose={() => setOpen(false)} onSubmit={submit}>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label={`Valeur (${currency})`} required inputMode="decimal" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} error={errors.value} />
          <TextField label="À partir du mois de" required type="month" min={overview.data?.firstOpenPeriod ?? undefined} value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} error={errors.effectiveFrom} />
        </div>
        <TextField label="Motif (consigné dans le journal)" required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} error={errors.reason} />
      </FormModal>
    </Card>
  );
}

function GradesCard() {
  const grades = useQuery(payrollGradesQuery);
  const save = useSavePayrollGrade();
  const [target, setTarget] = useState<PayrollGradeDto | 'new' | null>(null);
  const [form, setForm] = useState({ code: '', label: '', defaultIndex: '', defaultPercent: '', isActive: true });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!target) return;
    setErrors({});
    setError(null);
    setForm(
      target === 'new'
        ? { code: '', label: '', defaultIndex: '', defaultPercent: '', isActive: true }
        : { code: target.code, label: target.label, defaultIndex: String(Number(target.defaultIndex)), defaultPercent: String(Number(target.defaultPercent)), isActive: target.isActive },
    );
  }, [target]);
  const submit = async () => {
    const parsed = payrollGradeSchema.safeParse(form);
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error.issues));
    try {
      await save.mutateAsync({ id: target && target !== 'new' ? target.id : undefined, body: parsed.data });
      setTarget(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <Card className="p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-slate-900">Grades et catégories</h3>
          <p className="text-sm text-slate-500">Valeurs proposées à l’affectation d’un agent. Les modifier ne change pas les agents déjà affectés.</p>
        </div>
        <Button size="sm" icon={Plus} className="shrink-0 whitespace-nowrap" onClick={() => setTarget('new')}>
          Nouveau grade
        </Button>
      </div>
      {grades.isLoading && <LoadingBlock />}
      {grades.isError && <Alert tone="error">{errorMessage(grades.error)}</Alert>}
      {grades.data && grades.data.length > 0 && (
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50">
            <tr>
              <Th>Grade</Th>
              <Th right>Indice</Th>
              <Th right>Pourcentage</Th>
              <Th />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {grades.data.map((g) => (
              <tr key={g.id} className={g.isActive ? '' : 'text-slate-400 line-through'}>
                <Td>
                  {g.label} <span className="font-mono text-xs text-slate-500">{g.code}</span>
                </Td>
                <Td right>{formatNumber(g.defaultIndex)}</Td>
                <Td right>{formatNumber(g.defaultPercent)} %</Td>
                <Td right>
                  <IconAction icon={Pencil} label={`Modifier ${g.label}`} onClick={() => setTarget(g)} />
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <FormModal open={!!target} title={target === 'new' ? 'Nouveau grade' : 'Modifier le grade'} pending={save.isPending} error={error} onClose={() => setTarget(null)} onSubmit={submit}>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Code" required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} error={errors.code} />
          <TextField label="Libellé" required value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} error={errors.label} />
          <TextField label="Indice proposé" required inputMode="decimal" value={form.defaultIndex} onChange={(e) => setForm({ ...form, defaultIndex: e.target.value })} error={errors.defaultIndex} />
          <TextField label="Pourcentage proposé (%)" required inputMode="decimal" value={form.defaultPercent} onChange={(e) => setForm({ ...form, defaultPercent: e.target.value })} error={errors.defaultPercent} />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Proposé pour les nouvelles affectations
        </label>
      </FormModal>
    </Card>
  );
}
