import { useQuery } from '@tanstack/react-query';
import { useParams, useSearchParams } from 'react-router-dom';
import { REPORT_CODES, REPORT_LABELS, type ReportCode } from '@lims/shared';
import { reportQuery } from '@/features/finance';
import { ReportDocumentView } from '@/pages/finance/ReportDocumentView';
import { PrintShell } from './PrintShell';

/** Rapports larges (nombreuses colonnes) imprimés en paysage. */
const LANDSCAPE: ReportCode[] = ['cash-journal', 'general-journal', 'general-ledger', 'trial-balance'];

/** Impression A4 (ou PDF via « Enregistrer au format PDF ») d'un rapport financier ou comptable. */
export function FinanceReportPrintPage() {
  const { code = '' } = useParams();
  const [params] = useSearchParams();
  const valid = (REPORT_CODES as readonly string[]).includes(code);
  const reportCode = (valid ? code : 'cash-journal') as ReportCode;
  const query = {
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    currency: params.get('currency') ?? undefined,
    journal: params.get('journal') ?? undefined,
    account: params.get('account') ?? undefined,
  };
  const { data, isLoading, error } = useQuery({ ...reportQuery(reportCode, query), enabled: valid && !!query.from && !!query.to });
  const landscape = LANDSCAPE.includes(reportCode);

  return (
    <PrintShell
      pageCss={`size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 10mm;`}
      ready={!isLoading && !!data}
      error={error ?? (!valid ? new Error('Rapport inconnu.') : undefined)}
      title={data ? `${data.title} ${data.from} – ${data.to}` : REPORT_LABELS[reportCode]}
    >
      {data && (
        <div className={`mx-auto bg-white p-6 text-black shadow print:p-0 print:shadow-none ${landscape ? 'max-w-[277mm]' : 'max-w-[190mm]'}`}>
          <ReportDocumentView doc={data} print />
        </div>
      )}
    </PrintShell>
  );
}
