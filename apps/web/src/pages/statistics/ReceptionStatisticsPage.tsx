import { useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, Printer, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { SEX_LABELS, type OrderStatus, type ReceptionBreakdownRow, type ReceptionStatsDto } from '@lims/shared';
import { OrderStatusBadge } from '@/components/labels';
import { Button } from '@/components/ui/Button';
import { SelectField, TextField } from '@/components/ui/Field';
import { Alert, EmptyState, LoadingBlock } from '@/components/ui/feedback';
import { Card } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { downloadReceptionXlsx, openReceptionPdf, receptionStatsQuery, useReceptionRegister, type ReceptionRegisterFilter } from '@/features/statistics';
import { cn, errorMessage, formatDateTime } from '@/lib/utils';
import { BAR, BAR_LIGHT, daysAgo, frDate, hours, isoLocal, nf, PeriodPicker, periodOf, type Preset } from './SectionStatisticsPage';

const BAR_MID = '#5eead4';

type Tab = 'orders' | 'exams' | 'samples' | 'breakdowns' | 'register';

/** Activité de la réception : demandes, échantillons, examens demandés (tous services, sans résultats) ; export Excel et PDF. */
export function ReceptionStatisticsPage() {
  const [preset, setPreset] = useState<Preset>('month');
  const [custom, setCustom] = useState({ from: daysAgo(30), to: isoLocal(new Date()) });
  const [tab, setTab] = useState<Tab>('orders');
  const [busy, setBusy] = useState<'xlsx' | 'pdf' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const period = useMemo(() => periodOf(preset, custom), [preset, custom]);
  const valid = period.from <= period.to;
  const stats = useQuery(receptionStatsQuery(period.from, period.to));

  const exportAs = async (kind: 'xlsx' | 'pdf') => {
    setBusy(kind);
    setActionError(null);
    try {
      if (kind === 'xlsx') await downloadReceptionXlsx(period.from, period.to);
      else await openReceptionPdf(period.from, period.to);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <PeriodPicker preset={preset} onPreset={setPreset} custom={custom} onCustom={setCustom} />
        <div className="ml-auto flex gap-2">
          <Button variant="secondary" icon={FileSpreadsheet} loading={busy === 'xlsx'} disabled={!valid} onClick={() => void exportAs('xlsx')}>
            Export Excel
          </Button>
          <Button icon={Printer} loading={busy === 'pdf'} disabled={!valid} onClick={() => void exportAs('pdf')}>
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
            Tous services · du {frDate(stats.data.period.from)} au {frDate(stats.data.period.to)} · demandes annulées exclues (sauf le compteur « Annulées »)
          </p>
          <Kpis s={stats.data} />

          <div className="mb-4 mt-6 flex gap-1 overflow-x-auto border-b border-slate-200" role="tablist">
            {(
              [
                ['orders', 'Demandes'],
                ['exams', 'Examens demandés'],
                ['samples', 'Échantillons'],
                ['breakdowns', 'ESS, prescripteurs, patients'],
                ['register', 'Registre des demandes'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={cn(
                  '-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium',
                  tab === id ? 'border-brand-700 text-brand-800' : 'border-transparent text-slate-500 hover:text-slate-700',
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === 'orders' && <OrdersTab s={stats.data} />}
          {tab === 'exams' && <ExamsTab s={stats.data} />}
          {tab === 'samples' && <SamplesTab s={stats.data} />}
          {tab === 'breakdowns' && (
            <div className="grid gap-6 lg:grid-cols-2">
              <BreakdownCard title="Par ESS" first="ESS" rows={stats.data.byFacility} />
              <BreakdownCard title="Par prescripteur" first="Prescripteur" rows={stats.data.byPrescriber} />
              <BreakdownCard title="Par catégorie de patient" first="Catégorie" rows={stats.data.byPatientCategory} />
              <BreakdownCard title="Par lieu de prélèvement" first="Lieu de prélèvement" rows={stats.data.bySamplingPlace} />
              <BreakdownCard title="Par sexe" first="Sexe" rows={stats.data.bySex} />
            </div>
          )}
          {tab === 'register' && <RegisterTab from={period.from} to={period.to} />}
        </div>
      )}
    </div>
  );
}

function Kpis({ s }: { s: ReceptionStatsDto }) {
  const t = s.totals;
  const items: { label: string; value: string; tone?: 'alert' | 'warn' }[] = [
    { label: 'Demandes', value: nf(t.orders, 0) },
    { label: 'dont urgentes', value: nf(t.ordersUrgent, 0), tone: t.ordersUrgent > 0 ? 'warn' : undefined },
    { label: 'Annulées', value: nf(t.ordersCancelled, 0) },
    { label: 'Patients', value: nf(t.patients, 0) },
    { label: 'Nouveaux patients', value: nf(t.newPatients, 0) },
    { label: 'Examens demandés', value: nf(t.examsRequested, 0) },
    { label: 'Échantillons prévus', value: nf(t.samplesExpected, 0) },
    { label: 'Échantillons prélevés', value: nf(t.samplesCollected, 0) },
    { label: 'Réceptionnés (services)', value: nf(t.samplesReceived, 0) },
    { label: 'Rejetés', value: nf(t.samplesRejected, 0), tone: t.samplesRejected > 0 ? 'alert' : undefined },
    { label: 'À prélever (maintenant)', value: nf(t.samplesPendingCollectionNow, 0), tone: t.samplesPendingCollectionNow > 0 ? 'warn' : undefined },
    { label: 'Prélèvement → réception', value: hours(t.collectToReceiveMedianHours) },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {items.map((k) => (
        <Card key={k.label} className="px-4 py-3">
          <p className="text-xs text-slate-500">{k.label}</p>
          <p className={cn('mt-1 text-xl font-semibold tabular-nums', k.tone === 'alert' ? 'text-red-700' : k.tone === 'warn' ? 'text-amber-700' : 'text-slate-900')}>
            {k.value}
          </p>
        </Card>
      ))}
    </div>
  );
}

function Legend({ items }: { items: [string, string][] }) {
  return (
    <p className="mb-3 flex flex-wrap gap-4 text-xs text-slate-500">
      {items.map(([label, color]) => (
        <span key={label} className="flex items-center gap-1">
          <span className="inline-block size-2.5 rounded-sm" style={{ background: color }} /> {label}
        </span>
      ))}
    </p>
  );
}

function OrdersTab({ s }: { s: ReceptionStatsDto }) {
  const max = Math.max(1, ...s.byPeriod.map((r) => Math.max(r.orders, r.exams, r.samplesCollected)));
  const totalStatus = s.byStatus.reduce((a, r) => a + r.orders, 0);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card className="p-4">
        <h2 className="mb-1 text-sm font-semibold text-slate-900">Activité par {s.granularity === 'day' ? 'jour' : 'mois'}</h2>
        <Legend items={[['Demandes', BAR], ['Examens', BAR_LIGHT], ['Échantillons prélevés', BAR_MID]]} />
        {s.byPeriod.length === 0 ? (
          <p className="text-sm text-slate-500">Aucune demande sur la période.</p>
        ) : (
          <ul className="max-h-[28rem] space-y-1.5 overflow-y-auto pr-1">
            {s.byPeriod.map((r) => (
              <li key={r.bucket} className="grid grid-cols-[5.5rem_1fr_6.5rem] items-center gap-2 text-xs">
                <span className="tabular-nums text-slate-600">{s.granularity === 'day' ? frDate(r.bucket) : r.bucket}</span>
                <span className="space-y-0.5">
                  <span className="block h-1.5 rounded-sm" style={{ width: `${(100 * r.orders) / max}%`, background: BAR }} />
                  <span className="block h-1.5 rounded-sm" style={{ width: `${(100 * r.exams) / max}%`, background: BAR_LIGHT }} />
                  <span className="block h-1.5 rounded-sm" style={{ width: `${(100 * r.samplesCollected) / max}%`, background: BAR_MID }} />
                </span>
                <span className="text-right tabular-nums text-slate-600" title="Demandes / examens / échantillons prélevés">
                  {r.orders} / {r.exams} / {r.samplesCollected}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div className="space-y-6">
        <BreakdownCard title="Demandes et examens par service" first="Service" rows={s.bySection} />
        <Card>
          <h2 className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900">Où en sont les demandes de la période</h2>
          {s.byStatus.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">Aucune demande sur la période.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {s.byStatus.map((r) => (
                <li key={r.status} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                  <OrderStatusBadge status={r.status as OrderStatus} />
                  <span className="tabular-nums text-slate-700">
                    {nf(r.orders, 0)} <span className="text-xs text-slate-400">({nf((100 * r.orders) / totalStatus, 0)} %)</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function ExamsTab({ s }: { s: ReceptionStatsDto }) {
  const max = Math.max(1, ...s.byExam.map((r) => r.requested));
  if (s.byExam.length === 0)
    return (
      <EmptyState icon={Search} title="Aucun examen demandé">
        Aucun examen demandé sur la période.
      </EmptyState>
    );
  return (
    <Card className="overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-4 py-2">Examen</th>
            <th className="px-4 py-2">Service</th>
            <th className="px-4 py-2 text-right">Demandés</th>
            <th className="w-1/3 px-4 py-2" aria-label="Part" />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {s.byExam.map((r) => (
            <tr key={r.examCode}>
              <td className="px-4 py-2">
                <span className="font-mono text-xs font-semibold">{r.examCode}</span> {r.examName}
              </td>
              <td className="px-4 py-2 text-slate-600">{r.section}</td>
              <td className="px-4 py-2 text-right tabular-nums">{nf(r.requested, 0)}</td>
              <td className="px-4 py-2">
                <span className="block h-2 rounded-sm" style={{ width: `${(100 * r.requested) / max}%`, background: BAR }} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function SamplesTab({ s }: { s: ReceptionStatsDto }) {
  const t = s.totals;
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2">
        <Card className="flex items-center justify-between px-4 py-3">
          <p className="text-sm text-slate-600">À prélever à l’instant (toutes périodes)</p>
          <Link to="/echantillons" className="text-xl font-semibold tabular-nums text-amber-700 hover:underline">
            {nf(t.samplesPendingCollectionNow, 0)}
          </Link>
        </Card>
        <Card className="flex items-center justify-between px-4 py-3">
          <p className="text-sm text-slate-600">Prélevés, pas encore réceptionnés par le service</p>
          <Link to="/echantillons" className="text-xl font-semibold tabular-nums text-amber-700 hover:underline">
            {nf(t.samplesAwaitingReceptionNow, 0)}
          </Link>
        </Card>
      </div>
      <Card className="overflow-x-auto">
        <h2 className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900">Échantillons par type</h2>
        {s.bySampleType.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">Aucun échantillon sur la période.</p>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2">Type d’échantillon</th>
                <th className="px-4 py-2 text-right">Prévus</th>
                <th className="px-4 py-2 text-right">Prélevés</th>
                <th className="px-4 py-2 text-right">Réceptionnés</th>
                <th className="px-4 py-2 text-right">Rejetés</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {s.bySampleType.map((r) => (
                <tr key={r.sampleType}>
                  <td className="px-4 py-2">{r.sampleType}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{nf(r.expected, 0)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{nf(r.collected, 0)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{nf(r.received, 0)}</td>
                  <td className={cn('px-4 py-2 text-right tabular-nums', r.rejected > 0 && 'font-semibold text-red-700')}>{nf(r.rejected, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
          Prévus : échantillons des demandes enregistrées sur la période. Prélevés, réceptionnés, rejetés : selon la date de chaque étape.
        </p>
      </Card>
    </div>
  );
}

function BreakdownCard({ title, first, rows }: { title: string; first: string; rows: ReceptionBreakdownRow[] }) {
  const max = Math.max(1, ...rows.map((r) => r.orders));
  return (
    <Card className="overflow-x-auto">
      <h2 className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900">{title}</h2>
      {rows.length === 0 ? (
        <p className="p-4 text-sm text-slate-500">Aucune demande sur la période.</p>
      ) : (
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-2">{first}</th>
              <th className="px-4 py-2 text-right">Demandes</th>
              <th className="px-4 py-2 text-right">Examens</th>
              <th className="px-4 py-2 text-right">Patients</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.label}>
                <td className={cn('px-4 py-2', r.label === 'Non renseigné' && 'italic text-slate-400')}>
                  {r.label}
                  <span className="mt-1 block h-1 rounded-sm" style={{ width: `${(100 * r.orders) / max}%`, background: BAR_LIGHT }} />
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{nf(r.orders, 0)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{nf(r.exams, 0)}</td>
                <td className="px-4 py-2 text-right tabular-nums">{nf(r.patients, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function RegisterTab({ from, to }: { from: string; to: string }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ReceptionRegisterFilter>({ from, to, page: 1, pageSize: 50, q: '', cancelled: 'EXCLUDE' });
  useEffect(() => setFilter((f) => ({ ...f, from, to, page: 1 })), [from, to]);
  useEffect(() => {
    const t = setTimeout(() => setFilter((f) => (f.q === search ? f : { ...f, q: search, page: 1 })), 300);
    return () => clearTimeout(t);
  }, [search]);
  const { data, isLoading, isError, error, isFetching } = useReceptionRegister(filter, true);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <TextField
          label="Rechercher"
          placeholder="N° d’échantillon ou de demande, patient, ESS, examen"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          containerClassName="w-96"
        />
        <SelectField
          label="Demandes"
          value={filter.cancelled}
          onChange={(e) => setFilter((f) => ({ ...f, cancelled: e.target.value as ReceptionRegisterFilter['cancelled'], page: 1 }))}
          containerClassName="w-56"
        >
          <option value="EXCLUDE">Hors annulées</option>
          <option value="ONLY">Annulées seulement</option>
        </SelectField>
      </div>
      {isError && <Alert tone="error">{errorMessage(error)}</Alert>}
      {isLoading || !data ? (
        !isError && <LoadingBlock />
      ) : data.items.length === 0 ? (
        <EmptyState icon={Search} title="Aucune demande">
          Aucune demande ne correspond à ces critères.
        </EmptyState>
      ) : (
        <Card className={cn('overflow-x-auto', isFetching && 'opacity-60')}>
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">Enregistrée le</th>
                <th className="whitespace-nowrap px-3 py-2">N° échantillon</th>
                <th className="px-3 py-2">Patient</th>
                <th className="px-3 py-2">Sexe · âge</th>
                <th className="px-3 py-2">ESS · catégorie</th>
                <th className="px-3 py-2">Examens</th>
                <th className="px-3 py-2 text-right" title="Prélevés / prévus">
                  Éch.
                </th>
                <th className="px-3 py-2">Statut</th>
                <th className="px-3 py-2">Par</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((r) => (
                <tr key={r.orderNumber} className={cn(r.priority === 'URGENT' && 'bg-amber-50/60')}>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{formatDateTime(r.createdAt)}</td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">
                    {r.sampleNumbers.join(', ')}
                    {r.priority === 'URGENT' && <span className="ml-1 rounded bg-amber-100 px-1 font-sans text-[10px] font-semibold text-amber-800">URGENT</span>}
                  </td>
                  <td className="px-3 py-2">
                    {r.patientName}
                    <span className="block font-mono text-[11px] text-slate-400">{r.patientCode}</span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                    {SEX_LABELS[r.sex]}
                    {r.age && ` · ${r.age}`}
                  </td>
                  <td className="px-3 py-2 text-slate-600">
                    {r.facilityName ?? '—'}
                    {r.category && <span className="block text-[11px] text-slate-400">{r.category}</span>}
                  </td>
                  <td className="min-w-48 px-3 py-2">{r.examNames.join(', ')}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {r.samplesCollected}/{r.samples}
                  </td>
                  <td className="px-3 py-2">
                    <OrderStatusBadge status={r.status as OrderStatus} />
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-500">{r.createdBy ?? '—'}</td>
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
