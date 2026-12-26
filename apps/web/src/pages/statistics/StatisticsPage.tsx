import { useSearchParams } from 'react-router-dom';
import { RECEPTION_STATISTICS_ROLES, STATISTICS_ROLES } from '@/auth/navigation';
import { useAuth } from '@/auth/useAuth';
import { PageHeader } from '@/components/ui/PageHeader';
import { cn } from '@/lib/utils';
import { ReceptionStatisticsPage } from './ReceptionStatisticsPage';
import { ResistancePage } from './ResistancePage';
import { SectionStatisticsPage } from './SectionStatisticsPage';

type View = 'reception' | 'services' | 'resistances';

/**
 * Rapports et statistiques : activité de la réception (demandes, échantillons, examens demandés, tous services)
 * et rapports de chaque service. Chaque profil ne voit que les rapports auxquels il a droit.
 */
export function StatisticsPage() {
  const { hasRole } = useAuth();
  const [params, setParams] = useSearchParams();
  const canReception = hasRole(...RECEPTION_STATISTICS_ROLES);
  const canServices = hasRole(...STATISTICS_ROLES);
  const views: [View, string][] = [
    ...(canReception ? ([['reception', 'Réception (demandes, échantillons, examens)']] as [View, string][]) : []),
    ...(canServices ? ([['services', 'Par service'], ['resistances', 'Résistances aux antibiotiques']] as [View, string][]) : []),
  ];
  const view: View = views.find(([id]) => id === params.get('vue'))?.[0] ?? views[0]?.[0] ?? 'services';

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Rapports et statistiques"
        description={
          view === 'reception'
            ? 'Demandes enregistrées, échantillons et examens demandés, tous services confondus.'
            : view === 'resistances'
              ? 'Résistances par germe et par antibiotique, d’après les antibiogrammes validés.'
              : 'Activité, répartition des résultats, délais et registre de chaque service, pour la gestion et la remontée des données.'
        }
      />
      {views.length > 1 && (
        <div className="mb-5 inline-flex flex-wrap rounded-md border border-slate-300 bg-white p-0.5" role="tablist" aria-label="Rapport">
          {views.map(([id, label]) => (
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
      {view === 'reception' && <ReceptionStatisticsPage />}
      {view === 'services' && <SectionStatisticsPage embedded />}
      {view === 'resistances' && <ResistancePage />}
    </div>
  );
}
