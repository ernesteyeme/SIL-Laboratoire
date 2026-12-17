import type { ReactNode } from 'react';
import { CheckCircle2, TriangleAlert } from 'lucide-react';
import type { ReportCell, ReportColumn, ReportDocumentDto, ReportKpi, ReportRow } from '@lims/shared';
import { cn, formatDate, formatDateTime, formatMoney } from '@/lib/utils';
import { PrintTitle } from '@/components/print/LabPrintHeader';

const NUMBER = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function formatCell(col: ReportColumn, value: ReportCell): string {
  if (value === null || value === undefined || value === '') return '';
  switch (col.kind) {
    case 'money':
      return NUMBER.format(Number(value));
    case 'percent':
      return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(Number(value))} %`;
    case 'int':
      return new Intl.NumberFormat('fr-FR').format(Number(value));
    case 'date':
      return formatDate(String(value));
    case 'datetime':
      return formatDateTime(String(value));
    default:
      return String(value);
  }
}

const numeric = (c: ReportColumn) => c.kind === 'money' || c.kind === 'int' || c.kind === 'percent';

const ROW_STYLE: Record<NonNullable<ReportRow['style']>, string> = {
  normal: '',
  heading: 'bg-slate-50 font-semibold text-slate-800 print:bg-slate-100',
  subtotal: 'bg-slate-50/70 font-semibold print:bg-slate-50',
  total: 'border-t-2 border-slate-300 bg-slate-100 font-bold print:border-black',
  muted: 'text-slate-500',
  cancelled: 'text-slate-400 line-through',
};

function kpiValue(k: ReportKpi, currency: string): string {
  if (k.kind === 'money') return formatMoney(k.value, k.currency ?? currency);
  if (k.kind === 'percent') return `${k.value} %`;
  if (k.kind === 'int') return new Intl.NumberFormat('fr-FR').format(Number(k.value));
  return k.value;
}

const TONE: Record<NonNullable<ReportKpi['tone']>, string> = {
  neutral: 'text-slate-900',
  positive: 'text-emerald-700',
  negative: 'text-red-700',
  warning: 'text-amber-700',
};

/**
 * Rendu d'un rapport (même document que l'export Excel) : indicateurs, contrôles de cohérence, tableaux.
 * `print` : présentation compacte pour l'impression A4.
 */
export function ReportDocumentView({ doc, print = false, header }: { doc: ReportDocumentDto; print?: boolean; header?: ReactNode }) {
  return (
    <div className={cn('space-y-5', print && 'space-y-4 text-[9.5pt]')}>
      {print && header && (
        <div>
          {header}
          <PrintTitle
            title={doc.title.toUpperCase()}
            date={formatDateTime(doc.generatedAt)}
            subtitle={
              <p className="text-center text-xs">
                {doc.subtitle ? `${doc.subtitle} · ` : ''}montants en {doc.currency}
              </p>
            }
          />
        </div>
      )}
      {print && !header && (
        <div className="flex justify-between border-b border-black pb-2">
          <div>
            <p className="text-base font-bold">{doc.lab.name}</p>
            {doc.lab.address && <p className="text-xs">{[doc.lab.address, doc.lab.city, doc.lab.phone].filter(Boolean).join(' · ')}</p>}
          </div>
          <div className="text-right">
            <p className="text-base font-bold uppercase">{doc.title}</p>
            {doc.subtitle && <p className="text-xs">{doc.subtitle}</p>}
            <p className="text-xs">Édité le {formatDateTime(doc.generatedAt)} · montants en {doc.currency}</p>
          </div>
        </div>
      )}

      {doc.kpis.length > 0 && (
        <div className={cn('grid gap-3', doc.kpis.length >= 4 ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3', print && 'grid-cols-4 gap-2')}>
          {doc.kpis.map((k) => (
            <div key={k.label} className={cn('rounded-lg border border-slate-200 bg-white p-3', print && 'rounded-none border-black p-1.5')}>
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{k.label}</p>
              <p className={cn('mt-0.5 text-lg font-semibold tabular-nums', TONE[k.tone ?? 'neutral'], print && 'text-sm text-black')}>{kpiValue(k, doc.currency)}</p>
              {k.hint && <p className="text-xs text-slate-500">{k.hint}</p>}
            </div>
          ))}
        </div>
      )}

      {doc.checks.length > 0 && (
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
          {doc.checks.map((c) => (
            <span key={c.label} className={cn('inline-flex items-center gap-1', c.ok ? 'text-emerald-700' : 'font-medium text-red-700')}>
              {c.ok ? <CheckCircle2 className="size-3.5" aria-hidden /> : <TriangleAlert className="size-3.5" aria-hidden />}
              {c.label}
              {c.detail && ` — ${c.detail}`}
            </span>
          ))}
        </div>
      )}

      {doc.sections.map((section, i) => (
        <section key={i} className={cn(!print && 'rounded-lg border border-slate-200 bg-white shadow-xs', 'break-inside-avoid-page')}>
          {section.title && <h3 className={cn('px-3 pt-3 text-sm font-semibold text-slate-900', print && 'px-0 pt-1')}>{section.title}</h3>}
          <div className={cn(!print && 'overflow-x-auto')}>
            <table className={cn('min-w-full text-sm', print && 'text-[8.5pt]')}>
              <thead>
                <tr className={cn('border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500', print && 'border-black text-black')}>
                  {section.columns.map((c) => (
                    <th key={c.key} className={cn('px-3 py-2 font-medium', numeric(c) && 'text-right', print && 'px-1 py-1')}>
                      {c.label}
                      {c.kind === 'money' && c.currency && c.currency !== doc.currency ? ` (${c.currency})` : ''}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {section.rows.length === 0 && (
                  <tr>
                    <td colSpan={section.columns.length} className="px-3 py-4 text-center text-slate-500">
                      {section.emptyText ?? 'Aucune donnée.'}
                    </td>
                  </tr>
                )}
                {section.rows.map((row, r) => (
                  <tr key={r} className={ROW_STYLE[row.style ?? 'normal']}>
                    {section.columns.map((c) => (
                      <td key={c.key} className={cn('px-3 py-1.5 align-top', numeric(c) && 'whitespace-nowrap text-right tabular-nums', print && 'px-1 py-0.5')}>
                        {formatCell(c, row.cells[c.key] ?? null)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {section.note && <p className={cn('px-3 pb-3 pt-1 text-xs text-slate-500', print && 'px-0')}>{section.note}</p>}
        </section>
      ))}

      {doc.footnote && <p className="text-xs text-slate-500">{doc.footnote}</p>}

      {print && doc.signatures.length > 0 && (
        <div className="grid gap-8 pt-8" style={{ gridTemplateColumns: `repeat(${doc.signatures.length}, minmax(0, 1fr))` }}>
          {doc.signatures.map((s) => (
            <div key={s} className="border-t border-black pt-1 text-center text-xs">
              {s}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
