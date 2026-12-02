import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { PAYMENT_METHOD_LABELS } from '@lims/shared';
import { payoutReceiptQuery } from '@/features/prescriberCommissions';
import { formatDate, formatDateTime, formatMoney } from '@/lib/utils';
import { PrintShell } from './PrintShell';

/** Reçu de versement de rétrocession (A5), signé par le médecin et l'agent de caisse. */
export function PrescriberPayoutPrintPage() {
  const { payoutId = '' } = useParams();
  const { data, isLoading, error } = useQuery(payoutReceiptQuery(payoutId));
  const cur = data?.lab.currency;
  const p = data?.payout;

  return (
    <PrintShell pageCss="size: A5; margin: 10mm;" ready={!isLoading && !!data} error={error} title={`Reçu de rétrocession ${p?.number ?? ''}`}>
      {data && p && (
        <div className="mx-auto max-w-[128mm] bg-white p-6 text-sm text-black shadow print:p-0 print:shadow-none">
          <div className="mb-4 border-b border-black pb-2 text-center">
            <p className="text-base font-bold">{data.lab.name}</p>
            {data.lab.address && <p className="text-xs">{data.lab.address}</p>}
            {(data.lab.city || data.lab.phone) && <p className="text-xs">{[data.lab.city, data.lab.phone].filter(Boolean).join(' · ')}</p>}
          </div>
          <p className="text-center font-bold">REÇU DE RÉTROCESSION N° {p.number}</p>
          {p.status === 'CANCELLED' && <p className="text-center font-bold">*** ANNULÉ — {p.cancellationReason} ***</p>}
          <table className="mt-4 w-full">
            <tbody>
              <Row label="Bénéficiaire" value={p.prescriber.fullName} />
              <Row label="Date du versement" value={formatDateTime(p.paidAt)} />
              <Row label="Période couverte" value={`du ${formatDate(p.periodStart)} au ${formatDate(p.periodEnd)}`} />
              <Row label="Mode de paiement" value={`${PAYMENT_METHOD_LABELS[p.method]}${p.reference ? ` — réf. ${p.reference}` : ''}`} />
              <Row label="Montant remis" value={formatMoney(p.tenderedAmount, p.currency)} bold />
              {p.currency !== cur && (
                <Row label="Contre-valeur" value={`${formatMoney(p.amount, cur)} (1 USD = ${Number(p.exchangeRate).toLocaleString('fr-FR')} CDF)`} />
              )}
              {p.note && <Row label="Note" value={p.note} />}
            </tbody>
          </table>
          <table className="mt-4 w-full border-t border-black">
            <tbody>
              <Row label="Rétrocession due sur la période" value={formatMoney(data.period.commissionDue, cur)} />
              <Row label="Total versé sur la période" value={formatMoney(data.period.paid, cur)} />
              <Row label="Reste à payer" value={formatMoney(data.period.balance, cur)} bold />
            </tbody>
          </table>
          <p className="mt-3 text-xs">
            Agent : {p.paidBy ?? '—'}
            {p.cashSessionNumber && ` · session de caisse ${p.cashSessionNumber}`}
          </p>
          <div className="mt-10 grid grid-cols-2 gap-6">
            <div className="border-t border-black pt-1 text-center text-xs">L’agent de caisse</div>
            <div className="border-t border-black pt-1 text-center text-xs">Le médecin (pour acquit)</div>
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
