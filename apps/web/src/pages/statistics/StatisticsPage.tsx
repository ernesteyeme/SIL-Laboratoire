import { useSearchParams } from 'react-router-dom';
import { RECEPTION_STATISTICS_ROLES, STATISTICS_ROLES } from '@/auth/navigation';
import { useAuth } from '@/auth/useAuth';
import { PageHeader } from '@/components/ui/PageHeader';
import { cn } from '@/lib/utils';
import { ReceptionStatisticsPage } from './ReceptionStatisticsPage';
import { SectionStatisticsPage } from './SectionStatisticsPage';

type View = 'reception' | 'services';

/**
 * Rapports et statistiques : activité de la réception (demandes, échantillons, examens demandés, tous services)
 * et rapports de chaque service. Chaque profil ne voit que les rapports auxquels il a droit.
 */
export function StatisticsPage() {
  const { hasRole } = useAuth();
  const [params, setParams] = useSearchParams();
  const canReception = hasRole(...RECEPTION_STATISTICS_ROLES);
  const canServices = hasRole(...STATISTICS_ROLES);
  const requested = params.get('vue') as View | null;
  const view: View = canReception && canServices ? (requested ?? 'reception') : canReception ? 'reception' : 'services';

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Rapports et statistiques"
        description={
          view === 'reception'
            ? 'Demandes enregistrées, échantillons et examens demandés, tous services confondus.'
            : 'Activité, répartition des résultats, délais et registre de chaque service, pour la gestion et la remontée des données.'
        }
      />
      {canReception && canServices && (
        <div className="mb-5 inline-flex rounded-md border border-slate-300 bg-white p-0.5" role="tablist" aria-label="Rapport">
          {(
            [
              ['reception', 'Réception (demandes, échantillons, examens)'],
              ['services', 'Par service'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={view === id}
              onClick={() => setParams({ vue: id }, { replace: true })}
              className={cn('rounded px-3 py-1.5 text-sm font-medium', view === id ? 'bg-brand-700 text-white' : 'text-slate-600 hover:bg-slate-100')}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {view === 'reception' ? <ReceptionStatisticsPage /> : <SectionStatisticsPage embedded />}
    </div>
  );
}
