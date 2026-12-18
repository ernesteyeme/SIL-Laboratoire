import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PrintTitle, useLabPrintHeader } from '@/components/print/LabPrintHeader';
import { formatDateTime, formatMoney } from '@/lib/utils';
import { PrintShell } from './PrintShell';

const MUTED = '#4b5563';
const STORAGE_PREFIX = 'lims.proforma.';

/** Contenu d'une facture proforma : un devis, sans valeur de reçu ni écriture en caisse. */
export interface ProformaData {
  createdAt: string;
  currency?: string;
  patient: { fullName: string; code: string } | null;
  facilityName: string;
  payerName: string;
  coveragePercent: number;
  lines: { code: string; name: string; amount: string }[];
  totalAmount: string;
  thirdPartyAmount: string;
  patientAmount: string;
  preparedBy: string | null;
}

/** Ouvre la page d'impression dans un nouvel onglet (données transmises par le stockage local du navigateur). */
export function openProformaPrint(data: ProformaData) {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  try {
    // Ne garder que les proformas récentes
    for (const key of Object.keys(localStorage)) if (key.startsWith(STORAGE_PREFIX)) localStorage.removeItem(key);
    localStorage.setItem(STORAGE_PREFIX + id, JSON.stringify(data));
  } catch {
    /* stockage indisponible : la page affichera une erreur */
  }
  window.open(`/impression/proforma?id=${id}`, '_blank', 'noopener');
}

function readProforma(id: string | null): ProformaData | null {
  if (!id) return null;
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + id);
    return raw ? (JSON.parse(raw) as ProformaData) : null;
  } catch {
    return null;
  }
}

/** Facture proforma au format A4, avec l'en-tête du laboratoire. */
export function ProformaPrintPage() {
  const [params] = useSearchParams();
  const data = readProforma(params.get('id'));
  const lab = useLabPrintHeader();
  const cur = data?.currency;

  return (
    <PrintShell
      pageCss="size: A4; margin: 14mm;"
      ready={!!data && lab.ready}
      error={data ? lab.error : new Error('Facture proforma introuvable : relancez l’impression depuis la nouvelle demande.')}
      title="Facture proforma"
    >
      {data && (
        <div
          className="mx-auto w-[210mm] max-w-full bg-white p-[14mm] text-black shadow print:w-full print:p-0 print:shadow-none"
          style={{ fontFamily: 'Arial, Helvetica, sans-serif', fontSize: '10pt' }}
        >
          {lab.header}
          <PrintTitle title="FACTURE PROFORMA" date={formatDateTime(data.createdAt)} />

          <div className="mt-4 grid grid-cols-[58%_42%] border border-slate-300 px-3 py-2">
            <div>
              <p style={{ fontSize: '10.5pt' }}>
                Nom du patient : <strong>{data.patient?.fullName ?? '………………………………………'}</strong>
              </p>
              {data.patient && <Kv label="Code patient :" value={data.patient.code} />}
              {data.facilityName && <Kv label="ESS :" value={data.facilityName} />}
            </div>
            <div>
              {data.payerName && <Kv label="Organisme payeur :" value={data.payerName} />}
            </div>
          </div>

          <table className="mt-5 w-full border-collapse">
            <thead>
              <tr className="border-b border-slate-300 text-left" style={{ color: MUTED, fontSize: '8.5pt' }}>
                <th className="w-10 py-1 font-bold">N°</th>
                <th className="py-1 font-bold">Examen</th>
                <th className="py-1 text-right font-bold">Montant</th>
              </tr>
            </thead>
            <tbody>
              {data.lines.map((l, i) => (
                <tr key={`${l.code}-${i}`} className="border-b border-slate-100">
                  <td className="py-1">{i + 1}</td>
                  <td className="py-1 pr-4">
                    <span className="font-mono" style={{ fontSize: '8.5pt' }}>
                      {l.code}
                    </span>{' '}
                    {l.name}
                  </td>
                  <td className="whitespace-nowrap py-1 text-right tabular-nums">{formatMoney(l.amount, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="ml-auto mt-3" style={{ width: '50%' }}>
            <Line label="Total" value={formatMoney(data.totalAmount, cur)} />
            {data.coveragePercent > 0 && (
              <Line
                label={`Pris en charge${data.payerName ? ` par ${data.payerName}` : ''} (${data.coveragePercent} %)`}
                value={`− ${formatMoney(data.thirdPartyAmount, cur)}`}
              />
            )}
            <Line label="Montant à payer par le patient" value={formatMoney(data.patientAmount, cur)} bold border />
          </div>

          <div className="mt-6 border border-slate-300 px-3 py-2" style={{ fontSize: '9pt' }}>
            <p>
              <strong>Facture proforma</strong> : document d’estimation établi avant l’enregistrement de la demande. Elle ne vaut ni reçu ni
              preuve de paiement. Les tarifs sont ceux en vigueur à la date d’émission et peuvent être révisés.
            </p>
          </div>

          <div className="mt-6 flex justify-between" style={{ fontSize: '9pt' }}>
            <p>
              Établie par : <strong>{data.preparedBy ?? '—'}</strong>
            </p>
            <p style={{ color: MUTED }}>Cachet et signature</p>
          </div>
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
