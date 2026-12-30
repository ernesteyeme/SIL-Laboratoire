import { CheckCircle2, Download, FileSpreadsheet, FileUp, ShieldCheck, TriangleAlert, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { CATALOG_IMPORT_MODE_LABELS, CATALOG_IMPORT_MODES, reasonSchema, type CatalogImportMode, type CatalogImportReportDto } from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { TextAreaField } from '@/components/ui/Field';
import { Alert } from '@/components/ui/feedback';
import { Card } from '@/components/ui/PageHeader';
import { downloadCatalogTemplate, fileToBase64, useCatalogImportApply, useCatalogImportPreview } from '@/features/catalog';
import { cn, errorMessage } from '@/lib/utils';

const MAX_BYTES = 3 * 1024 * 1024;

/** Import / export en masse du catalogue : modèle Excel, vérification du fichier, import tout ou rien. */
export function CatalogImportTab() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; content: string } | null>(null);
  const [mode, setMode] = useState<CatalogImportMode>('create');
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [report, setReport] = useState<CatalogImportReportDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<'empty' | 'full' | null>(null);
  const preview = useCatalogImportPreview();
  const apply = useCatalogImportApply();

  const download = async (prefill: boolean) => {
    setDownloading(prefill ? 'full' : 'empty');
    setError(null);
    try {
      await downloadCatalogTemplate(prefill);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setDownloading(null);
    }
  };

  const pick = async (f: File | undefined) => {
    setReport(null);
    setError(null);
    if (!f) return;
    if (!/\.xlsx$/i.test(f.name)) {
      setError('Choisissez un classeur Excel au format .xlsx.');
      return;
    }
    if (f.size > MAX_BYTES) {
      setError('Fichier trop volumineux (3 Mo au plus).');
      return;
    }
    setFile({ name: f.name, content: await fileToBase64(f) });
  };

  const check = async (nextMode = mode) => {
    if (!file) return;
    setError(null);
    try {
      setReport(await preview.mutateAsync({ filename: file.name, contentBase64: file.content, mode: nextMode }));
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const run = async () => {
    if (!file || !report) return;
    const parsed = reasonSchema.safeParse(reason);
    if (!parsed.success) {
      setReasonError(parsed.error.issues[0]?.message);
      return;
    }
    setReasonError(undefined);
    setError(null);
    try {
      const r = await apply.mutateAsync({ filename: file.name, contentBase64: file.content, mode, reason: parsed.data });
      setReport(r);
      if (r.applied) {
        setFile(null);
        setReason('');
        if (inputRef.current) inputRef.current.value = '';
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const nothing =
    report &&
    report.counts.sections.created + report.counts.sections.updated + report.counts.sampleTypes.created + report.counts.sampleTypes.updated +
      report.counts.exams.created + report.counts.exams.updated + report.counts.parameters.created + report.counts.parameters.updated + report.counts.ranges.created +
      report.counts.panels.created + report.counts.panels.updated + report.counts.antibiotics.created + report.counts.antibiotics.updated ===
      0;

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <h2 className="flex items-center gap-2 font-semibold text-slate-900">
          <FileSpreadsheet className="size-5 text-brand-700" aria-hidden /> 1. Préparer le fichier
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Le classeur comporte une feuille par niveau : Sections, Échantillons, Examens, Paramètres, Valeurs de référence (par sexe et tranche d’âge),
          Bilans, Antibiotiques. Les éléments sont reliés par leurs codes. La feuille « Notice » explique chaque colonne.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" icon={Download} loading={downloading === 'empty'} onClick={() => void download(false)}>
            Modèle vide
          </Button>
          <Button variant="secondary" icon={Download} loading={downloading === 'full'} onClick={() => void download(true)}>
            Exporter le catalogue actuel
          </Button>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          L’export du catalogue actuel peut être complété ou corrigé puis réimporté en mode « Ajouter et mettre à jour ».
        </p>
      </Card>

      <Card className="p-5">
        <h2 className="flex items-center gap-2 font-semibold text-slate-900">
          <FileUp className="size-5 text-brand-700" aria-hidden /> 2. Vérifier le fichier
        </h2>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input ref={inputRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="text-sm" onChange={(e) => void pick(e.target.files?.[0])} />
        </div>
        <fieldset className="mt-4 space-y-2">
          <legend className="text-sm font-medium text-slate-700">Mode d’import</legend>
          {CATALOG_IMPORT_MODES.map((m) => (
            <label key={m} className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                className="mt-0.5 accent-brand-700"
                checked={mode === m}
                onChange={() => {
                  setMode(m);
                  if (report) void check(m);
                }}
              />
              {CATALOG_IMPORT_MODE_LABELS[m]}
            </label>
          ))}
        </fieldset>
        <Button className="mt-4" icon={ShieldCheck} disabled={!file} loading={preview.isPending} onClick={() => void check()}>
          Vérifier le fichier
        </Button>
        {error && (
          <Alert tone="error" className="mt-3">
            {error}
          </Alert>
        )}
      </Card>

      {report && <ReportView report={report} />}

      {report && !report.applied && report.errors.length === 0 && !nothing && (
        <Card className="p-5">
          <h2 className="flex items-center gap-2 font-semibold text-slate-900">
            <Upload className="size-5 text-brand-700" aria-hidden /> 3. Importer
          </h2>
          <p className="mt-1 text-sm text-slate-600">L’import est tout ou rien. Chaque élément créé ou modifié est tracé dans la piste d’audit avec ce motif.</p>
          <TextAreaField
            label="Motif de l’import"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            error={reasonError}
            placeholder="Ex. Catalogue 2027 validé par le biologiste responsable le …"
            containerClassName="mt-3"
          />
          <Button className="mt-3" icon={Upload} loading={apply.isPending} onClick={() => void run()}>
            Importer dans le catalogue
          </Button>
        </Card>
      )}
    </div>
  );
}

function ReportView({ report }: { report: CatalogImportReportDto }) {
  const rows: [string, { created: number; updated: number; unchanged: number }][] = [
    ['Sections', report.counts.sections],
    ['Types d’échantillon', report.counts.sampleTypes],
    ['Examens', report.counts.exams],
    ['Paramètres', report.counts.parameters],
    ['Bilans', report.counts.panels],
    ['Antibiotiques', report.counts.antibiotics],
  ];
  return (
    <Card className="space-y-4 p-5">
      {report.applied ? (
        <Alert tone="success" title="Import terminé">
          Le fichier « {report.filename} » a été importé dans le catalogue.
        </Alert>
      ) : report.errors.length > 0 ? (
        <Alert tone="error" title={`${report.errors.length} erreur(s) : rien n’a été importé`}>
          Corrigez le fichier aux lignes indiquées puis vérifiez-le de nouveau.
        </Alert>
      ) : (
        <Alert tone="info" title="Fichier valide">
          Voici ce que l’import va faire. Rien n’est encore enregistré.
        </Alert>
      )}

      <table className="min-w-full text-sm">
        <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th className="py-1 pr-4">Élément</th>
            <th className="py-1 pr-4 text-right">{report.applied ? 'Créés' : 'À créer'}</th>
            <th className="py-1 pr-4 text-right">{report.applied ? 'Mis à jour' : 'À mettre à jour'}</th>
            <th className="py-1 text-right">Inchangés</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 tabular-nums">
          {rows.map(([label, c]) => (
            <tr key={label}>
              <td className="py-1 pr-4">{label}</td>
              <td className="py-1 pr-4 text-right">{c.created}</td>
              <td className="py-1 pr-4 text-right">{c.updated}</td>
              <td className="py-1 text-right text-slate-500">{c.unchanged}</td>
            </tr>
          ))}
          <tr>
            <td className="py-1 pr-4">Valeurs de référence</td>
            <td className="py-1 pr-4 text-right">{report.counts.ranges.created}</td>
            <td className="py-1 pr-4 text-right" colSpan={2}>
              {report.counts.ranges.replaced > 0 ? `${report.counts.ranges.replaced} ancienne(s) remplacée(s)` : '—'}
            </td>
          </tr>
        </tbody>
      </table>
      {report.inactiveExams.length > 0 && (
        <p className="text-xs text-slate-600">
          Examens inactifs après l’import (à compléter puis activer depuis leur fiche) : {report.inactiveExams.join(', ')}.
        </p>
      )}

      {report.errors.length > 0 && <IssueTable title="Erreurs" tone="error" issues={report.errors} />}
      {report.warnings.length > 0 && <IssueTable title="Avertissements" tone="warning" issues={report.warnings} />}
      {report.errors.length === 0 && report.warnings.length === 0 && (
        <p className="flex items-center gap-1 text-sm text-emerald-700">
          <CheckCircle2 className="size-4" aria-hidden /> Aucune erreur ni avertissement.
        </p>
      )}
    </Card>
  );
}

function IssueTable({ title, tone, issues }: { title: string; tone: 'error' | 'warning'; issues: CatalogImportReportDto['errors'] }) {
  return (
    <div>
      <h3 className={cn('mb-1 flex items-center gap-1 text-sm font-semibold', tone === 'error' ? 'text-red-700' : 'text-amber-700')}>
        <TriangleAlert className="size-4" aria-hidden /> {title} ({issues.length})
      </h3>
      <div className="max-h-80 overflow-y-auto rounded-md border border-slate-200">
        <table className="min-w-full text-sm">
          <thead className="sticky top-0 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-1.5">Feuille</th>
              <th className="px-3 py-1.5 text-right">Ligne</th>
              <th className="px-3 py-1.5">Colonne</th>
              <th className="px-3 py-1.5">Message</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {issues.map((i, k) => (
              <tr key={k}>
                <td className="whitespace-nowrap px-3 py-1.5">{i.sheet}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{i.row || '—'}</td>
                <td className="whitespace-nowrap px-3 py-1.5 text-slate-600">{i.column ?? ''}</td>
                <td className="px-3 py-1.5">{i.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
