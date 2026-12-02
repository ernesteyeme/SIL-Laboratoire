import { useQuery } from '@tanstack/react-query';
import { useParams, useSearchParams } from 'react-router-dom';
import { PAYMENT_METHOD_LABELS, PRESCRIBER_PAYOUT_STATUS_LABELS } from '@lims/shared';
import { commissionStatementQuery } from '@/features/prescriberCommissions';
import { formatDate, formatDateTime, formatMoney } from '@/lib/utils';
import { PrintShell } from './PrintShell';

/** Relevé de rétrocession d'un médecin (A4) : encaissements de la période, versements, solde, signatures. */
export function CommissionStatementPrintPage() {
  const { prescriberId = '' } = useParams();
  const [params] = useSearchParams();
  const from = params.get('du') ?? '';
  const to = params.get('au') ?? '';
  const { data, isLoading, error } = useQuery({ ...commissionStatementQuery(prescriberId, from, to), enabled: !!from && !!to });
  const cur = data?.lab.currency;

  return (
    <PrintShell
      pageCss="size: A4; margin: 15mm;"
      ready={!isLoading && !!data}
      error={error ?? (!from || !to ? new Error('Période manquante.') : undefined)}
      title={`Relevé de rétrocession ${data?.prescriber.fullName ?? ''}`}
    >
      {data && (
        <div className="mx-auto max-w-[180mm] bg-white p-8 text-sm text-black shadow print:p-0 print:shadow-none">
          <div className="mb-5 flex justify-between border-b border-black pb-3">
            <div>
              <p className="text-lg font-bold">{data.lab.name}</p>
              {data.lab.address && <p>{data.lab.address}</p>}
              {(data.lab.city || data.lab.phone) && <p>{[data.lab.city, data.lab.phone].filter(Boolean).join(' · ')}</p>}
            </div>
            <div className="text-right">
              <p className="text-base font-bold">RELEVÉ DE RÉTROCESSION</p>
              <p>
                Période du {formatDate(data.from)} au {formatDate(data.to)}
              </p>
              <p className="text-xs">Édité le {formatDateTime(data.generatedAt)}</p>
            </div>
          </div>

          <p className="mb-4">
            <span className="font-bold">{data.prescriber.fullName}</span>
            {[data.prescriber.specialty, data.prescriber.facility].filter(Boolean).length > 0 && ` — ${[data.prescriber.specialty, data.prescriber.facility].filter(Boolean).join(', ')}`}
          </p>

          <h2 className="mb-2 font-bold">Encaissements sur les prescriptions</h2>
          <table className="mb-5 w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-black text-left">
                <th className="py-1">Date</th>
                <th className="py-1">Reçu</th>
                <th className="py-1">Demande</th>
                <th className="py-1">Patient</th>
                <th className="py-1 pl-3 text-right">Encaissé</th>
                <th className="py-1 pl-3 text-right">Taux</th>
                <th className="py-1 pl-3 text-right">Rétrocession</th>
              </tr>
            </thead>
            <tbody>
              {data.lines.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-2 text-center">
                    Aucun encaissement sur la période.
                  </td>
                </tr>
              )}
              {data.lines.map((l) => (
                <tr key={l.paymentNumber} className="border-b border-slate-300">
                  <td className="py-1">{formatDateTime(l.receivedAt)}</td>
                  <td className="py-1 font-mono">{l.paymentNumber}</td>
                  <td className="py-1 font-mono">{l.orderNumber}</td>
                  <td className="py-1">{l.patientName}</td>
                  <td className="py-1 pl-3 text-right">{formatMoney(l.amount, cur)}</td>
                  <td className="py-1 pl-3 text-right">{Number(l.percent).toLocaleString('fr-FR')} %</td>
                  <td className="py-1 pl-3 text-right">{formatMoney(l.commission, cur)}</td>
                </tr>
              ))}
              <tr className="font-bold">
                <td colSpan={4} className="py-1">
                  Total ({data.lines.length} encaissement·s)
                </td>
                <td className="py-1 pl-3 text-right">{formatMoney(data.totals.collected, cur)}</td>
                <td />
                <td className="py-1 pl-3 text-right">{formatMoney(data.totals.commissionDue, cur)}</td>
              </tr>
            </tbody>
          </table>

          <h2 className="mb-2 font-bold">Versements couvrant la période</h2>
          <table className="mb-5 w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-black text-left">
                <th className="py-1">N°</th>
                <th className="py-1">Date</th>
                <th className="py-1">Période</th>
                <th className="py-1">Mode</th>
                <th className="py-1">Statut</th>
                <th className="py-1 pl-3 text-right">Montant</th>
              </tr>
            </thead>
            <tbody>
              {data.payouts.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-2 text-center">
                    Aucun versement.
                  </td>
                </tr>
              )}
              {data.payouts.map((p) => (
                <tr key={p.id} className={`border-b border-slate-300 ${p.status === 'CANCELLED' ? 'line-through' : ''}`}>
                  <td className="py-1 font-mono">{p.number}</td>
                  <td className="py-1">{formatDateTime(p.paidAt)}</td>
                  <td className="py-1">
                    {formatDate(p.periodStart)} – {formatDate(p.periodEnd)}
                  </td>
                  <td className="py-1">
                    {PAYMENT_METHOD_LABELS[p.method]}
                    {p.reference && ` (${p.reference})`}
                  </td>
                  <td className="py-1">{PRESCRIBER_PAYOUT_STATUS_LABELS[p.status]}</td>
                  <td className="py-1 pl-3 text-right">
                    {formatMoney(p.amount, cur)}
                    {p.currency !== cur && ` (${formatMoney(p.tenderedAmount, p.currency)})`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <table className="mb-8 ml-auto w-80">
            <tbody>
              <Row label="Rétrocession de la période" value={formatMoney(data.totals.commissionDue, cur)} />
              <Row label="Déjà versé" value={`− ${formatMoney(data.totals.paid, cur)}`} />
              <Row label="Reste à payer" value={formatMoney(data.totals.balance, cur)} bold />
              <Row label="Solde global (toutes périodes)" value={formatMoney(data.totals.overallBalance, cur)} />
            </tbody>
          </table>

          <p className="mb-8 text-xs">
            Rétrocession calculée sur les montants réellement encaissés par la caisse (paiements annulés, factures impayées et part tiers payant exclus), au taux
            en vigueur au moment de chaque paiement.
          </p>
          <div className="grid grid-cols-2 gap-8 pt-4">
            <div className="border-t border-black pt-1 text-center">Le caissier / comptable</div>
            <div className="border-t border-black pt-1 text-center">Le médecin</div>
          </div>
        </div>
      )}
    </PrintShell>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <tr className={bold ? 'font-bold' : ''}>
      <td className="py-0.5 pr-4">{label}</td>
      <td className="py-0.5 text-right">{value}</td>
    </tr>
  );
}
