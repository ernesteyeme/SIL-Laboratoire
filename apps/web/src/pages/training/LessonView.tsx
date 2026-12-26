import { ArrowLeft, CheckCircle2, XCircle } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { TrainingAttemptResultDto, TrainingLessonDto } from '@lims/shared';
import { NAV_ITEMS, canAccess } from '@/auth/navigation';
import { useAuth } from '@/auth/useAuth';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/feedback';
import { Card, PageHeader } from '@/components/ui/PageHeader';
import { useTrainingAttempt } from '@/features/training';
import { cn, errorMessage } from '@/lib/utils';

/** Une leçon : le cours, l'exercice pratique, puis le quiz corrigé par le serveur. */
export function LessonView({ lesson, onBack }: { lesson: TrainingLessonDto; onBack: () => void }) {
  const { user } = useAuth();
  const attempt = useTrainingAttempt();
  const [answers, setAnswers] = useState<(number | null)[]>(lesson.quiz.map(() => null));
  const [result, setResult] = useState<TrainingAttemptResultDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const target = NAV_ITEMS.find((i) => i.to === lesson.link?.to);
  const canOpen = !!user && !!target && canAccess(target, user.roles, user.modules ?? null);

  useEffect(() => {
    topRef.current?.scrollIntoView();
  }, []);
  useEffect(() => {
    if (result) resultRef.current?.scrollIntoView({ block: 'center' });
  }, [result]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const missing = answers.findIndex((a) => a === null);
    if (missing >= 0) {
      setError(`Répondez à la question ${missing + 1}.`);
      return;
    }
    try {
      setResult(await attempt.mutateAsync({ lessonId: lesson.id, answers: answers as number[] }));
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const retry = () => {
    setAnswers(lesson.quiz.map(() => null));
    setResult(null);
    topRef.current?.scrollIntoView();
  };

  return (
    <div ref={topRef} className="mx-auto max-w-3xl scroll-mt-24">
      <button onClick={onBack} className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-800 hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> Toutes les leçons
      </button>
      <PageHeader title={lesson.title} description={`${lesson.minutes} minutes, quiz compris`} />
      <Card className="space-y-6 p-6">
        {lesson.steps.map((s, i) => (
          <section key={s.title}>
            <h2 className="mb-2 font-semibold text-slate-900">
              {i + 1}. {s.title}
            </h2>
            <ul className="list-disc space-y-1.5 pl-5 text-slate-700">
              {s.items.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </section>
        ))}
        <Alert tone="warning" title="À retenir">
          {lesson.warning}
        </Alert>
        <section>
          <h2 className="mb-1 font-semibold text-slate-900">Exercice pratique</h2>
          <p className="text-slate-700">{lesson.practice}</p>
          <p className="mt-1 text-sm text-slate-500">À faire sur le serveur d’essai, avec des patients fictifs.</p>
          {lesson.link && canOpen && (
            <Link to={lesson.link.to} className="mt-2 inline-block text-sm font-medium text-brand-800 hover:underline">
              {lesson.link.label}
            </Link>
          )}
        </section>
      </Card>

      <h2 className="mb-3 mt-8 text-lg font-semibold text-slate-900">Quiz</h2>
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        {lesson.quiz.map((q, i) => {
          const c = result?.corrections[i];
          return (
            <Card key={q.question} className="p-5">
              <fieldset disabled={!!result}>
                <legend className="font-medium text-slate-900">
                  {i + 1}. {q.question}
                </legend>
                <div className="mt-3 space-y-1">
                  {q.options.map((o, k) => (
                    <label key={o} className={cn('flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-slate-700', !result && 'hover:bg-slate-50', c?.answer === k && 'bg-emerald-50 font-medium')}>
                      <input type="radio" name={`q${i}`} checked={answers[i] === k} onChange={() => setAnswers(answers.map((a, j) => (j === i ? k : a)))} className="mt-1 accent-brand-700" />
                      {o}
                    </label>
                  ))}
                </div>
              </fieldset>
              {c && (
                <p className={cn('mt-3 flex items-start gap-2 text-sm', c.correct ? 'text-emerald-800' : 'text-red-700')}>
                  {c.correct ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> : <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />}
                  <span>
                    {c.correct ? 'Bonne réponse.' : 'Réponse fausse.'} {c.why ?? (!c.correct && 'Relisez la leçon avant de recommencer.')}
                  </span>
                </p>
              )}
            </Card>
          );
        })}
        {error && <Alert tone="error">{error}</Alert>}
        {result ? (
          <div ref={resultRef}>
            <Alert tone={result.passed ? 'success' : 'error'} title={`${result.score} bonne${result.score > 1 ? 's' : ''} réponse${result.score > 1 ? 's' : ''} sur ${result.total}`}>
              {result.passed ? 'Leçon réussie.' : 'Il faut 4 bonnes réponses sur 5. Relisez la leçon, puis recommencez.'}
            </Alert>
            <div className="mt-4 flex gap-2">
              {!result.passed && <Button onClick={retry}>Relire et recommencer</Button>}
              <Button variant={result.passed ? 'primary' : 'secondary'} onClick={onBack}>
                Retour aux leçons
              </Button>
            </div>
          </div>
        ) : (
          <Button type="submit" loading={attempt.isPending}>
            Valider le quiz
          </Button>
        )}
      </form>
    </div>
  );
}
