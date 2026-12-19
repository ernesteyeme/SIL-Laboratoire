import { ScrollText } from 'lucide-react';
import { Fragment, useState } from 'react';
import { AUDIT_ACTION_LABELS, AUDIT_ENTITY_LABELS, type AuditEntity } from '@lims/shared';
import { Alert, Badge, EmptyState, LoadingBlock } from '@/components/ui/feedback';
import { Card } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { usePayrollAudit } from '@/features/payroll';
import { errorMessage, formatDateTime } from '@/lib/utils';
import { AuditDetail } from '@/pages/audit/AuditPage';
import { Td, Th } from './common';

/** Traces de la paie dans la piste d'audit : qui, quand, quoi, avec l'état avant et après. */
export function JournalTab() {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const log = usePayrollAudit(page);
  if (log.isLoading) return <LoadingBlock />;
  if (log.isError) return <Alert tone="error">{errorMessage(log.error)}</Alert>;
  const data = log.data!;
  return (
    <Card>
      {data.items.length === 0 ? (
        <EmptyState icon={ScrollText} title="Aucune opération de paie enregistrée" />
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50">
              <tr>
                <Th>Date</Th>
                <Th>Utilisateur</Th>
                <Th>Opération</Th>
                <Th>Motif</Th>
                <Th />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.items.map((row) => (
                <Fragment key={row.id}>
                  <tr>
                    <Td className="whitespace-nowrap">{formatDateTime(row.occurredAt)}</Td>
                    <Td>{row.actorUsername ?? '—'}</Td>
                    <Td>
                      <Badge tone={row.action === 'CREATE' ? 'success' : row.action === 'DELETE' ? 'danger' : 'info'}>{AUDIT_ACTION_LABELS[row.action]}</Badge>{' '}
                      {AUDIT_ENTITY_LABELS[row.entity as AuditEntity]}
                    </Td>
                    <Td>{row.reason}</Td>
                    <Td right>
                      <button type="button" className="text-brand-700 hover:underline" aria-expanded={open === row.id} onClick={() => setOpen(open === row.id ? null : row.id)}>
                        {open === row.id ? 'Masquer' : 'Détail'}
                      </button>
                    </Td>
                  </tr>
                  {open === row.id && (
                    <tr className="bg-slate-50">
                      <td colSpan={5} className="px-4 py-3">
                        <AuditDetail row={row} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={data.page} totalPages={data.totalPages} total={data.total} onChange={setPage} />
    </Card>
  );
}
