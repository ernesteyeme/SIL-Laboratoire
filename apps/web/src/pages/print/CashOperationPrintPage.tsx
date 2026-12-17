import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { CASH_FLOW_DIRECTION_LABELS, PAYMENT_METHOD_LABELS } from '@lims/shared';
import { operationReceiptQuery } from '@/features/finance';
import { formatDateTime, formatMoney } from '@/lib/utils';
import { PrintTitle, useLabPrintHeader } from '@/components/print/LabPrintHeader';
import { PrintShell } from './PrintShell';

/** Bon de caisse (A5) : pièce justificative d'une dépense ou d'une entrée de fonds, à signer. */
export function CashOperationPrintPage() {
  const { id = '' } = useParams();
  const { data, isLoading, error } = useQuery(operationReceiptQuery(id));
  const o = data?.operation;
  const cur = data?.lab.currency;
  const out = o?.direction === 'OUT';
  const lab = useLabPrintHeader({ compact: true });

  return (
    <PrintShell pageCss="size: A5; margin: 10mm;" ready={!isLoading && !!data && lab.ready} error={error ?? lab.error} title={`Bon de caisse ${o?.number ?? ''}`}>
      {data && o && (
        <div className="mx-auto max-w-[128mm] bg-white p-6 text-sm text-black shadow print:p-0 print:shadow-none">
          {lab.header}
          <PrintTitle title={`${out ? 'BON DE SORTIE DE CAISSE' : 'BON D’ENTRÉE DE CAISSE'} N° ${o.number}`} date={formatDateTime(o.performedAt)} compact />
          {o.status === 'CANCELLED' && <p className="text-center font-bold">*** ANNULÉ — {o.cancellationReason} ***</p>}
          <table className="mt-4 w-full">
            <tbody>
              <Row label="Date" value={formatDateTime(o.performedAt)} />
              <Row label="Nature" value={`${CASH_FLOW_DIRECTION_LABELS[o.direction]} — ${o.category.label} (compte ${o.category.accountNumber})`} />
              <Row label={out ? 'Bénéficiaire' : 'Remettant'} value={o.counterparty} />
              <Row label="Objet" value={o.description} />
              {o.documentRef && <Row label="Pièce justificative" value={o.documentRef} />}
              <Row label="Mode" value={`${PAYMENT_METHOD_LABELS[o.method]}${o.reference ? ` — réf. ${o.reference}` : ''}`} />
              <Row label="Montant" value={formatMoney(o.tenderedAmount, o.currency)} bold />
              {o.currency !== cur && <Row label="Contre-valeur" value={`${formatMoney(o.amount, cur)} (1 USD = ${Number(o.exchangeRate).toLocaleString('fr-FR')} CDF)`} />}
              {data.entryNumber && <Row label="Écriture comptable" value={data.entryNumber} />}
            </tbody>
          </table>
          <p className="mt-3 text-xs">
            Établi par {o.performedBy ?? '—'}
            {o.cashSessionNumber && ` · session de caisse ${o.cashSessionNumber}`}
          </p>
          <div className="mt-10 grid grid-cols-3 gap-4 text-center text-xs">
            <div className="border-t border-black pt-1">Le caissier</div>
            <div className="border-t border-black pt-1">{out ? 'Le bénéficiaire' : 'Le remettant'}</div>
            <div className="border-t border-black pt-1">Visa du responsable</div>
          </div>
        </div>
      )}
    </PrintShell>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <tr className={bold ? 'font-bold' : ''}>
      <td className="py-0.5 pr-3 align-top">{label}</td>
      <td className="py-0.5 text-right">{value}</td>
    </tr>
  );
}
