import { FileSpreadsheet, Printer, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { JOURNAL_CODES, JOURNAL_LABELS, REPORT_LABELS, todayIso, type ReportCode } from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { SelectField, TextField } from '@/components/ui/Field';
import { Alert, LoadingBlock } from '@/components/ui/feedback';
import { Card } from '@/components/ui/PageHeader';
import { openPrint } from '@/features/billing';
import { downloadReportXlsx, reportSearch, useReport, type ReportParams } from '@/features/finance';
import { errorMessage } from '@/lib/utils';
import { ReportDocumentView } from './ReportDocumentView';

export const monthStart = (iso: string) => `${iso.slice(0, 8)}01`;

function previousMonth(iso: string) {
  const [y, m] = iso.split('-').map(Number);
  return { from: new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10), to: new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10) };
}

/**
 * Rapport financier ou comptable : filtres, rendu à l'écran, impression A4 et export Excel.
 * Les trois sorties utilisent le même document renvoyé par l'API.
 */
export function ReportPanel({ code, currencies }: { code: ReportCode; currencies?: string[] }) {
  const today = todayIso();
  const asOf = code === 'balance-sheet';
  const initial: ReportParams = asOf ? { from: today, to: today } : { from: monthStart(today), to: today };
  const [draft, setDraft] = useState<ReportParams>(initial);
  const [params, setParams] = useState<ReportParams>(initial);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const report = useReport(code, params);

  const apply = (next: ReportParams) => {
    const p = asOf ? { ...next, from: next.to } : next;
    if (p.from > p.to) {
      setError('La date de début doit précéder la date de fin.');
      return;
    }
    setError(null);
    setDraft(p);
    setParams(p);
  };

  const excel = async () => {
    setDownloading(true);
    setError(null);
    try {
      await downloadReportXlsx(code, params);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            apply(draft);
          }}
        >
          {!asOf && <TextField label="Du" type="date" value={draft.from} max={today} onChange={(e) => setDraft({ ...draft, from: e.target.value })} containerClassName="w-40" />}
          <TextField label={asOf ? 'Situation au' : 'Au'} type="date" value={draft.to} max={today} onChange={(e) => setDraft({ ...draft, to: e.target.value })} containerClassName="w-40" />
          {currencies && currencies.length > 1 && (
            <SelectField label={code === 'cash-journal' ? 'Caisse' : 'Devise'} value={draft.currency ?? currencies[0]} onChange={(e) => apply({ ...draft, currency: e.target.value })} containerClassName="w-32">
              {currencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </SelectField>
          )}
          {code === 'general-journal' && (
            <SelectField label="Journal" value={draft.journal ?? ''} onChange={(e) => apply({ ...draft, journal: e.target.value || undefined })} containerClassName="w-56">
              <option value="">Tous les journaux</option>
              {JOURNAL_CODES.map((j) => (
                <option key={j} value={j}>
                  {j} — {JOURNAL_LABELS[j]}
                </option>
              ))}
            </SelectField>
          )}
          {code === 'general-ledger' && (
            <TextField
              label="Comptes commençant par"
              inputMode="numeric"
              placeholder="ex. 57, 4671"
              value={draft.account ?? ''}
              onChange={(e) => setDraft({ ...draft, account: e.target.value.replace(/\D/g, '') || undefined })}
              containerClassName="w-48"
            />
          )}
          <Button type="submit" icon={RefreshCw}>
            Afficher
          </Button>
          <div className="ml-auto flex gap-2">
            <Button variant="secondary" icon={Printer} onClick={() => openPrint(`/impression/finance/${code}?${reportSearch(params)}`)} disabled={!report.data}>
              Imprimer / PDF
            </Button>
            <Button variant="secondary" icon={FileSpreadsheet} onClick={() => void excel()} loading={downloading} disabled={!report.data}>
              Excel
            </Button>
          </div>
        </form>
        {!asOf && (
          <div className="mt-3 flex flex-wrap gap-3 text-sm">
            <span className="text-slate-500">Raccourcis :</span>
            <button type="button" className="text-brand-700 hover:underline" onClick={() => apply({ ...draft, from: today, to: today })}>
              Aujourd’hui
            </button>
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
        )}
        {error && (
          <Alert tone="error" className="mt-3">
            {error}
          </Alert>
        )}
      </Card>

      {report.isError ? (
        <Alert tone="error">{errorMessage(report.error)}</Alert>
      ) : !report.data ? (
        <LoadingBlock label={`${REPORT_LABELS[code]}…`} />
      ) : (
        <div className={report.isFetching ? 'opacity-60 transition-opacity' : ''}>
          <div className="mb-3">
            <h2 className="text-lg font-semibold text-slate-900">{report.data.title}</h2>
            {report.data.subtitle && <p className="text-sm text-slate-500">{report.data.subtitle}</p>}
          </div>
          <ReportDocumentView doc={report.data} />
        </div>
      )}
    </div>
  );
}
