import { useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, Pill, Printer } from 'lucide-react';
import { useMemo, useState } from 'react';
import { RESISTANCE_MIN_TESTED, resistancePercent, type ResistanceReportDto } from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { SelectField } from '@/components/ui/Field';
import { Alert, EmptyState, LoadingBlock } from '@/components/ui/feedback';
import { Card } from '@/components/ui/PageHeader';
import { downloadResistanceXlsx, openResistancePdf, resistanceQuery, type ResistanceFilter } from '@/features/statistics';
import { cn, errorMessage } from '@/lib/utils';
import { daysAgo, frDate, isoLocal, nf, PeriodPicker, periodOf, type Preset } from './SectionStatisticsPage';

const plural = (n: number, word: string) => `${nf(n, 0)} ${word}${n > 1 ? 's' : ''}`;

/** Résistances aux antibiotiques par germe, d'après les antibiogrammes validés ; export Excel et PDF. */
export function ResistancePage() {
  const [preset, setPreset] = useState<Preset>('year');
  const [custom, setCustom] = useState({ from: daysAgo(365), to: isoLocal(new Date()) });
  const [sectionId, setSectionId] = useState('');
  const [isolates, setIsolates] = useState<'FIRST' | 'ALL'>('FIRST');
  const [tab, setTab] = useState<'germ' | 'matrix'>('germ');
  const [germ, setGerm] = useState('');
  const [busy, setBusy] = useState<'xlsx' | 'pdf' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const period = useMemo(() => periodOf(preset, custom), [preset, custom]);
  const valid = period.from <= period.to;
  const filter: ResistanceFilter = { ...period, isolates, ...(sectionId ? { sectionId } : {}) };
  const report = useQuery(resistanceQuery(filter));
  const r = report.data;

  const exportAs = async (kind: 'xlsx' | 'pdf') => {
    setBusy(kind);
    setActionError(null);
    try {
      await (kind === 'xlsx' ? downloadResistanceXlsx(filter) : openResistancePdf(filter));
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <PeriodPicker preset={preset} onPreset={setPreset} custom={custom} onCustom={setCustom} />
        <div className="ml-auto flex gap-2">
          <Button variant="secondary" icon={FileSpreadsheet} loading={busy === 'xlsx'} disabled={!valid || !r?.isolates} onClick={() => void exportAs('xlsx')}>
            Export Excel
          </Button>
          <Button icon={Printer} loading={busy === 'pdf'} disabled={!valid || !r?.isolates} onClick={() => void exportAs('pdf')}>
            Imprimer le rapport (PDF)
          </Button>
        </div>
      </div>
      <div className="mb-5 flex flex-wrap items-end gap-4">
        {(r?.sections.length ?? 0) > 1 && (
          <SelectField label="Service" value={sectionId} onChange={(e) => setSectionId(e.target.value)} containerClassName="w-60">
            <option value="">Tous</option>
            {r!.sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectField>
        )}
        <label className="flex items-center gap-2 pb-2 text-sm text-slate-700">
          <input type="checkbox" className="size-4 accent-brand-700" checked={isolates === 'FIRST'} onChange={(e) => setIsolates(e.target.checked ? 'FIRST' : 'ALL')} />
          Compter une seule fois le même germe chez un même patient (première souche)
        </label>
      </div>

      {!valid && <Alert tone="error" className="mb-4">La date de début doit précéder la date de fin.</Alert>}
      {actionError && <Alert tone="error" className="mb-4">{actionError}</Alert>}
      {report.isError && <Alert tone="error" className="mb-4">{errorMessage(report.error)}</Alert>}
      {!r ? (
        report.isLoading && <LoadingBlock />
      ) : r.isolates === 0 ? (
        <Card>
          <EmptyState icon={Pill} title="Aucun antibiogramme validé sur la période">Les antibiogrammes apparaissent ici après la validation de l’examen.</EmptyState>
        </Card>
      ) : (
        <div className={cn(report.isFetching && 'opacity-60 transition-opacity')}>
          <p className="mb-3 text-sm text-slate-600">
            Du {frDate(r.period.from)} au {frDate(r.period.to)} · {plural(r.isolates, 'souche')} · {plural(r.patients, 'patient')}
            {r.repeated > 0 && ` · ${plural(r.repeated, 'souche')} répétée${r.repeated > 1 ? 's' : ''} écartée${r.repeated > 1 ? 's' : ''}`}
          </p>
          {r.standards.EUCAST > 0 && r.standards.CLSI > 0 && (
            <Alert tone="warning" className="mb-4">
              Deux référentiels sont mélangés sur la période (CA-SFM / EUCAST : {r.standards.EUCAST}, CLSI : {r.standards.CLSI}). Leurs seuils diffèrent : comparez les pourcentages avec prudence.
            </Alert>
          )}
          <div className="mb-4 flex gap-1 border-b border-slate-200" role="tablist">
            {([['germ', 'Par germe'], ['matrix', 'Tableau croisé']] as const).map(([id, label]) => (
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
          {tab === 'germ' ? <GermView r={r} germ={germ} onGerm={setGerm} /> : <Matrix r={r} />}
          <p className="mt-3 text-xs text-slate-500">
            % R : souches résistantes sur souches testées ; « I » n’est pas compté comme résistant. * Moins de {RESISTANCE_MIN_TESTED} souches testées : pourcentage à interpréter avec prudence.
          </p>
        </div>
      )}
    </div>
  );
}

function GermView({ r, germ, onGerm }: { r: ResistanceReportDto; germ: string; onGerm: (g: string) => void }) {
  const selected = r.germs.find((g) => g.germ === germ) ?? r.germs[0];
  const names = new Map(r.antibiotics.map((a) => [a.id, a]));
  return (
    <div className="grid gap-5 lg:grid-cols-[17rem_1fr] lg:items-start">
      <Card className="max-h-[36rem] overflow-y-auto p-2">
        <ul aria-label="Germes">
          {r.germs.map((g) => (
            <li key={g.germ}>
              <button
                type="button"
                aria-pressed={g === selected}
                onClick={() => onGerm(g.germ)}
                className={cn('flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm', g === selected ? 'bg-brand-700 text-white' : 'text-slate-700 hover:bg-slate-100')}
              >
                <span>{g.germ}</span>
                <span className="tabular-nums">{g.isolates}</span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
      <Card className="overflow-x-auto">
        <h2 className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900">
          {selected.germ} : {plural(selected.isolates, 'souche')}
        </h2>
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-2">Antibiotique</th>
              <th className="px-3 py-2 text-right">Testées</th>
              <th className="px-3 py-2 text-right">S</th>
              <th className="px-3 py-2 text-right">I</th>
              <th className="px-3 py-2 text-right">R</th>
              <th className="w-1/3 px-4 py-2">% R</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {selected.cells.map((c) => {
              const pct = resistancePercent(c)!;
              return (
                <tr key={c.antibioticId}>
                  <td className="px-4 py-2 font-medium text-slate-800">{names.get(c.antibioticId)?.name}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.tested}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.s}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.i}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.r}</td>
                  <td className="px-4 py-2">
                    <span className="flex items-center gap-2">
                      <span className="h-2 flex-1 overflow-hidden rounded-sm bg-slate-100" aria-hidden>
                        <span className="block h-full bg-red-700" style={{ width: `${pct}%` }} />
                      </span>
                      <span className="w-14 text-right font-semibold tabular-nums">
                        {pct} %{c.tested < RESISTANCE_MIN_TESTED && <span className="font-normal text-slate-500">*</span>}
                      </span>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

/** Antibiotiques en lignes, germes en colonnes : plus la case est foncée, plus la résistance est forte. */
function Matrix({ r }: { r: ResistanceReportDto }) {
  return (
    <Card className="max-h-[40rem] overflow-auto">
      <table className="text-sm">
        <thead className="sticky top-0 z-20 bg-slate-50 text-xs text-slate-600">
          <tr>
            <th className="sticky left-0 z-10 min-w-52 bg-slate-50 px-4 py-2 text-left font-semibold">% de résistance</th>
            {r.germs.map((g) => (
              <th key={g.germ} className="min-w-28 px-2 py-2 text-center align-bottom font-semibold">
                {g.germ}
                <span className="block font-normal text-slate-500">n = {g.isolates}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {r.antibiotics.map((a) => (
            <tr key={a.id} className="border-t border-slate-100">
              <th className="sticky left-0 bg-white px-4 py-1.5 text-left font-medium text-slate-800">{a.name}</th>
              {r.germs.map((g) => {
                const c = g.cells.find((x) => x.antibioticId === a.id);
                const pct = resistancePercent(c);
                return (
                  <td
                    key={g.germ}
                    className={cn('px-2 py-1.5 text-center tabular-nums', pct === null ? 'text-slate-300' : pct >= 75 ? 'text-white' : 'text-slate-900')}
                    style={pct === null ? undefined : { background: `rgb(185 28 28 / ${Math.max(0.04, (pct / 100) * 0.95)})` }}
                    title={c ? `${g.germ}, ${a.name} : ${c.r} résistante(s) sur ${c.tested} testée(s)` : 'Non testé'}
                  >
                    {pct === null ? '—' : `${pct}${c!.tested < RESISTANCE_MIN_TESTED ? '*' : ''}`}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
