import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '@/components/ui/PageHeader';
import { cn } from '@/lib/utils';
import { AdvancesTab } from './AdvancesTab';
import { AgentsTab } from './AgentsTab';
import { JournalTab } from './JournalTab';
import { MonthTab } from './MonthTab';
import { ScalesTab } from './ScalesTab';

const TABS = [
  { id: 'mois', label: 'Paie mensuelle', content: MonthTab },
  { id: 'agents', label: 'Agents', content: AgentsTab },
  { id: 'avances', label: 'Avances et prêts', content: AdvancesTab },
  { id: 'baremes', label: 'Barèmes', content: ScalesTab },
  { id: 'journal', label: 'Journal', content: JournalTab },
] as const;

/** Paie et primes des agents : administrateur, comptable et direction. */
export function PayrollPage() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.id === params.get('onglet')) ?? TABS[0];
  const Content = tab.content;
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader title="Paie et primes" description="Salaire de base = indice × valeur du point. Prime = enveloppe du mois × pourcentage de l’agent." />
      <div className="mb-4 flex gap-1 overflow-x-auto border-b border-slate-200" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab.id === t.id}
            onClick={() => setParams({ onglet: t.id })}
            className={cn(
              '-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium',
              tab.id === t.id ? 'border-brand-700 text-brand-800' : 'border-transparent text-slate-500 hover:text-slate-700',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      <Content />
    </div>
  );
}
