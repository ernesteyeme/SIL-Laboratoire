import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Printer } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ROLE_LABELS,
  TRAINING_AUTHORIZATION_STATUS_LABELS,
  TRAINING_LESSON_STATUS_LABELS,
  TRAINING_MANAGE_ROLES,
  type TrainingAuthorizationStatus,
  type TrainingLessonDto,
  type TrainingLessonStatus,
} from '@lims/shared';
import { useAuth } from '@/auth/useAuth';
import { Alert, Badge, LoadingBlock } from '@/components/ui/feedback';
import { Card, PageHeader } from '@/components/ui/PageHeader';
import { myTrainingQuery } from '@/features/training';
import { cn, errorMessage, formatDate } from '@/lib/utils';
import { LessonView } from './LessonView';
import { StaffTab } from './StaffTab';

const LESSON_TONES: Record<TrainingLessonStatus, 'neutral' | 'success' | 'warning' | 'danger'> = { TODO: 'neutral', FAILED: 'danger', PASSED: 'success', RENEW: 'warning' };
export const AUTHORIZATION_TONES: Record<TrainingAuthorizationStatus, 'neutral' | 'success' | 'warning' | 'danger'> = {
  NONE: 'neutral',
  VALID: 'success',
  EXPIRED: 'warning',
  REVOKED: 'danger',
  ROLE_CHANGED: 'warning',
};

/** Formation : leçons et quiz du métier ; suivi du personnel et habilitations pour l'administrateur et la qualité. */
export function TrainingPage() {
  const { hasRole } = useAuth();
  const [params, setParams] = useSearchParams();
  const canManage = hasRole(...TRAINING_MANAGE_ROLES);
  const staff = canManage && params.get('onglet') === 'personnel';
  const { data, isLoading, error } = useQuery(myTrainingQuery);
  const lesson = data?.lessons.find((l) => l.id === params.get('lecon'));

  if (lesson && !staff) return <LessonView key={lesson.id} lesson={lesson} onBack={() => setParams({})} />;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Formation" description="Les leçons de votre métier, un quiz pour chacune, puis une habilitation après un exercice pratique observé." />
      {canManage && (
        <div className="mb-4 flex gap-1 border-b border-slate-200" role="tablist">
          {[
            { id: '', label: 'Mes leçons', active: !staff },
            { id: 'personnel', label: 'Suivi du personnel', active: staff },
          ].map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={t.active}
              onClick={() => setParams(t.id ? { onglet: t.id } : {})}
              className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-medium', t.active ? 'border-brand-700 text-brand-800' : 'border-transparent text-slate-500 hover:text-slate-700')}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}
      {staff ? (
        <StaffTab />
      ) : (
        <>
          {isLoading && <LoadingBlock />}
          {error && <Alert tone="error">{errorMessage(error)}</Alert>}
          {data && (
            <>
              <Card className="mb-6 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="font-medium text-slate-900">
                    {data.passed} leçon{data.passed > 1 ? 's' : ''} réussie{data.passed > 1 ? 's' : ''} sur {data.required}
                  </p>
                  <Badge tone={AUTHORIZATION_TONES[data.authorizationStatus]}>{TRAINING_AUTHORIZATION_STATUS_LABELS[data.authorizationStatus]}</Badge>
                </div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                  <div className="h-full bg-brand-700" style={{ width: `${data.required ? (data.passed / data.required) * 100 : 0}%` }} />
                </div>
                <p className="mt-3 text-sm text-slate-600">
                  {data.authorizationStatus === 'VALID' && data.authorization
                    ? `Habilitation valable jusqu’au ${formatDate(data.authorization.expiresAt)}, délivrée par ${data.authorization.grantedBy}.`
                    : data.passed === data.required
                      ? 'Toutes vos leçons sont réussies. Faites l’exercice pratique devant un formateur, qui délivrera votre habilitation.'
                      : 'Lisez chaque leçon, puis répondez au quiz : il faut 4 bonnes réponses sur 5.'}
                </p>
                {data.authorizationStatus === 'VALID' && data.authorization && (
                  <Link to={`/impression/habilitation/${data.authorization.id}`} target="_blank" className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-brand-800 hover:underline">
                    <Printer className="size-4" aria-hidden /> Imprimer l’attestation
                  </Link>
                )}
              </Card>
              <LessonList lessons={data.lessons.filter((l) => l.required)} onOpen={(id) => setParams({ lecon: id })} />
              {data.lessons.some((l) => !l.required) && (
                <>
                  <h2 className="mb-3 mt-8 text-base font-semibold text-slate-900">Leçons des autres métiers</h2>
                  <LessonList lessons={data.lessons.filter((l) => !l.required)} onOpen={(id) => setParams({ lecon: id })} />
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

function LessonList({ lessons, onOpen }: { lessons: TrainingLessonDto[]; onOpen: (id: string) => void }) {
  return (
    <Card className="divide-y divide-slate-100">
      {lessons.map((l) => (
        <button key={l.id} onClick={() => onOpen(l.id)} className="flex w-full items-center gap-4 px-5 py-4 text-left hover:bg-slate-50">
          <div className="min-w-0 flex-1">
            <p className="font-medium text-slate-900">{l.title}</p>
            <p className="text-sm text-slate-500">
              {l.minutes} min · {l.roles ? l.roles.map((r) => ROLE_LABELS[r]).join(', ') : 'Tout le personnel'}
              {l.lastScore && ` · dernier quiz : ${l.lastScore.score}/${l.lastScore.total}`}
              {l.status === 'PASSED' && l.validUntil && ` · valable jusqu’au ${formatDate(l.validUntil)}`}
            </p>
          </div>
          <Badge tone={LESSON_TONES[l.status]}>{TRAINING_LESSON_STATUS_LABELS[l.status]}</Badge>
          <ChevronRight className="size-4 shrink-0 text-slate-400" aria-hidden />
        </button>
      ))}
    </Card>
  );
}
