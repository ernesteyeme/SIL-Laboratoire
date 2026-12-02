import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, FilePlus2, Plus, Search, Trash2, Undo2 } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { JOURNAL_CODES, JOURNAL_LABELS, fromCents, manualEntrySchema, toCents, todayIso, type JournalCode, type JournalEntryDto } from '@lims/shared';
import { ACCOUNTING_WRITE_ROLES } from '@/auth/navigation';
import { useAuth } from '@/auth/useAuth';
import { Button } from '@/components/ui/Button';
import { SelectField, TextField } from '@/components/ui/Field';
import { Alert, Badge, EmptyState, LoadingBlock } from '@/components/ui/feedback';
import { IconAction } from '@/components/ui/IconAction';
import { Modal } from '@/components/ui/Modal';
import { Card } from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { ReasonModal } from '@/components/ui/ReasonModal';
import { accountsQuery, useCreateEntry, useEntries, useReverseEntry, type EntriesFilter } from '@/features/finance';
import { cn, errorMessage, formatDate, zodFieldErrors } from '@/lib/utils';
import { monthStart } from './ReportPanel';

const NUMBER = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amount = (v: string) => (Number(v) ? NUMBER.format(Number(v)) : '');

export function EntriesTab() {
  const { hasRole } = useAuth();
  const canWrite = hasRole(...ACCOUNTING_WRITE_ROLES);
  const today = todayIso();
  const [filter, setFilter] = useState<EntriesFilter>({ page: 1, pageSize: 25, from: monthStart(today), to: today });
  const [q, setQ] = useState('');
  const list = useEntries(filter);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [reverseId, setReverseId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const reverse = useReverseEntry();

  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="space-y-4">
      {notice && <Alert tone="success">{notice}</Alert>}
      <Card className="p-4">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setFilter({ ...filter, q: q.trim() || undefined, page: 1 });
          }}
        >
          <TextField label="Du" type="date" value={filter.from ?? ''} onChange={(e) => setFilter({ ...filter, from: e.target.value || undefined, page: 1 })} containerClassName="w-40" />
          <TextField label="Au" type="date" value={filter.to ?? ''} onChange={(e) => setFilter({ ...filter, to: e.target.value || undefined, page: 1 })} containerClassName="w-40" />
          <SelectField label="Journal" value={filter.journalCode ?? ''} onChange={(e) => setFilter({ ...filter, journalCode: e.target.value || undefined, page: 1 })} containerClassName="w-56">
            <option value="">Tous</option>
            {JOURNAL_CODES.map((j) => (
              <option key={j} value={j}>
                {j} — {JOURNAL_LABELS[j]}
              </option>
            ))}
          </SelectField>
          <TextField label="N°, libellé ou pièce" value={q} onChange={(e) => setQ(e.target.value)} containerClassName="w-56" />
          <Button type="submit" variant="secondary" icon={Search}>
            Rechercher
          </Button>
          {canWrite && (
            <Button className="ml-auto" icon={FilePlus2} onClick={() => setCreating(true)}>
              Nouvelle écriture
            </Button>
          )}
        </form>
      </Card>

      {list.isError ? (
        <Alert tone="error">{errorMessage(list.error)}</Alert>
      ) : !list.data ? (
        <LoadingBlock />
      ) : list.data.items.length === 0 ? (
        <Card>
          <EmptyState icon={FilePlus2} title="Aucune écriture sur ces critères" />
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="w-8 px-2 py-2" />
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">N°</th>
                <th className="px-3 py-2">Libellé</th>
                <th className="px-3 py-2">Origine</th>
                <th className="px-3 py-2 text-right">Montant</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.data.items.map((e) => (
                <Fragment key={e.id}>
                  <tr className="cursor-pointer hover:bg-slate-50" onClick={() => toggle(e.id)}>
                    <td className="px-2 py-2 text-slate-400">{open.has(e.id) ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</td>
                    <td className="whitespace-nowrap px-3 py-2">{formatDate(e.entryDate)}</td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{e.number}</td>
                    <td className="px-3 py-2">
                      {e.label}
                      {e.reference && <span className="text-xs text-slate-500"> · pièce {e.reference}</span>}
                      {e.reversedBy && (
                        <span className="ml-2">
                          <Badge tone="danger">contre-passée ({e.reversedBy.number})</Badge>
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-600">
                      {e.sourceLabel}
                      <p>{e.createdBy ?? ''}</p>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{amount(e.totalDebit)}</td>
                    <td className="px-3 py-2 text-right" onClick={(ev) => ev.stopPropagation()}>
                      {canWrite && !e.sourceType && !e.reversedBy && <IconAction label="Contre-passer l’écriture" icon={Undo2} onClick={() => setReverseId(e.id)} />}
                    </td>
                  </tr>
                  {open.has(e.id) && <EntryLines entry={e} />}
                </Fragment>
              ))}
            </tbody>
          </table>
          {list.data.totalPages > 1 && <Pagination page={filter.page} totalPages={list.data.totalPages} total={list.data.total} onChange={(page) => setFilter({ ...filter, page })} />}
        </Card>
      )}

      <EntryModal open={creating} onClose={() => setCreating(false)} onSaved={(e) => setNotice(`Écriture ${e.number} enregistrée.`)} />
      <ReasonModal
        open={!!reverseId}
        title="Contre-passer l’écriture"
        description="Une écriture inverse, datée d’aujourd’hui, annule l’effet de l’écriture d’origine. Les deux restent dans les journaux."
        confirmLabel="Contre-passer"
        onClose={() => setReverseId(null)}
        onConfirm={async (reason) => {
          const e = await reverse.mutateAsync({ id: reverseId!, reason });
          setNotice(`Contre-passation ${e.number} enregistrée.`);
        }}
      />
    </div>
  );
}

