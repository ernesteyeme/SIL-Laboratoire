import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { REPORT_LABELS, type ReportCode } from '@lims/shared';
import { ACCOUNTING_READ_ROLES } from '@/auth/navigation';
import { useAuth } from '@/auth/useAuth';
import { Alert } from '@/components/ui/feedback';
import { PageHeader } from '@/components/ui/PageHeader';
import { statusQuery } from '@/features/finance';
import { settingsQuery } from '@/features/settings';
import { cn } from '@/lib/utils';
import { EntriesTab } from './EntriesTab';
import { OperationsTab } from './OperationsTab';
import { ReportPanel } from './ReportPanel';
import { SettingsTab } from './SettingsTab';

const STATEMENTS: ReportCode[] = ['general-journal', 'general-ledger', 'trial-balance', 'income-statement', 'balance-sheet'];

type Tab = 'operations' | 'cash-journal' | 'financial-report' | 'entries' | 'statements' | 'settings';
const TABS: { id: Tab; label: string; accounting: boolean }[] = [
  { id: 'operations', label: 'Opérations de caisse', accounting: false },
  { id: 'cash-journal', label: 'Journal de caisse', accounting: false },
  { id: 'financial-report', label: 'Rapport financier', accounting: true },
  { id: 'entries', label: 'Écritures', accounting: true },
  { id: 'statements', label: 'États comptables', accounting: true },
  { id: 'settings', label: 'Paramétrage', accounting: true },
];

/** Finance et comptabilité (SYSCOHADA) : la caisse voit ses opérations et le journal de caisse ; la comptabilité voit tout. */
export function FinancePage() {
  const { hasRole } = useAuth();
  const accounting = hasRole(...ACCOUNTING_READ_ROLES);
  const [params, setParams] = useSearchParams();
  const tabs = TABS.filter((t) => accounting || !t.accounting);
  const tab = (tabs.find((t) => t.id === params.get('onglet'))?.id ?? 'operations') as Tab;
  const statement = (STATEMENTS.find((s) => s === params.get('etat')) ?? 'trial-balance') as ReportCode;
  const settings = useQuery(settingsQuery);
  const currencies = [settings.data?.currency, settings.data?.secondaryCurrency].filter(Boolean) as string[];
  const status = useQuery({ ...statusQuery, enabled: accounting });
  const pending = status.data ? Object.values(status.data.unposted).reduce((a, b) => a + b, 0) : 0;

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Finance et comptabilité"
        description="Dépenses et mouvements de caisse, journal de caisse, rapport financier et états comptables SYSCOHADA. Chaque opération de caisse est comptabilisée automatiquement en partie double."
      />
      {accounting && pending > 0 && (
        <Alert tone="warning" className="mb-4">
          {pending} document(s) de caisse ne sont pas encore comptabilisés (reprise de l’historique en cours ou en échec). Voir Paramétrage → État de la comptabilité.
        </Alert>
      )}
      <div className="mb-4 flex gap-1 overflow-x-auto border-b border-slate-200" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setParams({ onglet: t.id })}
            className={cn(
              '-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium',
              tab === t.id ? 'border-brand-700 text-brand-800' : 'border-transparent text-slate-500 hover:text-slate-700',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'operations' && <OperationsTab currencies={currencies} />}
      {tab === 'cash-journal' && <ReportPanel key="cash-journal" code="cash-journal" currencies={currencies} />}
      {tab === 'financial-report' && <ReportPanel key="financial-report" code="financial-report" currencies={currencies} />}
      {tab === 'entries' && <EntriesTab />}
      {tab === 'statements' && (
        <>
          <div className="mb-4 flex flex-wrap gap-2">
            {STATEMENTS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setParams({ onglet: 'statements', etat: s })}
                className={cn(
                  'rounded-full border px-3 py-1 text-sm font-medium',
                  statement === s ? 'border-brand-700 bg-brand-50 text-brand-800' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50',
                )}
              >
                {REPORT_LABELS[s]}
              </button>
            ))}
          </div>
          <ReportPanel key={statement} code={statement} currencies={currencies} />
        </>
      )}
      {tab === 'settings' && <SettingsTab />}
    </div>
  );
}
