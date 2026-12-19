import { useQuery } from '@tanstack/react-query';
import { History, Pencil, Plus, TrendingUp, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPayrollAgentSchema, formatPayrollMonth, payrollScaleSchema, updatePayrollAgentSchema, type PayrollAgentDto, type PayrollOverviewDto } from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field';
import { Alert, Badge, EmptyState, LoadingBlock } from '@/components/ui/feedback';
import { IconAction } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { Card } from '@/components/ui/PageHeader';
import {
  payrollAgentsQuery,
  payrollGradesQuery,
  payrollLinkableUsersQuery,
  payrollOverviewQuery,
  payrollScalesQuery,
  useAssignPayrollScale,
  useCreatePayrollAgent,
  useUpdatePayrollAgent,
} from '@/features/payroll';
import { errorMessage, formatDate, formatDateTime, zodFieldErrors } from '@/lib/utils';
import { FormModal, formatNumber, Td, Th } from './common';

/** Premier mois proposé pour un nouveau barème. */
const defaultEffective = (o?: PayrollOverviewDto) => (!o ? '' : o.firstOpenPeriod && o.firstOpenPeriod > o.currentPeriod ? o.firstOpenPeriod : o.currentPeriod);

export function AgentsTab() {
  const agents = useQuery(payrollAgentsQuery);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'active' | 'left' | 'all'>('active');
  const [editing, setEditing] = useState<PayrollAgentDto | 'new' | null>(null);
  const [scaling, setScaling] = useState<PayrollAgentDto | null>(null);
  const [history, setHistory] = useState<PayrollAgentDto | null>(null);
  if (agents.isLoading) return <LoadingBlock />;
  if (agents.isError) return <Alert tone="error">{errorMessage(agents.error)}</Alert>;
  const all = agents.data!;
  const search = q.trim().toLowerCase();
  const rows = all.filter((a) => (status === 'all' || a.isActive === (status === 'active')) && (!search || `${a.matricule} ${a.fullName} ${a.jobTitle ?? ''}`.toLowerCase().includes(search)));
  const percent = all.filter((a) => a.isActive).reduce((s, a) => s + Number(a.scale?.bonusPercent ?? 0), 0);

  return (
    <Card>
      <div className="flex flex-wrap items-end gap-3 border-b border-slate-200 p-4">
        <TextField label="Rechercher" placeholder="Nom, matricule, fonction" value={q} onChange={(e) => setQ(e.target.value)} containerClassName="w-64" />
        <SelectField label="Situation" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} containerClassName="w-40">
          <option value="active">En service</option>
          <option value="left">Partis</option>
          <option value="all">Tous</option>
        </SelectField>
        <p className={`pb-2 text-sm ${percent > 100.001 ? 'font-medium text-red-700' : 'text-slate-500'}`}>Total des pourcentages en service : {percent.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} %</p>
        <Button icon={Plus} className="ml-auto" onClick={() => setEditing('new')}>
          Nouvel agent
        </Button>
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={Users} title={all.length === 0 ? 'Aucun agent enregistré' : 'Aucun agent ne correspond'} />
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50">
              <tr>
                <Th>Matricule</Th>
                <Th>Agent</Th>
                <Th>Compte SmartLIS</Th>
                <Th>Grade</Th>
                <Th right>Indice</Th>
                <Th right>Pourcentage</Th>
                <Th>En vigueur depuis</Th>
                <Th />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((a) => (
                <tr key={a.id} className="hover:bg-slate-50">
                  <Td className="font-mono text-xs">{a.matricule}</Td>
                  <Td>
                    <p className="font-medium text-slate-900">
                      {a.fullName} {a.leftOn && <Badge tone={a.isActive ? 'warning' : 'neutral'}>{a.isActive ? 'départ' : 'parti'} le {formatDate(a.leftOn)}</Badge>}
                    </p>
                    <p className="text-xs text-slate-500">{a.jobTitle ?? '—'}</p>
                  </Td>
                  <Td className="text-slate-600">{a.user?.username ?? '—'}</Td>
                  <Td>{a.scale?.grade?.label ?? '—'}</Td>
                  <Td right>{a.scale ? formatNumber(a.scale.payIndex) : '—'}</Td>
                  <Td right>{a.scale ? `${formatNumber(a.scale.bonusPercent)} %` : '—'}</Td>
                  <Td>
                    {a.scale && formatPayrollMonth(a.scale.effectiveFrom)}
                    {a.nextScale && (
                      <p className="text-xs text-amber-700">
                        {formatNumber(a.nextScale.payIndex)} et {formatNumber(a.nextScale.bonusPercent)} % dès {formatPayrollMonth(a.nextScale.effectiveFrom)}
                      </p>
                    )}
                  </Td>
                  <Td right>
                    <IconAction icon={TrendingUp} label={`Changer l’indice ou le pourcentage : ${a.fullName}`} onClick={() => setScaling(a)} />
                    <IconAction icon={History} label={`Historique : ${a.fullName}`} onClick={() => setHistory(a)} />
                    <IconAction icon={Pencil} label={`Modifier la fiche : ${a.fullName}`} onClick={() => setEditing(a)} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <AgentModal target={editing} onClose={() => setEditing(null)} />
      <ScaleModal agent={scaling} onClose={() => setScaling(null)} />
      <HistoryModal agent={history} onClose={() => setHistory(null)} />
    </Card>
  );
}

interface ScaleForm {
  gradeId: string;
  payIndex: string;
  bonusPercent: string;
  effectiveFrom: string;
}

function ScaleFields({ form, errors, onChange }: { form: ScaleForm; errors: Record<string, string>; onChange: (patch: Partial<ScaleForm>) => void }) {
  const grades = useQuery(payrollGradesQuery);
  const overview = useQuery(payrollOverviewQuery);
  return (
    <>
      <SelectField
        label="Grade ou catégorie"
        value={form.gradeId}
        onChange={(e) => {
          const g = grades.data?.find((x) => x.id === e.target.value);
          onChange({ gradeId: e.target.value, ...(g ? { payIndex: String(Number(g.defaultIndex)), bonusPercent: String(Number(g.defaultPercent)) } : {}) });
        }}
        hint="Choisir un grade propose son indice et son pourcentage ; vous pouvez les modifier."
      >
        <option value="">— Sans grade —</option>
        {(grades.data ?? [])
          .filter((g) => g.isActive || g.id === form.gradeId)
          .map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
      </SelectField>
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField label="Indice" required inputMode="decimal" value={form.payIndex} onChange={(e) => onChange({ payIndex: e.target.value })} error={errors.payIndex} />
        <TextField label="Pourcentage (%)" required inputMode="decimal" value={form.bonusPercent} onChange={(e) => onChange({ bonusPercent: e.target.value })} error={errors.bonusPercent} />
        <TextField label="À partir du mois de" required type="month" min={overview.data?.firstOpenPeriod ?? undefined} value={form.effectiveFrom} onChange={(e) => onChange({ effectiveFrom: e.target.value })} error={errors.effectiveFrom} />
      </div>
    </>
  );
}

const EMPTY = { fullName: '', jobTitle: '', userId: '', hiredOn: '', leftOn: '', gradeId: '', payIndex: '', bonusPercent: '', effectiveFrom: '' };

function AgentModal({ target, onClose }: { target: PayrollAgentDto | 'new' | null; onClose: () => void }) {
  const overview = useQuery(payrollOverviewQuery);
  const users = useQuery({ ...payrollLinkableUsersQuery, enabled: !!target });
  const create = useCreatePayrollAgent();
  const update = useUpdatePayrollAgent();
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const agent = target && target !== 'new' ? target : null;
  useEffect(() => {
    if (!target) return;
    setErrors({});
    setError(null);
    setForm(
      target === 'new'
        ? { ...EMPTY, effectiveFrom: defaultEffective(overview.data) }
        : { ...EMPTY, fullName: target.fullName, jobTitle: target.jobTitle ?? '', userId: target.user?.id ?? '', hiredOn: target.hiredOn, leftOn: target.leftOn ?? '' },
    );
    // Les valeurs sont reprises à l'ouverture seulement.
  }, [target]);
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });

  const submit = async () => {
    const identity = { fullName: form.fullName, jobTitle: form.jobTitle, userId: form.userId || null, hiredOn: form.hiredOn };
    try {
      if (agent) {
        const parsed = updatePayrollAgentSchema.safeParse({ ...identity, leftOn: form.leftOn || null });
        if (!parsed.success) return setErrors(zodFieldErrors(parsed.error.issues));
        await update.mutateAsync({ id: agent.id, body: parsed.data });
      } else {
        const parsed = createPayrollAgentSchema.safeParse({ ...identity, gradeId: form.gradeId || null, payIndex: form.payIndex, bonusPercent: form.bonusPercent, effectiveFrom: form.effectiveFrom });
        if (!parsed.success) return setErrors(zodFieldErrors(parsed.error.issues));
        await create.mutateAsync(parsed.data);
      }
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <FormModal open={!!target} size="lg" title={agent ? `Fiche de ${agent.fullName}` : 'Nouvel agent'} pending={create.isPending || update.isPending} error={error} onClose={onClose} onSubmit={submit}>
      <SelectField
        label="Compte SmartLIS"
        value={form.userId}
        onChange={(e) => {
          const u = users.data?.find((x) => x.id === e.target.value);
          set({ userId: e.target.value, ...(u && !form.fullName ? { fullName: u.fullName } : {}) });
        }}
        hint="Facultatif : un agent peut être payé sans avoir de compte."
      >
        <option value="">— Aucun compte —</option>
        {agent?.user && <option value={agent.user.id}>{agent.user.username}</option>}
        {(users.data ?? []).map((u) => (
          <option key={u.id} value={u.id}>
            {u.fullName} ({u.username})
          </option>
        ))}
      </SelectField>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Nom complet" required value={form.fullName} onChange={(e) => set({ fullName: e.target.value })} error={errors.fullName} />
        <TextField label="Fonction" value={form.jobTitle} onChange={(e) => set({ jobTitle: e.target.value })} error={errors.jobTitle} />
        <TextField label="Date d’engagement" required type="date" value={form.hiredOn} onChange={(e) => set({ hiredOn: e.target.value })} error={errors.hiredOn} />
        {agent && <TextField label="Date de départ" type="date" value={form.leftOn} onChange={(e) => set({ leftOn: e.target.value })} error={errors.leftOn} hint="L’agent est encore payé pour ce mois, puis retiré des paies suivantes." />}
      </div>
      {target === 'new' && <ScaleFields form={form} errors={errors} onChange={set} />}
    </FormModal>
  );
}

function ScaleModal({ agent, onClose }: { agent: PayrollAgentDto | null; onClose: () => void }) {
  const overview = useQuery(payrollOverviewQuery);
  const assign = useAssignPayrollScale();
  const [form, setForm] = useState({ gradeId: '', payIndex: '', bonusPercent: '', effectiveFrom: '', reason: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!agent) return;
    setErrors({});
    setError(null);
    setForm({
      gradeId: agent.scale?.grade?.id ?? '',
      payIndex: agent.scale ? String(Number(agent.scale.payIndex)) : '',
      bonusPercent: agent.scale ? String(Number(agent.scale.bonusPercent)) : '',
      effectiveFrom: defaultEffective(overview.data),
      reason: '',
    });
    // Les valeurs sont reprises à l'ouverture seulement.
  }, [agent]);
  const submit = async () => {
    const parsed = payrollScaleSchema.safeParse({ ...form, gradeId: form.gradeId || null });
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error.issues));
    try {
      await assign.mutateAsync({ id: agent!.id, body: parsed.data });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <FormModal open={!!agent} size="lg" title={`Indice et pourcentage de ${agent?.fullName ?? ''}`} description="Les paies déjà clôturées ne changent pas." pending={assign.isPending} error={error} onClose={onClose} onSubmit={submit}>
      <ScaleFields form={form} errors={errors} onChange={(patch) => setForm({ ...form, ...patch })} />
      <TextAreaField label="Motif (consigné dans le journal)" required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} error={errors.reason} />
    </FormModal>
  );
}

function HistoryModal({ agent, onClose }: { agent: PayrollAgentDto | null; onClose: () => void }) {
  const scales = useQuery({ ...payrollScalesQuery(agent?.id ?? ''), enabled: !!agent });
  return (
    <Modal open={!!agent} onClose={onClose} size="lg" title={`Historique de ${agent?.fullName ?? ''}`}>
      {scales.isLoading && <LoadingBlock />}
      {scales.isError && <Alert tone="error">{errorMessage(scales.error)}</Alert>}
      <ul className="divide-y divide-slate-100 text-sm">
        {scales.data?.map((s) => (
          <li key={s.id} className="py-2">
            <p className="font-medium text-slate-900">
              Dès {formatPayrollMonth(s.effectiveFrom)} : indice {formatNumber(s.payIndex)}, {formatNumber(s.bonusPercent)} %{s.grade && ` (${s.grade.label})`}
            </p>
            <p className="text-slate-600">{s.reason}</p>
            <p className="text-xs text-slate-500">
              {s.createdBy}, {formatDateTime(s.createdAt)}
            </p>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
