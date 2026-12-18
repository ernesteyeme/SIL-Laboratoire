import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, BarChart3, Clock, FileSpreadsheet, Printer, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { NON_CONFORMITY_TYPE_LABELS, RESULT_FLAG_LABELS, SEX_LABELS, type NonConformityType, type SectionStatsDto } from '@lims/shared';
import { ResultFlagMark } from '@/components/labels';
import { Button } from '@/components/ui/Button';
import { SelectField, TextField } from '@/components/ui/Field';
import { Alert, EmptyState, LoadingBlock } from '@/components/ui/feedback';
import { Card, PageHeader } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { downloadSectionXlsx, openSectionPdf, sectionStatsQuery, statsSectionsQuery, useSectionRegister, type RegisterFilter } from '@/features/statistics';
import { cn, errorMessage, formatDateTime } from '@/lib/utils';

export const BAR = '#0f766e';
export const BAR_LIGHT = '#94a3b8';

export const isoLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const daysAgo = (n: number) => isoLocal(new Date(Date.now() - n * 86_400_000));
export const nf = (v: number | null, dp = 1) => (v === null ? '—' : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: dp }).format(v));
export const hours = (v: number | null) => (v === null ? '—' : v < 1 ? `${nf(v * 60, 0)} min` : `${nf(v)} h`);
export const frDate = (iso: string) => iso.split('-').reverse().join('/');

export type Preset = '7' | '30' | 'month' | 'lastMonth' | 'year' | 'custom';
type Tab = 'activity' | 'results' | 'delays' | 'register';

export function periodOf(preset: Preset, custom: { from: string; to: string }) {
  const today = isoLocal(new Date());
  switch (preset) {
    case 'custom':
      return custom;
    case 'month':
      return { from: `${today.slice(0, 8)}01`, to: today };
    case 'lastMonth': {
      const d = new Date();
      const first = new Date(d.getFullYear(), d.getMonth() - 1, 1);
      const last = new Date(d.getFullYear(), d.getMonth(), 0);
      return { from: isoLocal(first), to: isoLocal(last) };
    }
    case 'year':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    default:
      return { from: daysAgo(Number(preset) - 1), to: today };
  }
}

