import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { PAYMENT_METHOD_LABELS, SEX_LABELS } from '@lims/shared';
import { PrintTitle, useLabPrintHeader } from '@/components/print/LabPrintHeader';
import { receiptQuery } from '@/features/billing';
import { formatDateTime, formatMoney } from '@/lib/utils';
import { PrintShell } from './PrintShell';

const MUTED = '#4b5563';

/** Reçu de paiement au format A4, avec le même en-tête que le bon de résultats. */
export function ReceiptPrintPage() {
  const { paymentId = '' } = useParams();
  const { data, isLoading, error } = useQuery(receiptQuery(paymentId));
  const lab = useLabPrintHeader();
  const cur = data?.lab.currency;

  return (
    <PrintShell
      pageCss="size: A4; margin: 14mm;"
      ready={!isLoading && !!data && lab.ready}
      error={error ?? lab.error}
      title={`Reçu ${data?.payment.number ?? ''}`}
    >
      {data && (
        <div
          className="mx-auto w-[210mm] max-w-full bg-white p-[14mm] text-black shadow print:w-full print:p-0 print:shadow-none"
          style={{ fontFamily: 'Arial, Helvetica, sans-serif', fontSize: '10pt' }}
        >
          {lab.header}
          <PrintTitle
            title="REÇU DE PAIEMENT"
            date={formatDateTime(data.payment.receivedAt)}
            subtitle={
              data.payment.cancelledAt ? (
                <p className="text-center font-bold" style={{ color: '#b91c1c', fontSize: '10pt' }}>
                  *** REÇU ANNULÉ ***
                </p>
              ) : null
            }
          />

          {/* Patient / demande : mêmes informations que sur le bon de résultats */}
          <div className="mt-4 grid grid-cols-[58%_42%] border border-slate-300 px-3 py-2">
            <div className="pr-2">
              <p style={{ fontSize: '10.5pt' }}>
                Nom du patient : <strong>{data.patientInfo.fullName}</strong>
              </p>
              <Kv label="Code patient :" value={data.patientInfo.code} />
              <Kv label="Sexe :" value={SEX_LABELS[data.patientInfo.sex]} />
              {data.patientInfo.birthDate && <Kv label="Date de naissance :" value={data.patientInfo.birthDate} />}
              <Kv label="Âge :" value={data.patientInfo.age ?? '—'} />
              {data.patientInfo.externalId && <Kv label="Réf. externe :" value={data.patientInfo.externalId} />}
            </div>
            <div>
              {data.patientInfo.sampleNumber && <Kv label="N° d’échantillon :" value={data.patientInfo.sampleNumber} />}
              {data.patientInfo.facility && <Kv label="ESS :" value={data.patientInfo.facility} />}
              <Kv label="Prescripteur :" value={data.patientInfo.prescriber ?? '—'} />
              <Kv label="Prélevé le :" value={data.patientInfo.collectedAt ?? '—'} />
              {data.patientInfo.clinicalInfo && <Kv label="Renseignements :" value={data.patientInfo.clinicalInfo} />}
              <Kv label="Reçu n° :" value={data.payment.number} />
              <Kv label="Date :" value={formatDateTime(data.payment.receivedAt)} />
            </div>
          </div>

          {/* Examens facturés */}
          <table className="mt-5 w-full border-collapse">
            <thead>
              <tr className="border-b border-slate-300 text-left" style={{ color: MUTED, fontSize: '8.5pt' }}>
                <th className="py-1 font-bold">Examen</th>
                <th className="py-1 text-right font-bold">Montant</th>
              </tr>
            </thead>
            <tbody>
              {data.invoice.lines.map((l) => (
                <tr key={l.id} className="border-b border-slate-100">
                  <td className="py-1 pr-4">{l.label}</td>
                  <td className="whitespace-nowrap py-1 text-right tabular-nums">{formatMoney(l.amount, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="ml-auto mt-3" style={{ width: '50%' }}>
            <Line label="Total" value={formatMoney(data.invoice.totalAmount, cur)} />
            {data.invoice.discountAmount !== '0.00' && <Line label="Remise" value={`− ${formatMoney(data.invoice.discountAmount, cur)}`} />}
            {data.invoice.coveragePercent > 0 && (
              <Line label={`Pris en charge (${data.invoice.coveragePercent} %)`} value={`− ${formatMoney(data.invoice.thirdPartyAmount, cur)}`} />
            )}
            <Line label="Part patient" value={formatMoney(data.invoice.patientAmount, cur)} bold border />
          </div>

          {/* Paiement */}
          <div className="mt-5 border border-slate-300 px-3 py-2">
            <p className="mb-1 font-bold" style={{ fontSize: '9pt', color: '#115e59' }}>
              PAIEMENT
            </p>
            {data.payment.currency !== cur || data.payment.changeAmount !== '0.00' ? (
              <>
                <Line label={`Remis (${PAYMENT_METHOD_LABELS[data.payment.method]})`} value={formatMoney(data.payment.tenderedAmount, data.payment.currency)} />
                <Line label="Imputé" value={formatMoney(data.payment.amount, cur)} bold />
                {data.payment.changeAmount !== '0.00' && <Line label="Monnaie rendue" value={formatMoney(data.payment.changeAmount, cur)} />}
              </>
            ) : (
              <Line label={`Ce paiement (${PAYMENT_METHOD_LABELS[data.payment.method]})`} value={formatMoney(data.payment.amount, cur)} bold />
            )}
            {data.payment.reference && <Kv label="Référence :" value={data.payment.reference} />}
            <Line label="Total payé" value={formatMoney(data.invoice.paidAmount, cur)} />
            <Line label="Reste à payer" value={formatMoney(data.invoice.balance, cur)} bold />
          </div>

          <div className="mt-6 flex justify-between" style={{ fontSize: '9pt' }}>
            <p>
              Reçu par : <strong>{data.payment.receivedBy ?? '—'}</strong>
            </p>
            <p style={{ color: MUTED }}>Session de caisse {data.payment.cashSessionNumber}</p>
          </div>
          <p className="mt-4 text-center font-bold" style={{ fontSize: '9.5pt' }}>
            Conservez ce reçu pour le retrait de vos résultats.
          </p>
          {data.lab.reportFooter && (
            <p className="mt-6 border-t border-slate-300 pt-2 text-center" style={{ color: MUTED, fontSize: '7.5pt' }}>
              {data.lab.reportFooter}
            </p>
          )}
        </div>
      )}
    </PrintShell>
  );
}

function Kv({ label, value }: { label: string; value: ReactNode }) {
  return (
    <p style={{ fontSize: '9pt' }}>
      <span style={{ color: MUTED }}>{label}</span> <strong>{value}</strong>
    </p>
  );
}

function Line({ label, value, bold, border }: { label: string; value: string; bold?: boolean; border?: boolean }) {
  return (
    <div className={`flex justify-between py-0.5 ${bold ? 'font-bold' : ''} ${border ? 'mt-1 border-t border-black pt-1' : ''}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}