function EntryLines({ entry }: { entry: JournalEntryDto }) {
  return (
    <tr className="bg-slate-50/60">
      <td />
      <td colSpan={6} className="px-3 pb-3 pt-1">
        <table className="min-w-full text-xs">
          <thead className="text-left text-slate-500">
            <tr>
              <th className="py-1 pr-3">Compte</th>
              <th className="py-1 pr-3">Libellé</th>
              <th className="py-1 pr-3 text-right">Débit</th>
              <th className="py-1 text-right">Crédit</th>
            </tr>
          </thead>
          <tbody>
            {entry.lines.map((l) => (
              <tr key={l.lineNo}>
                <td className="py-0.5 pr-3 font-mono">{l.account.number}</td>
                <td className="py-0.5 pr-3">
                  {l.account.label}
                  {l.label && <span className="text-slate-500"> — {l.label}</span>}
                  {l.currency && <span className="text-slate-500"> ({NUMBER.format(Number(l.foreignAmount))} {l.currency})</span>}
                </td>
                <td className="py-0.5 pr-3 text-right tabular-nums">{amount(l.debit)}</td>
                <td className="py-0.5 text-right tabular-nums">{amount(l.credit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {entry.reversalOf && <p className="mt-1 text-xs text-slate-500">Contre-passation de {entry.reversalOf.number}.</p>}
      </td>
    </tr>
  );
}

interface LineDraft {
  accountId: string;
  label: string;
  debit: string;
  credit: string;
}
const emptyLine = (): LineDraft => ({ accountId: '', label: '', debit: '', credit: '' });
const safeCents = (v: string) => {
  try {
    return v.trim() ? toCents(v) : 0;
  } catch {
    return 0;
  }
};

function EntryModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (e: JournalEntryDto) => void }) {
  const accounts = useQuery({ ...accountsQuery, enabled: open });
  const create = useCreateEntry();
  const [journal, setJournal] = useState<JournalCode>('OD');
  const [date, setDate] = useState(todayIso());
  const [label, setLabel] = useState('');
  const [reference, setReference] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([emptyLine(), emptyLine()]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setJournal('OD');
      setDate(todayIso());
      setLabel('');
      setReference('');
      setLines([emptyLine(), emptyLine()]);
      setErrors({});
      setFormError(null);
    }
  }, [open]);

  const debit = lines.reduce((s, l) => s + safeCents(l.debit), 0);
  const credit = lines.reduce((s, l) => s + safeCents(l.credit), 0);
  const gap = debit - credit;
  const setLine = (i: number, patch: Partial<LineDraft>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const parsed = manualEntrySchema.safeParse({
      journalCode: journal,
      entryDate: date,
      label,
      reference: reference || null,
      lines: lines.filter((l) => l.accountId || l.debit || l.credit).map((l) => ({ ...l, label: l.label || null })),
    });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    try {
      const saved = await create.mutateAsync(parsed.data);
      onSaved(saved);
      onClose();
    } catch (err) {
      setFormError(errorMessage(err));
    }
  };

  const active = (accounts.data ?? []).filter((a) => a.isActive);
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Nouvelle écriture manuelle"
      description="Salaires, frais bancaires, amortissements, à-nouveaux (capital, immobilisations de départ)… L’écriture doit être équilibrée ; elle ne pourra plus être modifiée, seulement contre-passée."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="entry-form" loading={create.isPending} disabled={gap !== 0 || debit === 0}>
            Enregistrer
          </Button>
        </>
      }
    >
      <form id="entry-form" onSubmit={submit} noValidate className="space-y-4">
        {formError && <Alert tone="error">{formError}</Alert>}
        <div className="grid gap-3 sm:grid-cols-3">
          <SelectField label="Journal" value={journal} onChange={(e) => setJournal(e.target.value as JournalCode)}>
            {JOURNAL_CODES.map((j) => (
              <option key={j} value={j}>
                {j} — {JOURNAL_LABELS[j]}
              </option>
            ))}
          </SelectField>
          <TextField label="Date" type="date" required value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} error={errors.entryDate} />
          <TextField label="Pièce" value={reference} onChange={(e) => setReference(e.target.value)} />
        </div>
        <TextField label="Libellé" required value={label} onChange={(e) => setLabel(e.target.value)} error={errors.label} />
        <div className="space-y-2">
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_7rem_7rem_2rem] items-start gap-2">
              <select
                aria-label={`Compte ligne ${i + 1}`}
                value={l.accountId}
                onChange={(e) => setLine(i, { accountId: e.target.value })}
                className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm"
              >
                <option value="">— Compte —</option>
                {active.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.number} {a.label}
                  </option>
                ))}
              </select>
              <input aria-label="Libellé de ligne" placeholder="Libellé (facultatif)" value={l.label} onChange={(e) => setLine(i, { label: e.target.value })} className="h-9 rounded-md border border-slate-300 px-2 text-sm" />
              <input
                aria-label="Débit"
                placeholder="Débit"
                inputMode="decimal"
                value={l.debit}
                onChange={(e) => setLine(i, { debit: e.target.value, credit: e.target.value ? '' : l.credit })}
                className="h-9 rounded-md border border-slate-300 px-2 text-right text-sm tabular-nums"
              />
              <input
                aria-label="Crédit"
                placeholder="Crédit"
                inputMode="decimal"
                value={l.credit}
                onChange={(e) => setLine(i, { credit: e.target.value, debit: e.target.value ? '' : l.debit })}
                className="h-9 rounded-md border border-slate-300 px-2 text-right text-sm tabular-nums"
              />
              <IconAction label="Retirer la ligne" icon={Trash2} disabled={lines.length <= 2} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} />
            </div>
          ))}
          <div className="flex items-center justify-between">
            <Button size="sm" variant="ghost" icon={Plus} onClick={() => setLines((ls) => [...ls, emptyLine()])}>
              Ajouter une ligne
            </Button>
            <p className={cn('text-sm tabular-nums', gap === 0 && debit > 0 ? 'text-emerald-700' : 'text-amber-700')}>
              Débit {NUMBER.format(debit / 100)} · Crédit {NUMBER.format(credit / 100)}
              {gap !== 0 && ` · écart ${fromCents(gap)}`}
            </p>
          </div>
          {errors.lines && <p className="text-xs text-red-600">{errors.lines}</p>}
        </div>
      </form>
    </Modal>
  );
}