/** Rapports et statistiques par service : activité, résultats, délais, registre ; export Excel et PDF. */
export function SectionStatisticsPage({ embedded = false }: { embedded?: boolean }) {
  const [params, setParams] = useSearchParams();
  const sections = useQuery(statsSectionsQuery);
  const [preset, setPreset] = useState<Preset>('month');
  const [custom, setCustom] = useState({ from: daysAgo(30), to: isoLocal(new Date()) });
  const [tab, setTab] = useState<Tab>('activity');
  const [busy, setBusy] = useState<'xlsx' | 'pdf' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const sectionId = params.get('service') ?? sections.data?.[0]?.id ?? '';
  const section = sections.data?.find((s) => s.id === sectionId);
  const period = useMemo(() => periodOf(preset, custom), [preset, custom]);
  const valid = period.from <= period.to;
  const stats = useQuery(sectionStatsQuery(sectionId, period.from, period.to));

  const exportAs = async (kind: 'xlsx' | 'pdf') => {
    setBusy(kind);
    setActionError(null);
    try {
      if (kind === 'xlsx') await downloadSectionXlsx(sectionId, period.from, period.to, section?.name ?? 'service');
      else await openSectionPdf(sectionId, period.from, period.to);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  if (sections.isLoading) return <LoadingBlock />;
  if (sections.isError) return <Alert tone="error">{errorMessage(sections.error)}</Alert>;
  if (!sections.data || sections.data.length === 0) {
    return (
      <div className="mx-auto max-w-7xl">
        <PageHeader title="Rapports et statistiques" />
        <EmptyState icon={BarChart3} title="Aucun service">
            Aucun service ne vous est attribué. L’administrateur attribue les services dans la fiche utilisateur.
          </EmptyState>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl">
      {!embedded && (
        <PageHeader
          title="Rapports et statistiques"
          description="Activité, répartition des résultats, délais et registre de chaque service, pour la gestion et la remontée des données."
        />
      )}

      <div className="mb-4 flex gap-1 overflow-x-auto border-b border-slate-200" role="tablist" aria-label="Services">
        {sections.data.map((s) => (
          <button
            key={s.id}
            role="tab"
            aria-selected={s.id === sectionId}
            onClick={() =>
              setParams(
                (prev) => {
                  prev.set('service', s.id);
                  return prev;
                },
                { replace: true },
              )
            }
            className={cn(
              '-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium',
              s.id === sectionId ? 'border-brand-700 text-brand-800' : 'border-transparent text-slate-500 hover:text-slate-700',
            )}
          >
            {s.name}
          </button>
        ))}
      </div>

      <div className="mb-5 flex flex-wrap items-end gap-3">
        <PeriodPicker preset={preset} onPreset={setPreset} custom={custom} onCustom={setCustom} />
        <div className="ml-auto flex gap-2">
          <Button variant="secondary" icon={FileSpreadsheet} loading={busy === 'xlsx'} disabled={!valid || !sectionId} onClick={() => void exportAs('xlsx')}>
            Export Excel
          </Button>
          <Button icon={Printer} loading={busy === 'pdf'} disabled={!valid || !sectionId} onClick={() => void exportAs('pdf')}>
            Imprimer le rapport (PDF)
          </Button>
        </div>
      </div>

      {!valid && <Alert tone="error" className="mb-4">La date de début doit précéder la date de fin.</Alert>}
      {actionError && <Alert tone="error" className="mb-4">{actionError}</Alert>}
      {stats.isError && <Alert tone="error" className="mb-4">{errorMessage(stats.error)}</Alert>}

      {stats.isLoading || !stats.data ? (
        !stats.isError && <LoadingBlock />
      ) : (
        <div className={cn(stats.isFetching && 'opacity-60 transition-opacity')}>
          <p className="mb-3 text-sm text-slate-500">
            {stats.data.section.name} · du {frDate(stats.data.period.from)} au {frDate(stats.data.period.to)} · demandes annulées exclues
          </p>
          <Kpis s={stats.data} />

          <div className="mb-4 mt-6 flex gap-1 border-b border-slate-200" role="tablist">
            {(
              [
                ['activity', 'Activité'],
                ['results', 'Résultats'],
                ['delays', 'Délais et rejets'],
                ['register', 'Registre détaillé'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === id ? 'border-brand-700 text-brand-800' : 'border-transparent text-slate-500 hover:text-slate-700')}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === 'activity' && <ActivityTab s={stats.data} />}
          {tab === 'results' && <ResultsTab s={stats.data} />}
          {tab === 'delays' && <DelaysTab s={stats.data} />}
          {tab === 'register' && <RegisterTab sectionId={sectionId} from={period.from} to={period.to} />}
        </div>
      )}
    </div>
  );
}

function Kpis({ s }: { s: SectionStatsDto }) {
  const items: { label: string; value: string; tone?: 'alert' }[] = [
    { label: 'Demandes', value: nf(s.activity.orders, 0) },
    { label: 'Patients', value: nf(s.activity.patients, 0) },
    { label: 'Examens demandés', value: nf(s.activity.examsRequested, 0) },
    { label: 'Examens validés', value: nf(s.activity.examsValidated, 0) },
    { label: 'En cours (maintenant)', value: nf(s.activity.examsPendingNow, 0) },
    { label: 'Échantillons reçus', value: nf(s.activity.samplesReceived, 0) },
    { label: 'Échantillons refusés', value: nf(s.activity.samplesRejected, 0), tone: s.activity.samplesRejected > 0 ? 'alert' : undefined },
    { label: 'Valeurs critiques', value: nf(s.results.criticalAlerts, 0), tone: s.results.criticalAlerts > 0 ? 'alert' : undefined },
    { label: 'Délai médian', value: hours(s.delays.overall.medianHours) },
    { label: 'Dans le délai cible', value: s.delays.overall.withinTargetPercent === null ? '—' : `${nf(s.delays.overall.withinTargetPercent)} %` },
    { label: 'En retard (maintenant)', value: nf(s.delays.overdueNow, 0), tone: s.delays.overdueNow > 0 ? 'alert' : undefined },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {items.map((k) => (
        <Card key={k.label} className="px-4 py-3">
          <p className="text-xs text-slate-500">{k.label}</p>
          <p className={cn('mt-1 text-xl font-semibold tabular-nums', k.tone === 'alert' ? 'text-red-700' : 'text-slate-900')}>{k.value}</p>
        </Card>
      ))}
    </div>
  );
}

function ActivityTab({ s }: { s: SectionStatsDto }) {
  const max = Math.max(1, ...s.activity.byPeriod.map((r) => Math.max(r.requested, r.validated)));
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <h2 className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900">Activité par examen</h2>
        {s.activity.byExam.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Aucune activité sur la période.</p>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2">Examen</th>
                <th className="px-4 py-2 text-right">Demandés</th>
                <th className="px-4 py-2 text-right">Validés</th>
                <th className="px-4 py-2 text-right">En cours</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {s.activity.byExam.map((r) => (
                <tr key={r.examCode}>
                  <td className="px-4 py-2">
                    <span className="font-mono text-xs font-semibold">{r.examCode}</span> {r.examName}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{nf(r.requested, 0)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{nf(r.validated, 0)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{nf(r.pendingNow, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Card className="p-4">
        <h2 className="mb-1 text-sm font-semibold text-slate-900">Activité par {s.activity.granularity === 'day' ? 'jour' : 'mois'}</h2>
        <p className="mb-3 flex gap-4 text-xs text-slate-500">
          <span className="flex items-center gap-1">
            <span className="inline-block size-2.5 rounded-sm" style={{ background: BAR_LIGHT }} /> Demandés
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block size-2.5 rounded-sm" style={{ background: BAR }} /> Validés
          </span>
        </p>
        {s.activity.byPeriod.length === 0 ? (
          <p className="text-sm text-slate-500">Aucune activité sur la période.</p>
        ) : (
          <ul className="max-h-[28rem] space-y-1.5 overflow-y-auto pr-1">
            {s.activity.byPeriod.map((r) => (
              <li key={r.bucket} className="grid grid-cols-[5.5rem_1fr_5rem] items-center gap-2 text-xs">
                <span className="tabular-nums text-slate-600">{s.activity.granularity === 'day' ? frDate(r.bucket) : r.bucket}</span>
                <span className="space-y-0.5">
                  <span className="block h-1.5 rounded-sm" style={{ width: `${(100 * r.requested) / max}%`, background: BAR_LIGHT }} />
                  <span className="block h-1.5 rounded-sm" style={{ width: `${(100 * r.validated) / max}%`, background: BAR }} />
                </span>
                <span className="text-right tabular-nums text-slate-600">
                  {r.requested} / {r.validated}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function ResultsTab({ s }: { s: SectionStatsDto }) {
  if (s.results.byParameter.length === 0) return <EmptyState icon={BarChart3} title="Aucun résultat validé">
            Aucun résultat validé dans ce service sur la période.
          </EmptyState>;
  return (
    <Card className="overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3 py-2">Paramètre</th>
            <th className="px-3 py-2 text-right">N</th>
            <th className="px-3 py-2">Répartition</th>
            <th className="px-3 py-2 text-right">Normaux</th>
            <th className="px-3 py-2 text-right">Bas</th>
            <th className="px-3 py-2 text-right">Élevés</th>
            <th className="px-3 py-2 text-right">Critiques</th>
            <th className="px-3 py-2 text-right">Anormaux</th>
            <th className="px-3 py-2">Médiane [min – max] ou valeurs fréquentes</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {s.results.byParameter.map((r) => {
            const critical = r.criticalLow + r.criticalHigh;
            const seg = [
              { n: r.normal, c: '#10b981', label: 'Normaux' },
              { n: r.low + r.high, c: '#f59e0b', label: 'Hors normes' },
              { n: critical, c: '#dc2626', label: 'Critiques' },
              { n: r.abnormal, c: '#f97316', label: 'Anormaux' },
              { n: r.notInterpreted, c: '#cbd5e1', label: 'Sans interprétation' },
            ];
            return (
              <tr key={`${r.examCode}-${r.parameterCode}`}>
                <td className="px-3 py-2">
                  <p className="font-medium text-slate-800">{r.parameterName}</p>
                  <p className="font-mono text-[11px] text-slate-400">
                    {r.examCode}
                    {r.parameterCode !== r.examCode && ` · ${r.parameterCode}`}
                  </p>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{nf(r.total, 0)}</td>
                <td className="px-3 py-2">
                  <div className="flex h-2.5 w-32 overflow-hidden rounded-full bg-slate-100" title={seg.filter((x) => x.n > 0).map((x) => `${x.label} : ${x.n}`).join(' · ')}>
                    {seg.map((x) => (x.n > 0 ? <span key={x.label} style={{ width: `${(100 * x.n) / r.total}%`, background: x.c }} /> : null))}
                  </div>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{nf(r.normal, 0)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{nf(r.low, 0)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{nf(r.high, 0)}</td>
                <td className={cn('px-3 py-2 text-right tabular-nums', critical > 0 && 'font-semibold text-red-700')}>{nf(critical, 0)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{nf(r.abnormal, 0)}</td>
                <td className="px-3 py-2 text-slate-700">
                  {r.resultType === 'NUMERIC'
                    ? `${nf(r.median, 2)} [${nf(r.min, 2)} – ${nf(r.max, 2)}]${r.unit ? ` ${r.unit}` : ''}`
                    : r.topValues.map((t) => `${t.value} : ${t.count}`).join(' · ') || '—'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

function DelaysTab({ s }: { s: SectionStatsDto }) {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card className="overflow-x-auto">
        <h2 className="flex items-center gap-2 border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900">
          <Clock className="size-4 text-slate-400" aria-hidden /> Délais réception → validation
        </h2>
        {s.delays.byExam.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Aucun examen validé sur la période.</p>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2">Examen</th>
                <th className="px-4 py-2 text-right">Cible</th>
                <th className="px-4 py-2 text-right">Validés</th>
                <th className="px-4 py-2 text-right">Médiane</th>
                <th className="px-4 py-2 text-right">90e centile</th>
                <th className="px-4 py-2 text-right">Dans le délai</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {s.delays.byExam.map((r) => (
                <tr key={r.examCode}>
                  <td className="px-4 py-2">
                    <span className="font-mono text-xs font-semibold">{r.examCode}</span> {r.examName}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{r.targetHours} h</td>
                  <td className="px-4 py-2 text-right tabular-nums">{nf(r.count, 0)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{hours(r.medianHours)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{hours(r.p90Hours)}</td>
                  <td className={cn('px-4 py-2 text-right tabular-nums', r.withinTargetPercent !== null && r.withinTargetPercent < 80 && 'font-semibold text-red-700')}>
                    {r.withinTargetPercent === null ? '—' : `${nf(r.withinTargetPercent)} %`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Card className="p-4">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900">
          <AlertTriangle className="size-4 text-slate-400" aria-hidden /> Non-conformités des échantillons
        </h2>
        {s.delays.rejectionsByType.length === 0 ? (
          <p className="text-sm text-slate-500">Aucune non-conformité sur la période.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {s.delays.rejectionsByType.map((r) => (
              <li key={r.type} className="flex justify-between py-1.5">
                <span>{NON_CONFORMITY_TYPE_LABELS[r.type as NonConformityType] ?? r.type}</span>
                <span className="font-semibold tabular-nums">{r.count}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-sm text-slate-600">
          Examens en retard à l’instant : <strong className={cn(s.delays.overdueNow > 0 && 'text-red-700')}>{s.delays.overdueNow}</strong>
        </p>
      </Card>
    </div>
  );
}

function RegisterTab({ sectionId, from, to }: { sectionId: string; from: string; to: string }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<RegisterFilter>({ from, to, page: 1, pageSize: 50, q: '', flag: 'ALL' });
  useEffect(() => setFilter((f) => ({ ...f, from, to, page: 1 })), [from, to, sectionId]);
  useEffect(() => {
    const t = setTimeout(() => setFilter((f) => (f.q === search ? f : { ...f, q: search, page: 1 })), 300);
    return () => clearTimeout(t);
  }, [search]);
  const { data, isLoading, isError, error, isFetching } = useSectionRegister(sectionId, filter, true);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <TextField
          label="Rechercher"
          placeholder="Patient, code patient, n° de demande, examen"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          containerClassName="w-80"
        />
        <SelectField label="Résultats" value={filter.flag} onChange={(e) => setFilter((f) => ({ ...f, flag: e.target.value as RegisterFilter['flag'], page: 1 }))} containerClassName="w-56">
          <option value="ALL">Tous</option>
          <option value="ABNORMAL">Hors normes et anormaux</option>
          <option value="CRITICAL">Critiques seulement</option>
        </SelectField>
      </div>
      {isError && <Alert tone="error">{errorMessage(error)}</Alert>}
      {isLoading || !data ? (
        !isError && <LoadingBlock />
      ) : data.items.length === 0 ? (
        <EmptyState icon={Search} title="Aucun résultat">
            Aucun résultat validé ne correspond à ces critères.
          </EmptyState>
      ) : (
        <Card className={cn('overflow-x-auto', isFetching && 'opacity-60')}>
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Validé le</th>
                <th className="px-3 py-2">Demande</th>
                <th className="px-3 py-2">Patient</th>
                <th className="px-3 py-2">Sexe · âge</th>
                <th className="px-3 py-2">Examen · paramètre</th>
                <th className="px-3 py-2 text-right">Résultat</th>
                <th className="px-3 py-2">Référence</th>
                <th className="px-3 py-2">Validé par</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((r, k) => (
                <tr key={`${r.orderNumber}-${r.examCode}-${r.parameterCode}-${k}`} className={cn((r.flag === 'CRITICAL_LOW' || r.flag === 'CRITICAL_HIGH') && 'bg-red-50/60')}>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{formatDateTime(r.validatedAt)}</td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{r.orderNumber}</td>
                  <td className="px-3 py-2">
                    {r.patientName}
                    <span className="block font-mono text-[11px] text-slate-400">{r.patientCode}</span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                    {SEX_LABELS[r.sex]}
                    {r.age && ` · ${r.age}`}
                  </td>
                  <td className="px-3 py-2">
                    <span className="font-mono text-xs font-semibold">{r.examCode}</span> {r.parameterName}
                  </td>
                  <td className={cn('whitespace-nowrap px-3 py-2 text-right tabular-nums', r.flag && r.flag !== 'NORMAL' && 'font-semibold')} title={r.flag ? RESULT_FLAG_LABELS[r.flag] : undefined}>
                    {r.value}
                    {r.unit && ` ${r.unit}`} <ResultFlagMark flag={r.flag} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">{r.reference ?? '—'}</td>
                  <td className="px-3 py-2 text-slate-600">{r.validatedBy ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={data.page} totalPages={data.totalPages} total={data.total} onChange={(page) => setFilter((f) => ({ ...f, page }))} />
        </Card>
      )}
    </div>
  );
}

/** Choix de la période : raccourcis et dates personnalisées. */
export function PeriodPicker({
  preset,
  onPreset,
  custom,
  onCustom,
}: {
  preset: Preset;
  onPreset: (p: Preset) => void;
  custom: { from: string; to: string };
  onCustom: (f: (c: { from: string; to: string }) => { from: string; to: string }) => void;
}) {
  return (
    <>
      <div className="flex flex-wrap rounded-md border border-slate-300 bg-white p-0.5" role="group" aria-label="Période">
        {(
          [
            ['7', '7 jours'],
            ['30', '30 jours'],
            ['month', 'Mois en cours'],
            ['lastMonth', 'Mois précédent'],
            ['year', 'Année en cours'],
            ['custom', 'Personnalisée'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            aria-pressed={preset === id}
            onClick={() => onPreset(id)}
            className={cn('rounded px-3 py-1.5 text-sm font-medium', preset === id ? 'bg-brand-700 text-white' : 'text-slate-600 hover:bg-slate-100')}
          >
            {label}
          </button>
        ))}
      </div>
      {preset === 'custom' && (
        <>
          <TextField label="Du" type="date" value={custom.from} onChange={(e) => onCustom((c) => ({ ...c, from: e.target.value }))} containerClassName="w-40" />
          <TextField label="Au" type="date" value={custom.to} onChange={(e) => onCustom((c) => ({ ...c, to: e.target.value }))} containerClassName="w-40" />
        </>
      )}
    </>
  );
}
