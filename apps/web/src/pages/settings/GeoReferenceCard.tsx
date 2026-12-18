import { useQuery } from '@tanstack/react-query';
import { FileUp, MapPinned, TriangleAlert, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { GEO_IMPORT_MODE_LABELS, GEO_IMPORT_MODES, reasonSchema, type GeoImportMode, type GeoImportReportDto } from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { TextAreaField } from '@/components/ui/Field';
import { Alert, LoadingBlock } from '@/components/ui/feedback';
import { Card } from '@/components/ui/PageHeader';
import { fileToBase64 } from '@/features/catalog';
import { geoSummaryQuery, useGeoImportApply, useGeoImportPreview } from '@/features/geo';
import { cn, errorMessage } from '@/lib/utils';

const MAX_BYTES = 3 * 1024 * 1024;
const nf = (n: number) => new Intl.NumberFormat('fr-FR').format(n);

/**
 * Référentiel des zones de santé et des ESS, par province : état actuel et import d'un export DHIS2
 * (.xlsx ou .csv à trois colonnes : Province, Zone de santé, ESS). Vérification avant import.
 */
export function GeoReferenceCard() {
  const summary = useQuery(geoSummaryQuery);
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; content: string } | null>(null);
  const [mode, setMode] = useState<GeoImportMode>('merge');
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [report, setReport] = useState<GeoImportReportDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const preview = useGeoImportPreview();
  const apply = useGeoImportApply();

  const check = async (f: { name: string; content: string }, m: GeoImportMode) => {
    setError(null);
    setReport(null);
    try {
      setReport(await preview.mutateAsync({ filename: f.name, contentBase64: f.content, mode: m }));
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const choose = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    setReport(null);
    if (!/\.(xlsx|csv)$/i.test(f.name)) {
      setError(
        /\.xls$/i.test(f.name)
          ? 'Le format .xls (Excel 97-2003) n’est pas accepté : ouvrez le fichier dans Excel ou LibreOffice et enregistrez-le au format « Classeur Excel (.xlsx) ».'
          : 'Format accepté : classeur .xlsx ou fichier .csv.',
      );
      return;
    }
    if (f.size > MAX_BYTES) {
      setError('Fichier trop volumineux (3 Mo au plus).');
      return;
    }
    const next = { name: f.name, content: await fileToBase64(f) };
    setFile(next);
    await check(next, mode);
  };

  const doImport = async () => {
    if (!file) return;
    const parsed = reasonSchema.safeParse(reason);
    if (!parsed.success) {
      setReasonError(parsed.error.issues[0]?.message);
      return;
    }
    setReasonError(undefined);
    setError(null);
    try {
      setReport(await apply.mutateAsync({ filename: file.name, contentBase64: file.content, mode, reason: parsed.data }));
      setFile(null);
      setReason('');
      if (inputRef.current) inputRef.current.value = '';
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const s = summary.data;
  return (
    <Card className="p-6">
      <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-500">
        <MapPinned className="size-4" aria-hidden /> Zones de santé et ESS
      </h2>
      <p className="mb-4 text-sm text-slate-500">
        Listes proposées dans la fiche patient : la province donne ses zones de santé, la zone donne ses ESS (avec « Autre » pour un ESS non
        listé). Importez l’export DHIS2 (colonnes Province, Zone de santé, ESS) au format .xlsx ou .csv.
      </p>

      {summary.isLoading ? (
        <LoadingBlock />
      ) : summary.isError ? (
        <Alert tone="error">{errorMessage(summary.error)}</Alert>
      ) : s && s.zones === 0 ? (
        <Alert tone="warning" className="mb-4">
          Aucun référentiel importé : la fiche patient ne propose pas encore de zones de santé.
        </Alert>
      ) : (
        s && (
          <details className="mb-4 rounded-md border border-slate-200">
            <summary className="cursor-pointer px-4 py-2 text-sm text-slate-700">
              <strong>{nf(s.zones)}</strong> zones de santé et <strong>{nf(s.facilities)}</strong> ESS dans{' '}
              {s.provinces.filter((p) => p.zones > 0).length} / {s.provinces.length} provinces
            </summary>
            <table className="min-w-full border-t border-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-2">Province</th>
                  <th className="px-4 py-2 text-right">Zones de santé</th>
                  <th className="px-4 py-2 text-right">ESS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {s.provinces.map((p) => (
                  <tr key={p.province} className={cn(p.zones === 0 && 'text-slate-400')}>
                    <td className="px-4 py-1.5">{p.province}</td>
                    <td className="px-4 py-1.5 text-right tabular-nums">{nf(p.zones)}</td>
                    <td className="px-4 py-1.5 text-right tabular-nums">{nf(p.facilities)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )
      )}

      <fieldset className="mb-3 space-y-1.5">
        <legend className="mb-1 text-sm font-medium text-slate-700">Mode d’import</legend>
        {GEO_IMPORT_MODES.map((m) => (
          <label key={m} className="flex items-start gap-2 text-sm text-slate-700">
            <input
              type="radio"
              name="geo-mode"
              className="mt-0.5"
              checked={mode === m}
              onChange={() => {
                setMode(m);
                if (file) void check(file, m);
              }}
            />
            {GEO_IMPORT_MODE_LABELS[m]}
          </label>
        ))}
      </fieldset>

      <input ref={inputRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => void choose(e.target.files?.[0])} />
      <Button variant="secondary" icon={FileUp} loading={preview.isPending} onClick={() => inputRef.current?.click()}>
        {file ? `Changer de fichier (${file.name})` : 'Choisir le fichier (.xlsx ou .csv)'}
      </Button>

      {error && (
        <Alert tone="error" className="mt-4">
          {error}
        </Alert>
      )}

      {report && (
        <div className="mt-4 space-y-3">
          <Alert tone={report.applied ? 'success' : 'info'}>
            <span>
              <span>
                {report.applied ? 'Import effectué : ' : 'Vérification : '}
                {nf(report.rows)} lignes lues, {nf(report.valid)} retenues ({nf(report.duplicates)} doublons, {nf(report.rejectedCount)} écartées) ·{' '}
                {report.provinces.length} provinces. {report.applied ? 'Ajouté' : 'À ajouter'} : {nf(report.zonesAdded)} zones de santé et{' '}
                {nf(report.facilitiesAdded)} ESS
                {report.zonesRemoved > 0 &&
                  ` · ${report.applied ? 'supprimé' : 'à supprimer'} : ${nf(report.zonesRemoved)} zones et ${nf(report.facilitiesRemoved)} ESS de l’ancien référentiel`}
                .
              </span>
            </span>
          </Alert>
          {report.rejectedCount > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <p className="mb-1 flex items-center gap-1 font-medium">
                <TriangleAlert className="size-4" /> {nf(report.rejectedCount)} ligne(s) écartée(s)
                {report.rejectedCount > report.rejected.length && ` (les ${report.rejected.length} premières)`} :
              </p>
              <ul className="max-h-40 list-disc overflow-y-auto pl-5">
                {report.rejected.map((r) => (
                  <li key={r.line}>
                    Ligne {r.line} : {r.reason}
                    {r.value && ` (« ${r.value} »)`}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!report.applied && file && report.valid > 0 && (
            <div className="space-y-3">
              <TextAreaField
                label="Motif de l’import"
                required
                rows={2}
                placeholder="Ex. : liste DHIS2 2025 transmise par la DPS"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                error={reasonError}
              />
              <Button icon={Upload} loading={apply.isPending} onClick={() => void doImport()}>
                {mode === 'replace' ? 'Remplacer le référentiel' : 'Importer'}
              </Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
