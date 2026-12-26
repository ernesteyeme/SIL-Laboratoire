import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { RESULT_FLAG_LABELS, RESULT_FLAG_MARKS, type WorklistItemDto } from '@lims/shared';
import { PriorityBadge } from '@/components/labels';
import { Button } from '@/components/ui/Button';
import { Alert, Badge, LoadingBlock } from '@/components/ui/feedback';
import { Modal } from '@/components/ui/Modal';
import { BULK_VALIDATION_MAX, bulkValidationQuery, invalidateResults, validateItem, type WorklistFilter } from '@/features/results';
import { cn, errorMessage } from '@/lib/utils';
import { FormStatusBadge } from './ComplementaryFormPanel';

interface Props {
  open: boolean;
  /** Filtres de la paillasse (service, recherche) : seuls les examens affichés par ces filtres sont proposés. */
  filter: Pick<WorklistFilter, 'sectionId' | 'q'>;
  onClose: () => void;
  onDone: (message: string) => void;
}

/**
 * Validation groupée : la liste montre les valeurs avant de valider. Chaque examen est validé séparément, avec les
 * mêmes contrôles que la validation à l'unité (service, CIQ) ; un refus n'arrête pas les autres.
 */
export function BulkValidateModal({ open, filter, onClose, onDone }: Props) {
  const qc = useQueryClient();
  const list = useQuery({ ...bulkValidationQuery(filter), enabled: open });
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [failures, setFailures] = useState<Record<string, string>>({});
  const [validated, setValidated] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const running = progress !== null;
  const cancelled = useRef(false);

  useEffect(() => {
    if (!open) return;
    setExcluded(new Set());
    setFailures({});
    setValidated(new Set());
  }, [open]);
  // Page quittée pendant la validation : l'examen en cours se termine, les suivants ne sont pas validés.
  useEffect(() => {
    cancelled.current = false;
    return () => {
      cancelled.current = true;
    };
  }, []);

  const items = (list.data?.items ?? []).filter((i) => !validated.has(i.orderItemId));
  const chosen = items.filter((i) => !excluded.has(i.orderItemId));
  const criticalCount = chosen.filter((i) => i.hasCritical).length;
  const failureCount = Object.keys(failures).length;
  const remaining = (list.data?.total ?? 0) - (list.data?.items.length ?? 0);
  const plural = (n: number) => `${n} examen${n > 1 ? 's' : ''}`;

  const toggle = (id: string) =>
    setExcluded((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const close = () => {
    if (!running) onClose();
  };

  const run = async () => {
    const batch = chosen;
    const ok = new Set<string>();
    const failed: Record<string, string> = {};
    setFailures({});
    setProgress({ done: 0, total: batch.length });
    // Un par un : le compte rendu est archivé quand le dernier examen d'une demande est validé.
    for (const [index, item] of batch.entries()) {
      if (cancelled.current) break;
      try {
        await validateItem(item.orderItemId);
        ok.add(item.orderItemId);
      } catch (error) {
        failed[item.orderItemId] = errorMessage(error);
      }
      setProgress({ done: index + 1, total: batch.length });
    }
    invalidateResults(qc);
    if (cancelled.current) return;
    setProgress(null);
    if (ok.size > 0) onDone(`${plural(ok.size)} validé${ok.size > 1 ? 's' : ''}.`);
    if (Object.keys(failed).length === 0) return onClose();
    setValidated((s) => new Set([...s, ...ok]));
    setFailures(failed);
  };

  return (
    <Modal
      open={open}
      onClose={close}
      size="lg"
      title="Valider tous les résultats"
      description="Vérifiez les valeurs, décochez les examens à ne pas valider, puis confirmez."
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={running}>
            {failureCount > 0 ? 'Fermer' : 'Annuler'}
          </Button>
          <Button icon={CheckCheck} loading={running} disabled={chosen.length === 0 || list.isFetching} onClick={() => void run()}>
            {progress ? `Validation ${progress.done}/${progress.total}…` : `Valider ${plural(chosen.length)}`}
          </Button>
        </>
      }
    >
      {list.isError ? (
        <Alert tone="error">{errorMessage(list.error)}</Alert>
      ) : !list.data || (list.isFetching && !running && failureCount === 0) ? (
        <LoadingBlock />
      ) : items.length === 0 ? (
        <Alert tone="info">Aucun résultat à valider.</Alert>
      ) : (
        <div className="space-y-3">
          {failureCount > 0 && <Alert tone="error">{plural(failureCount)} non validé{failureCount > 1 ? 's' : ''} : le motif est indiqué sous chacun.</Alert>}
          {criticalCount > 0 && (
            <Alert tone="warning">
              {plural(criticalCount)} sélectionné{criticalCount > 1 ? 's' : ''} avec une valeur critique dont la communication n’est pas tracée : vérifiez-{criticalCount > 1 ? 'les' : 'le'} avant de valider.
            </Alert>
          )}
          {remaining > 0 && (
            <Alert tone="info">
              Les {BULK_VALIDATION_MAX} premiers examens sont affichés ; {remaining} de plus seront proposés ensuite.
            </Alert>
          )}
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              className="accent-brand-700"
              checked={chosen.length === items.length}
              disabled={running}
              onChange={(e) => setExcluded(e.target.checked ? new Set() : new Set(items.map((i) => i.orderItemId)))}
            />
            Tout sélectionner ({chosen.length}/{items.length})
          </label>
          <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
            {items.map((i) => (
              <Row key={i.orderItemId} item={i} checked={!excluded.has(i.orderItemId)} disabled={running} failure={failures[i.orderItemId]} onToggle={() => toggle(i.orderItemId)} />
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}

function Row({ item, checked, disabled, failure, onToggle }: { item: WorklistItemDto; checked: boolean; disabled: boolean; failure?: string; onToggle: () => void }) {
  return (
    <li>
      <label className={cn('flex items-start gap-3 p-3 text-sm', disabled ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-slate-50', failure && 'bg-red-50/60')}>
        <input type="checkbox" className="mt-1 accent-brand-700" checked={checked} disabled={disabled} onChange={onToggle} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-slate-900">{item.examName}</span>
            <PriorityBadge priority={item.priority} />
            {item.hasCritical && <Badge tone="danger">Critique à communiquer</Badge>}
            {item.formStatus && item.formStatus !== 'COMPLETE' && <FormStatusBadge status={item.formStatus} />}
            {item.hasReservation && <Badge tone="warning">Sous réserve</Badge>}
          </span>
          <span className="block text-xs text-slate-500">
            {item.patient.fullName} · {item.patient.code} · échantillon <span className="font-mono">{item.sampleNumber}</span>
          </span>
          <span className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5">
            {item.results.map((r) => {
              const abnormal = r.flag !== null && r.flag !== 'NORMAL';
              return (
                <span key={r.id} className="text-slate-600">
                  {r.parameterName} :{' '}
                  <span className={abnormal ? 'font-semibold text-red-700' : 'text-slate-900'} title={r.flag ? RESULT_FLAG_LABELS[r.flag] : undefined}>
                    {r.displayValue}
                    {r.unit && ` ${r.unit}`}
                    {abnormal && ` ${RESULT_FLAG_MARKS[r.flag!]}`}
                  </span>
                </span>
              );
            })}
          </span>
          {item.antibiogram.map((line) => (
            <span key={line} className="mt-0.5 block text-slate-900">
              Antibiogramme : {line}
            </span>
          ))}
          {failure && <span className="mt-1 block text-xs font-medium text-red-700">{failure}</span>}
        </span>
      </label>
    </li>
  );
}
