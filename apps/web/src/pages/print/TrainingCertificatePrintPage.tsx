import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { ROLE_LABELS } from '@lims/shared';
import { PrintTitle, useLabPrintHeader } from '@/components/print/LabPrintHeader';
import { trainingAuthorizationQuery } from '@/features/training';
import { formatDate } from '@/lib/utils';
import { PrintShell } from './PrintShell';

/** Attestation de formation et d'habilitation (A4), à signer par le formateur et l'agent. */
export function TrainingCertificatePrintPage() {
  const { id = '' } = useParams();
  const { data, isLoading, error } = useQuery(trainingAuthorizationQuery(id));
  const lab = useLabPrintHeader();

  return (
    <PrintShell pageCss="size: A4; margin: 15mm;" ready={!isLoading && !!data && lab.ready} error={error ?? lab.error} title={`Attestation ${data?.user.fullName ?? ''}`}>
      {data && (
        <div className="mx-auto max-w-[180mm] bg-white p-10 text-black shadow print:p-0 print:shadow-none">
          {lab.header}
          <PrintTitle title="ATTESTATION DE FORMATION ET D’HABILITATION" date={formatDate(data.grantedAt)} />
          {data.revokedAt && <p className="mt-2 text-center font-bold">*** RETIRÉE le {formatDate(data.revokedAt)} — {data.revokeReason} ***</p>}
          <p className="mt-8">
            Le laboratoire atteste que <strong>{data.user.fullName}</strong> (compte {data.user.username}) a suivi la formation à SmartLIS et réussi le quiz de chaque leçon de son métier.
          </p>
          <table className="mt-6 w-full text-sm">
            <tbody>
              {(
                [
                  ['Habilitation', data.roles.map((r) => ROLE_LABELS[r]).join(', ')],
                  ['Services', data.sections.join(', ') || 'Sans restriction de service'],
                  ['Exercice pratique observé', data.note],
                  ['Valable du', `${formatDate(data.grantedAt)} au ${formatDate(data.expiresAt)}`],
                  ['Formateur', data.grantedBy],
                ] as const
              ).map(([k, v]) => (
                <tr key={k} className="border-b border-slate-300 align-top">
                  <td className="w-52 py-2 pr-4 text-slate-600">{k}</td>
                  <td className="py-2 font-medium">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2 className="mt-6 font-semibold">Leçons réussies</h2>
          <ul className="mt-2 list-disc pl-5 text-sm">
            {data.lessons.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          <div className="mt-20 grid grid-cols-3 gap-8 text-center text-xs">
            {['L’agent', 'Le formateur', 'La direction (cachet)'].map((s) => (
              <div key={s} className="border-t border-black pt-1">
                {s}
              </div>
            ))}
          </div>
        </div>
      )}
    </PrintShell>
  );
}
