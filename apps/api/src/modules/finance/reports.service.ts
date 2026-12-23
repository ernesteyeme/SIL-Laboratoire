import { Injectable } from '@nestjs/common';
import {
  convertCents,
  ENTRY_SOURCE_LABELS,
  fromCents,
  JOURNAL_LABELS,
  PAYMENT_METHOD_LABELS,
  REPORT_LABELS,
  secondaryCurrencyFor,
  SYSTEM_ACCOUNTS,
  toCents,
  type EntrySourceType,
  type JournalCode,
  type PaymentMethod,
  type ReportCode,
  type ReportColumn,
  type ReportDocumentDto,
  type ReportKpi,
  type ReportQuery,
  type ReportRow,
  type ReportSection,
} from '@lims/shared';
import type { LabSettings } from '../../generated/prisma/client';
import { LabContextService } from '../../core/common/lab-context.service';
import { addDaysIso, zonedPeriod } from '../../core/common/time';
import { BusinessRuleError } from '../../core/errors/domain.exception';
import { FinanceRepository, type AccountBalanceRow, type ReportConversion } from './finance.repository';

const c = (v: string | null | undefined) => toCents(v ?? '0');
const m = (cents: number) => fromCents(cents);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const pct = (part: number, whole: number) => (whole === 0 ? null : fromCents(Math.round((part * 10000) / whole)));
const variation = (cur: number, prev: number) => (prev === 0 ? null : fromCents(Math.round(((cur - prev) * 10000) / Math.abs(prev))));
const sourceLabel = (s: string | null) => ENTRY_SOURCE_LABELS[(s ?? 'MANUAL') as EntrySourceType | 'MANUAL'] ?? s ?? '';

/** Période précédente de même durée, juste avant [from ; to]. */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  return { from: addDaysIso(from, -days), to: addDaysIso(from, -1) };
}

/** Solde net (débit − crédit, centimes) d'un compte : ouverture, mouvements, clôture. */
interface Bal {
  number: string;
  label: string;
  class: number;
  openD: number;
  openC: number;
  movD: number;
  movC: number;
}
const toBal = (r: AccountBalanceRow): Bal => ({
  number: r.number,
  label: r.label,
  class: Number(r.class),
  openD: c(r.open_debit),
  openC: c(r.open_credit),
  movD: c(r.debit),
  movC: c(r.credit),
});
const closing = (b: Bal) => b.openD + b.movD - b.openC - b.movC;
const opening = (b: Bal) => b.openD - b.openC;

/** Devise de présentation d'un rapport. `conversion` null : devise de base, montants tels que comptabilisés. */
interface Presentation {
  currency: string;
  conversion: ReportConversion | null;
}

/** Solde dans la devise du rapport : montants détenus dans cette devise, plus le reste converti au taux de clôture. */
export function positionCents(held: string, base: string, baseCurrency: string, target: string, cdfPerUsd: string): number {
  const rest = c(base);
  return c(held) + Math.sign(rest) * convertCents(Math.abs(rest), baseCurrency, target, cdfPerUsd);
}

const frDay = (d: string) => d.split('-').reverse().join('/');
const rateText = (rate: { date: string; cdfPerUsd: string }) =>
  `1 USD = ${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 4 }).format(Number(rate.cdfPerUsd))} CDF, taux du ${frDay(rate.date)}`;

/** Grand livre et balance cumulent des mouvements convertis chacun à son taux. */
const BALANCE_RATE_NOTE = 'Les soldes cumulent des mouvements convertis chacun à son taux : pour la trésorerie, se reporter au bilan ou au journal de caisse.';

interface Rubric {
  key: string;
  label: string;
  prefixes: string[];
  group: 'EXPL' | 'FIN' | 'HAO' | 'TAX';
}

/** Compte de résultat SYSCOHADA (présentation simplifiée). Un compte va à la rubrique dont le préfixe est le plus long. */
const PRODUCT_RUBRICS: Rubric[] = [
  { key: 'P70', label: 'Chiffre d’affaires (prestations d’analyses, ventes)', prefixes: ['70'], group: 'EXPL' },
  { key: 'P71', label: 'Subventions d’exploitation', prefixes: ['71'], group: 'EXPL' },
  { key: 'P75', label: 'Autres produits', prefixes: ['72', '73', '75'], group: 'EXPL' },
  { key: 'P78', label: 'Reprises de provisions, transferts de charges', prefixes: ['78', '79'], group: 'EXPL' },
  { key: 'P77', label: 'Revenus financiers et assimilés', prefixes: ['77'], group: 'FIN' },
  { key: 'P8', label: 'Produits hors activités ordinaires (HAO)', prefixes: ['82', '84', '86', '88'], group: 'HAO' },
];
const CHARGE_RUBRICS: Rubric[] = [
  { key: 'C601', label: 'Achats de marchandises', prefixes: ['601'], group: 'EXPL' },
  { key: 'C602', label: 'Achats de matières et fournitures (réactifs, consommables, énergie)', prefixes: ['602', '604', '605', '608'], group: 'EXPL' },
  { key: 'C603', label: 'Variation de stocks', prefixes: ['603'], group: 'EXPL' },
  { key: 'C61', label: 'Transports', prefixes: ['61'], group: 'EXPL' },
  { key: 'C62', label: 'Services extérieurs', prefixes: ['62', '63'], group: 'EXPL' },
  { key: 'C6322', label: 'Rétrocessions aux prescripteurs', prefixes: [SYSTEM_ACCOUNTS.COMMISSION_EXPENSE], group: 'EXPL' },
  { key: 'C64', label: 'Impôts et taxes', prefixes: ['64'], group: 'EXPL' },
  { key: 'C65', label: 'Autres charges', prefixes: ['65'], group: 'EXPL' },
  { key: 'C66', label: 'Charges de personnel', prefixes: ['66'], group: 'EXPL' },
  { key: 'C68', label: 'Dotations aux amortissements et provisions', prefixes: ['68', '69'], group: 'EXPL' },
  { key: 'C67', label: 'Frais financiers et charges assimilées', prefixes: ['67'], group: 'FIN' },
  { key: 'C8', label: 'Charges hors activités ordinaires (HAO)', prefixes: ['81', '83', '85'], group: 'HAO' },
  { key: 'C89', label: 'Participation des travailleurs, impôts sur le résultat', prefixes: ['87', '89'], group: 'TAX' },
];

function rubricOf(number: string, rubrics: Rubric[], fallback: string): string {
  let best: { key: string; len: number } | null = null;
  for (const r of rubrics) for (const p of r.prefixes) if (number.startsWith(p) && (!best || p.length > best.len)) best = { key: r.key, len: p.length };
  return best?.key ?? fallback;
}
const isProduct = (b: Bal) => b.class === 7 || (b.class === 8 && ['82', '84', '86', '88'].some((p) => b.number.startsWith(p)));
const isCharge = (b: Bal) => b.class === 6 || (b.class === 8 && !isProduct(b));

@Injectable()
export class ReportsService {
  constructor(
    private readonly repo: FinanceRepository,
    private readonly lab: LabContextService,
  ) {}

  async build(code: ReportCode, q: ReportQuery): Promise<ReportDocumentDto> {
    const s = await this.lab.settings();
    if (code === 'cash-journal') return this.cashJournal(s, q);
    const p = await this.presentation(s, q);
    const doc = await this.statement(code, s, q, p);
    if (!secondaryCurrencyFor(s.currency, s.secondaryCurrencyEnabled)) return doc;
    const note = p.conversion
      ? `Présentation en ${p.currency} d’une comptabilité tenue en ${s.currency}. Chaque opération est convertie au taux de son jour ; une opération réglée en ${p.currency} garde son montant exact.`
      : null;
    return { ...doc, title: `${doc.title} — ${p.currency}`, footnote: [doc.footnote, note].filter(Boolean).join(' ') || undefined };
  }

  /** Devise demandée : devise de base ou, si la caisse est bi-devise, devise secondaire (exige au moins un taux saisi). */
  private async presentation(s: LabSettings, q: ReportQuery): Promise<Presentation> {
    const currency = q.currency ?? s.currency;
    if (currency === s.currency) return { currency, conversion: null };
    if (currency !== secondaryCurrencyFor(s.currency, s.secondaryCurrencyEnabled)) throw new BusinessRuleError('CURRENCY_NOT_ACCEPTED', `Pas de rapport en ${currency}.`);
    await this.closingRate(q.to);
    return { currency, conversion: { base: s.currency, target: currency, timezone: s.timezone } };
  }

  private async closingRate(date: string): Promise<{ date: string; cdfPerUsd: string }> {
    const rate = await this.repo.rateAt(date);
    if (!rate) throw new BusinessRuleError('NO_EXCHANGE_RATE', 'Aucun taux de change saisi : enregistrez le taux du jour pour afficher ce rapport dans l’autre devise.');
    return rate;
  }

  /** Soldes par compte à une date, dans la devise de présentation (taux de clôture). */
  private async positions(v: ReportConversion, to: string) {
    const [rows, rate] = await Promise.all([this.repo.accountPositions(to, v.target), this.closingRate(to)]);
    return { rate, amounts: new Map(rows.map((r) => [r.number, positionCents(r.held, r.base, v.base, v.target, rate.cdfPerUsd)])), rows: new Map(rows.map((r) => [r.number, r])) };
  }

  private statement(code: Exclude<ReportCode, 'cash-journal'>, s: LabSettings, q: ReportQuery, p: Presentation): Promise<ReportDocumentDto> {
    switch (code) {
      case 'financial-report':
        return this.financialReport(s, q, p);
      case 'general-journal':
        return this.generalJournal(s, q, p);
      case 'general-ledger':
        return this.generalLedger(s, q, p);
      case 'trial-balance':
        return this.trialBalance(s, q, p);
      case 'income-statement':
        return this.incomeStatement(s, q, p);
      case 'balance-sheet':
        return this.balanceSheet(s, q, p);
    }
  }

  private doc(s: LabSettings, code: ReportCode, q: ReportQuery, part: Partial<ReportDocumentDto> & { sections: ReportSection[] }): ReportDocumentDto {
    return {
      code,
      title: REPORT_LABELS[code],
      lab: { name: s.name, address: s.address, city: s.city, phone: s.phone },
      from: q.from,
      to: q.to,
      currency: s.currency,
      generatedAt: new Date().toISOString(),
      kpis: [],
      checks: [],
      signatures: ['Le comptable', 'Le responsable du laboratoire'],
      ...part,
    };
  }

  // =====================================================================================
  // Journal de caisse
  // =====================================================================================

  private async cashJournal(s: LabSettings, q: ReportQuery): Promise<ReportDocumentDto> {
    const base = s.currency;
    const secondary = secondaryCurrencyFor(base, s.secondaryCurrencyEnabled);
    const currency = q.currency ?? base;
    if (currency !== base && currency !== secondary) throw new BusinessRuleError('CURRENCY_NOT_ACCEPTED', `Pas de caisse en ${currency}.`);
    const foreign = currency !== base;
    const account = foreign ? SYSTEM_ACCOUNTS.CASH_SECONDARY : SYSTEM_ACCOUNTS.CASH_BASE;

    const [open, lines] = await Promise.all([this.repo.accountOpening(account, q.from), this.repo.ledgerLines(q.from, q.to, { accountNumbers: [account] })]);
    let balance = c(foreign ? open.foreign : open.base);
    const openingBalance = balance;
    let totalIn = 0;
    let totalOut = 0;
    const byNature = new Map<string, { in: number; out: number; count: number }>();

    const rows: ReportRow[] = [{ cells: { date: q.from, label: `Solde au ${q.from}`, balance: m(balance) }, style: 'heading' }];
    for (const l of lines) {
      const value = foreign && l.foreign_amount ? c(l.foreign_amount) : c(c(l.debit) > 0 ? l.debit : l.credit);
      const isIn = c(l.debit) > 0;
      balance += isIn ? value : -value;
      if (isIn) totalIn += value;
      else totalOut += value;
      const nature = sourceLabel(l.source_type);
      const agg = byNature.get(nature) ?? { in: 0, out: 0, count: 0 };
      agg.count++;
      if (isIn) agg.in += value;
      else agg.out += value;
      byNature.set(nature, agg);
      rows.push({
        cells: {
          date: iso(l.entry_date),
          entry: l.entry_number,
          reference: l.reference,
          label: l.entry_label,
          nature,
          in: isIn ? m(value) : null,
          out: isIn ? null : m(value),
          balance: m(balance),
        },
        style: l.source_type?.endsWith('_CANCEL') || l.source_type === 'MANUAL_REVERSAL' ? 'muted' : 'normal',
      });
    }
    rows.push({ cells: { label: `Totaux et solde au ${q.to}`, in: m(totalIn), out: m(totalOut), balance: m(balance) }, style: 'total' });

    const columns: ReportColumn[] = [
      { key: 'date', label: 'Date', kind: 'date', width: 11 },
      { key: 'entry', label: 'N° écriture', kind: 'text', width: 16 },
      { key: 'reference', label: 'Pièce', kind: 'text', width: 18 },
      { key: 'label', label: 'Libellé', kind: 'text', width: 60 },
      { key: 'nature', label: 'Nature', kind: 'text', width: 24 },
      { key: 'in', label: 'Entrées', kind: 'money', currency, width: 15 },
      { key: 'out', label: 'Sorties', kind: 'money', currency, width: 15 },
      { key: 'balance', label: 'Solde', kind: 'money', currency, width: 16 },
    ];
    const summary: ReportRow[] = [...byNature.entries()]
      .sort((a, b) => b[1].in + b[1].out - (a[1].in + a[1].out))
      .map(([nature, v]) => ({ cells: { nature, count: v.count, in: v.in ? m(v.in) : null, out: v.out ? m(v.out) : null } }));
    summary.push({ cells: { nature: 'Total', count: lines.length, in: m(totalIn), out: m(totalOut) }, style: 'total' });

    return this.doc(s, 'cash-journal', q, {
      title: `Journal de caisse — ${currency}`,
      subtitle: `Compte ${account} · période du ${q.from} au ${q.to}`,
      currency,
      kpis: [
        { label: `Solde au ${q.from}`, value: m(openingBalance), kind: 'money', currency },
        { label: 'Entrées', value: m(totalIn), kind: 'money', currency, tone: 'positive' },
        { label: 'Sorties', value: m(totalOut), kind: 'money', currency, tone: 'negative' },
        { label: `Solde au ${q.to}`, value: m(balance), kind: 'money', currency, tone: balance < 0 ? 'warning' : 'neutral' },
      ],
      sections: [
        { columns, rows, emptyText: 'Aucun mouvement de caisse sur la période.' },
        {
          title: 'Récapitulatif par nature',
          columns: [
            { key: 'nature', label: 'Nature', kind: 'text', width: 30 },
            { key: 'count', label: 'Mouvements', kind: 'int', width: 12 },
            { key: 'in', label: 'Entrées', kind: 'money', currency, width: 15 },
            { key: 'out', label: 'Sorties', kind: 'money', currency, width: 15 },
          ],
          rows: summary,
        },
      ],
      checks: [{ label: 'Solde de caisse positif', ok: balance >= 0, detail: balance < 0 ? 'Un solde négatif signale une sortie non couverte ou une entrée manquante.' : undefined }],
      footnote: foreign
        ? `Montants en ${currency}, tels que remis ou versés. En comptabilité, la caisse ${currency} est tenue en ${base} au taux de chaque opération.`
        : 'Mouvements du compte de caisse : encaissements, rétrocessions versées, dépenses et recettes diverses en espèces, écarts de clôture, annulations (contre-passations).',
      signatures: ['Le caissier', 'Le comptable', 'Le responsable du laboratoire'],
    });
  }

  // =====================================================================================
  // Rapport financier (gestion)
  // =====================================================================================

  private async financialReport(s: LabSettings, q: ReportQuery, { currency, conversion }: Presentation): Promise<ReportDocumentDto> {
    const cur = currency;
    const prev = previousPeriod(q.from, q.to);
    const range = zonedPeriod(q.from, q.to, s.timezone);
    const [balRows, prevRows, endRows, byMethod, bySection, topExams, ops, activity, payers, receivables, payouts, fx] = await Promise.all([
      this.repo.accountBalances(q.from, q.to, conversion),
      this.repo.accountBalances(prev.from, prev.to, conversion),
      this.repo.accountBalances(addDaysIso(q.to, 1), q.to, conversion),
      this.repo.paymentsByMethod(range.start, range.end, conversion),
      this.repo.revenueAllocation(range.start, range.end, 'section', conversion),
      this.repo.revenueAllocation(range.start, range.end, 'exam', conversion),
      this.repo.cashOperationsByCategory(range.start, range.end, conversion),
      this.repo.invoiceActivity(range.start, range.end, conversion),
      this.repo.thirdPartyByPayer(range.start, range.end, conversion),
      this.repo.patientReceivables(),
      this.repo.payoutsTotal(range.start, range.end, conversion),
      this.repo.accountOpening(SYSTEM_ACCOUNTS.CASH_SECONDARY, addDaysIso(q.to, 1)),
    ]);
    const bal = balRows.map(toBal);
    const pbal = prevRows.map(toBal);
    const net = (list: Bal[], pred: (b: Bal) => boolean, sign: 1 | -1) => list.filter(pred).reduce((t, b) => t + sign * (b.movD - b.movC), 0);
    const figures = (list: Bal[]) => {
      const revenue = net(list, (b) => b.number.startsWith(SYSTEM_ACCOUNTS.REVENUE), -1);
      const otherProducts = net(list, (b) => isProduct(b) && !b.number.startsWith(SYSTEM_ACCOUNTS.REVENUE), -1);
      const commissions = net(list, (b) => b.number.startsWith(SYSTEM_ACCOUNTS.COMMISSION_EXPENSE), 1);
      const charges = net(list, (b) => isCharge(b) && !b.number.startsWith(SYSTEM_ACCOUNTS.COMMISSION_EXPENSE), 1);
      return { revenue, otherProducts, commissions, charges, result: revenue + otherProducts - commissions - charges };
    };
    const f = figures(bal);
    const p = figures(pbal);

    const synth = (label: string, a: number, b: number, style?: ReportRow['style']): ReportRow => ({
      cells: { label, current: m(a), previous: m(b), variation: variation(a, b) },
      style,
    });

    // Trésorerie à la date de fin : soldes de clôture des comptes de classe 5
    const treasury = endRows
      .map(toBal)
      .filter((b) => b.class === 5 && closing(b) !== 0)
      .map((b) => ({ b, amount: opening(b) }));
    // Autre devise : dollars réellement détenus, le reste au taux de clôture (et non au taux de chaque mouvement).
    const pos = conversion ? await this.positions(conversion, q.to) : null;
    if (pos && conversion) {
      treasury.length = 0;
      for (const b of endRows.map(toBal)) if (b.class === 5 && pos.amounts.get(b.number)) treasury.push({ b, amount: pos.amounts.get(b.number)! });
    }
    const treasuryTotal = treasury.reduce((t, x) => t + x.amount, 0);
    const payableAccount = endRows.map(toBal).find((b) => b.number === SYSTEM_ACCOUNTS.COMMISSION_PAYABLE);
    const commissionPayable = pos ? -(pos.amounts.get(SYSTEM_ACCOUNTS.COMMISSION_PAYABLE) ?? 0) : payableAccount ? -opening(payableAccount) : 0;
    const secondary = secondaryCurrencyFor(s.currency, s.secondaryCurrencyEnabled);
    const receivableRate = conversion ? await this.closingRate(iso(new Date())) : null;
    const receivableCents = receivableRate ? positionCents('0', receivables.amount, s.currency, cur, receivableRate.cdfPerUsd) : c(receivables.amount);
    /** Colonne « En devise » de la trésorerie : le solde dans l'autre devise que celle du rapport. */
    const otherCurrency = (account: string): string | null => {
      if (!secondary) return null;
      if (!pos) return account === SYSTEM_ACCOUNTS.CASH_SECONDARY ? `${m(c(fx.foreign))} ${secondary}` : null;
      const base = c(pos.rows.get(account)?.base);
      return base ? `${m(base)} ${s.currency}` : null;
    };

    const collected = byMethod.reduce((t, r) => t + c(r.amount), 0);
    const out = ops.filter((o) => o.direction === 'OUT');
    const inn = ops.filter((o) => o.direction === 'IN');
    const outCharges = out.filter((o) => o.account_class === 6).reduce((t, o) => t + c(o.amount), 0);

    const sections: ReportSection[] = [
      {
        title: 'Synthèse (comptabilité)',
        columns: [
          { key: 'label', label: 'Rubrique', kind: 'text', width: 48 },
          { key: 'current', label: `Du ${q.from} au ${q.to}`, kind: 'money', width: 18 },
          { key: 'previous', label: `Du ${prev.from} au ${prev.to}`, kind: 'money', width: 18 },
          { key: 'variation', label: 'Variation', kind: 'percent', width: 11 },
        ],
        rows: [
          synth('Recettes d’analyses encaissées (7061)', f.revenue, p.revenue),
          synth('Autres produits', f.otherProducts, p.otherProducts),
          synth('Total des produits', f.revenue + f.otherProducts, p.revenue + p.otherProducts, 'subtotal'),
          synth('Rétrocessions aux prescripteurs (6322)', f.commissions, p.commissions),
          synth('Autres charges', f.charges, p.charges),
          synth('Total des charges', f.commissions + f.charges, p.commissions + p.charges, 'subtotal'),
          synth('Résultat de la période', f.result, p.result, 'total'),
        ],
        note: 'Recettes comptabilisées à l’encaissement (les factures impayées n’y figurent pas) ; charges comptabilisées au décaissement ou par écriture manuelle.',
      },
      {
        title: 'Encaissements par mode de paiement',
        columns: [
          { key: 'method', label: 'Mode', kind: 'text', width: 22 },
          { key: 'currency', label: 'Devise remise', kind: 'text', width: 12 },
          { key: 'count', label: 'Paiements', kind: 'int', width: 11 },
          { key: 'tendered', label: 'Montant remis', kind: 'text', width: 18 },
          { key: 'amount', label: `Imputé (${cur})`, kind: 'money', width: 16 },
          { key: 'share', label: 'Part', kind: 'percent', width: 9 },
        ],
        rows: [
          ...byMethod.map((r) => ({
            cells: {
              method: PAYMENT_METHOD_LABELS[r.method as PaymentMethod] ?? r.method,
              currency: r.currency,
              count: r.count,
              tendered: `${new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(r.tendered))} ${r.currency}`,
              amount: m(c(r.amount)),
              share: pct(c(r.amount), collected),
            },
          })),
          { cells: { method: 'Total', count: byMethod.reduce((t, r) => t + r.count, 0), amount: m(collected) }, style: 'total' as const },
        ],
        emptyText: 'Aucun encaissement sur la période.',
        note: secondary ? `« Montant remis » est dans la devise remise (${s.currency} ou ${secondary}).` : undefined,
      },
      {
        title: 'Recettes par service du laboratoire',
        columns: [
          { key: 'label', label: 'Service', kind: 'text', width: 36 },
          { key: 'exams', label: 'Examens', kind: 'int', width: 10 },
          { key: 'amount', label: 'Encaissé', kind: 'money', width: 16 },
          { key: 'share', label: 'Part', kind: 'percent', width: 9 },
        ],
        rows: bySection.map((r) => ({ cells: { label: r.label, exams: r.exams, amount: m(c(r.amount)), share: pct(c(r.amount), collected) } })),
        emptyText: 'Aucun encaissement sur la période.',
        note: 'Chaque paiement est réparti entre les examens de la facture au prorata de leur prix.',
      },
      {
        title: 'Les 10 examens qui rapportent le plus',
        columns: [
          { key: 'label', label: 'Examen', kind: 'text', width: 40 },
          { key: 'exams', label: 'Nombre', kind: 'int', width: 10 },
          { key: 'amount', label: 'Encaissé', kind: 'money', width: 16 },
          { key: 'share', label: 'Part', kind: 'percent', width: 9 },
        ],
        rows: topExams.map((r) => ({ cells: { label: r.label, exams: r.exams, amount: m(c(r.amount)), share: pct(c(r.amount), collected) } })),
        emptyText: 'Aucun encaissement sur la période.',
      },
      {
        title: 'Dépenses et sorties de fonds par rubrique',
        columns: [
          { key: 'label', label: 'Rubrique', kind: 'text', width: 36 },
          { key: 'account', label: 'Compte', kind: 'text', width: 10 },
          { key: 'count', label: 'Opérations', kind: 'int', width: 11 },
          { key: 'amount', label: 'Montant', kind: 'money', width: 16 },
        ],
        rows: [
          ...out.map((o) => ({ cells: { label: o.label, account: o.account, count: o.count, amount: m(c(o.amount)) }, style: (o.account_class === 6 ? 'normal' : 'muted') as ReportRow['style'] })),
          { cells: { label: 'Total des dépenses (charges, classe 6)', amount: m(outCharges) }, style: 'subtotal' as const },
          { cells: { label: 'Total des sorties de fonds', amount: m(out.reduce((t, o) => t + c(o.amount), 0)) }, style: 'total' as const },
        ],
        emptyText: 'Aucune dépense enregistrée.',
        note: 'Lignes grisées : sorties qui ne sont pas des charges (versement en banque, règlement fournisseur, investissement).',
      },
      {
        title: 'Autres entrées de fonds',
        columns: [
          { key: 'label', label: 'Rubrique', kind: 'text', width: 36 },
          { key: 'account', label: 'Compte', kind: 'text', width: 10 },
          { key: 'count', label: 'Opérations', kind: 'int', width: 11 },
          { key: 'amount', label: 'Montant', kind: 'money', width: 16 },
        ],
        rows: inn.map((o) => ({ cells: { label: o.label, account: o.account, count: o.count, amount: m(c(o.amount)) } })),
        emptyText: 'Aucune autre entrée.',
      },
      {
        title: 'Collaboration médecins',
        columns: [
          { key: 'label', label: 'Élément', kind: 'text', width: 48 },
          { key: 'amount', label: 'Montant', kind: 'money', width: 16 },
        ],
        rows: [
          { cells: { label: 'Rétrocessions générées sur la période', amount: m(f.commissions) } },
          { cells: { label: `Rétrocessions versées sur la période (${payouts.count} versement·s)`, amount: m(c(payouts.amount)) } },
          { cells: { label: `Reste dû aux prescripteurs au ${q.to} (compte ${SYSTEM_ACCOUNTS.COMMISSION_PAYABLE})`, amount: m(commissionPayable) }, style: 'total' },
        ],
      },
      {
        title: `Trésorerie au ${q.to}`,
        columns: [
          { key: 'account', label: 'Compte', kind: 'text', width: 10 },
          { key: 'label', label: 'Intitulé', kind: 'text', width: 40 },
          { key: 'amount', label: `Solde (${cur})`, kind: 'money', width: 16 },
          { key: 'foreign', label: 'En devise', kind: 'text', width: 16 },
        ],
        rows: [
          ...treasury.map(({ b, amount }) => ({
            cells: {
              account: b.number,
              label: b.label,
              amount: m(amount),
              foreign: otherCurrency(b.number),
            },
          })),
          { cells: { label: 'Total trésorerie', amount: m(treasuryTotal) }, style: 'total' as const },
        ],
        emptyText: 'Aucun solde de trésorerie.',
        note: pos ? `Montants détenus en ${cur} tels quels ; montants en ${s.currency} convertis au taux de clôture (${rateText(pos.rate)}).` : undefined,
      },
      {
        title: 'Activité de facturation et créances',
        columns: [
          { key: 'label', label: 'Élément', kind: 'text', width: 52 },
          { key: 'count', label: 'Nombre', kind: 'int', width: 10 },
          { key: 'amount', label: 'Montant', kind: 'money', width: 16 },
        ],
        rows: [
          { cells: { label: 'Factures émises sur la période (montant brut)', count: activity.invoices, amount: m(c(activity.total)) } },
          { cells: { label: 'Remises accordées sur ces factures', amount: m(c(activity.discounts)) } },
          { cells: { label: 'Part tiers payant facturée sur la période', amount: m(c(activity.third_party)) } },
          ...payers.map((r) => ({ cells: { label: `   dont ${r.payer}`, count: r.invoices, amount: m(c(r.amount)) }, style: 'muted' as const })),
          { cells: { label: 'Créances patients non soldées (à la date d’édition)', count: receivables.invoices, amount: m(receivableCents) }, style: 'subtotal' },
        ],
        note: 'La part tiers payant est facturée à l’organisme payeur ; elle n’entre en recette qu’à son règlement.',
      },
    ];

    return this.doc(s, 'financial-report', q, {
      currency,
      subtitle: `Période du ${q.from} au ${q.to}, comparée au ${prev.from} – ${prev.to}`,
      kpis: [
        { label: 'Recettes encaissées', value: m(f.revenue), kind: 'money', hint: variation(f.revenue, p.revenue) ? `${variation(f.revenue, p.revenue)} % vs période précédente` : undefined, tone: 'positive' },
        { label: 'Charges (rétrocessions comprises)', value: m(f.charges + f.commissions), kind: 'money', tone: 'negative' },
        { label: 'Résultat de la période', value: m(f.result), kind: 'money', tone: f.result >= 0 ? 'positive' : 'negative' },
        { label: `Trésorerie au ${q.to}`, value: m(treasuryTotal), kind: 'money', tone: treasuryTotal >= 0 ? 'neutral' : 'warning' },
      ],
      sections,
      checks: [
        {
          label: 'Encaissements de la caisse = recettes comptabilisées (7061)',
          ok: collected === f.revenue,
          detail: collected === f.revenue ? undefined : `Écart ${m(collected - f.revenue)} ${cur} : annulations d’encaissements d’une autre période, reprise de l’historique en attente ou écriture manuelle sur 7061.`,
        },
      ],
      signatures: ['Le comptable', 'Le responsable financier', 'Le directeur du laboratoire'],
    });
  }

  // =====================================================================================
  // Journal général
  // =====================================================================================

  private async generalJournal(s: LabSettings, q: ReportQuery, { currency, conversion }: Presentation): Promise<ReportDocumentDto> {
    const lines = await this.repo.ledgerLines(q.from, q.to, { journal: q.journal }, conversion);
    const rows: ReportRow[] = [];
    let last = '';
    let td = 0;
    let tc = 0;
    let entries = 0;
    const byJournal = new Map<string, { d: number; count: number }>();
    for (const l of lines) {
      if (l.entry_id !== last) {
        last = l.entry_id;
        entries++;
        const j = byJournal.get(l.journal_code) ?? { d: 0, count: 0 };
        j.count++;
        byJournal.set(l.journal_code, j);
        rows.push({
          cells: { date: iso(l.entry_date), entry: l.entry_number, journal: l.journal_code, account: null, label: `${l.entry_label}${l.reference ? ` — pièce ${l.reference}` : ''}` },
          style: 'heading',
        });
      }
      const d = c(l.debit);
      const cr = c(l.credit);
      td += d;
      tc += cr;
      byJournal.get(l.journal_code)!.d += d;
      rows.push({
        cells: {
          account: l.account_number,
          label: `${l.account_label}${l.line_label ? ` — ${l.line_label}` : ''}${l.currency && l.currency !== currency ? ` (${l.foreign_amount} ${l.currency})` : ''}`,
          debit: d ? m(d) : null,
          credit: cr ? m(cr) : null,
        },
      });
    }
    rows.push({ cells: { label: `Total (${entries} écriture·s)`, debit: m(td), credit: m(tc) }, style: 'total' });
    return this.doc(s, 'general-journal', q, {
      currency,
      title: q.journal ? `Journal ${q.journal} — ${JOURNAL_LABELS[q.journal]}` : 'Journal général',
      subtitle: `Période du ${q.from} au ${q.to}`,
      kpis: [
        { label: 'Écritures', value: String(entries), kind: 'int' },
        { label: 'Total débit', value: m(td), kind: 'money' },
        { label: 'Total crédit', value: m(tc), kind: 'money' },
      ],
      sections: [
        {
          columns: [
            { key: 'date', label: 'Date', kind: 'date', width: 11 },
            { key: 'entry', label: 'N° écriture', kind: 'text', width: 16 },
            { key: 'journal', label: 'Jnl', kind: 'text', width: 5 },
            { key: 'account', label: 'Compte', kind: 'text', width: 9 },
            { key: 'label', label: 'Libellé', kind: 'text', width: 70 },
            { key: 'debit', label: 'Débit', kind: 'money', width: 15 },
            { key: 'credit', label: 'Crédit', kind: 'money', width: 15 },
          ],
          rows,
          emptyText: 'Aucune écriture sur la période.',
        },
        {
          title: 'Centralisation par journal',
          columns: [
            { key: 'journal', label: 'Journal', kind: 'text', width: 30 },
            { key: 'count', label: 'Écritures', kind: 'int', width: 11 },
            { key: 'amount', label: 'Total débit = crédit', kind: 'money', width: 18 },
          ],
          rows: [...byJournal.entries()].map(([code, v]) => ({ cells: { journal: `${code} — ${JOURNAL_LABELS[code as JournalCode] ?? code}`, count: v.count, amount: m(v.d) } })),
        },
      ],
      checks: [{ label: 'Total débit = total crédit', ok: td === tc, detail: td === tc ? undefined : `Écart ${m(td - tc)}` }],
    });
  }

  // =====================================================================================
  // Grand livre
  // =====================================================================================

  private async generalLedger(s: LabSettings, q: ReportQuery, { currency, conversion }: Presentation): Promise<ReportDocumentDto> {
    const [balRows, lines] = await Promise.all([this.repo.accountBalances(q.from, q.to, conversion), this.repo.ledgerLines(q.from, q.to, { accountPrefix: q.account }, conversion)]);
    const accounts = balRows
      .map(toBal)
      .filter((b) => (!q.account || b.number.startsWith(q.account)) && (b.openD || b.openC || b.movD || b.movC));
    const byAccount = new Map<string, typeof lines>();
    for (const l of lines) byAccount.set(l.account_number, [...(byAccount.get(l.account_number) ?? []), l]);

    const rows: ReportRow[] = [];
    let td = 0;
    let tc = 0;
    for (const b of accounts) {
      let solde = opening(b);
      rows.push({ cells: { account: b.number, label: b.label }, style: 'heading' });
      rows.push({ cells: { date: q.from, label: `Solde au ${q.from}`, balance: m(solde) }, style: 'muted' });
      for (const l of byAccount.get(b.number) ?? []) {
        const d = c(l.debit);
        const cr = c(l.credit);
        solde += d - cr;
        rows.push({
          cells: {
            date: iso(l.entry_date),
            entry: l.entry_number,
            journal: l.journal_code,
            label: `${l.entry_label}${l.line_label ? ` — ${l.line_label}` : ''}`,
            debit: d ? m(d) : null,
            credit: cr ? m(cr) : null,
            balance: m(solde),
          },
        });
      }
      td += b.movD;
      tc += b.movC;
      rows.push({ cells: { label: `Total ${b.number} et solde au ${q.to}`, debit: m(b.movD), credit: m(b.movC), balance: m(solde) }, style: 'subtotal' });
    }
    rows.push({ cells: { label: 'Total des mouvements', debit: m(td), credit: m(tc) }, style: 'total' });
    return this.doc(s, 'general-ledger', q, {
      currency,
      title: q.account ? `Grand livre — comptes ${q.account}…` : 'Grand livre',
      subtitle: `Période du ${q.from} au ${q.to}`,
      kpis: [
        { label: 'Comptes mouvementés', value: String(accounts.length), kind: 'int' },
        { label: 'Total débit', value: m(td), kind: 'money' },
        { label: 'Total crédit', value: m(tc), kind: 'money' },
      ],
      sections: [
        {
          columns: [
            { key: 'date', label: 'Date', kind: 'date', width: 11 },
            { key: 'entry', label: 'N° écriture', kind: 'text', width: 16 },
            { key: 'journal', label: 'Jnl', kind: 'text', width: 5 },
            { key: 'account', label: 'Compte', kind: 'text', width: 9 },
            { key: 'label', label: 'Libellé', kind: 'text', width: 60 },
            { key: 'debit', label: 'Débit', kind: 'money', width: 15 },
            { key: 'credit', label: 'Crédit', kind: 'money', width: 15 },
            { key: 'balance', label: 'Solde', kind: 'money', width: 16 },
          ],
          rows,
          emptyText: 'Aucun compte mouvementé.',
        },
      ],
      footnote: `Solde positif = solde débiteur ; solde négatif = solde créditeur.${conversion ? ` ${BALANCE_RATE_NOTE}` : ''}`,
      checks: q.account ? [] : [{ label: 'Total débit = total crédit', ok: td === tc }],
    });
  }

  // =====================================================================================
  // Balance générale
  // =====================================================================================

  private async trialBalance(s: LabSettings, q: ReportQuery, { currency, conversion }: Presentation): Promise<ReportDocumentDto> {
    const bal = (await this.repo.accountBalances(q.from, q.to, conversion)).map(toBal).filter((b) => b.openD || b.openC || b.movD || b.movC);
    const rows: ReportRow[] = [];
    const tot = { od: 0, oc: 0, md: 0, mc: 0, cd: 0, cc: 0 };
    const cells = (label: string, t: typeof tot, account: string | null = null) => ({
      account,
      label,
      openD: t.od ? m(t.od) : null,
      openC: t.oc ? m(t.oc) : null,
      movD: t.md ? m(t.md) : null,
      movC: t.mc ? m(t.mc) : null,
      closeD: t.cd ? m(t.cd) : null,
      closeC: t.cc ? m(t.cc) : null,
    });
    for (let cls = 1; cls <= 9; cls++) {
      const list = bal.filter((b) => b.class === cls);
      if (list.length === 0) continue;
      const sub = { od: 0, oc: 0, md: 0, mc: 0, cd: 0, cc: 0 };
      for (const b of list) {
        const o = opening(b);
        const cl = closing(b);
        const t = { od: Math.max(o, 0), oc: Math.max(-o, 0), md: b.movD, mc: b.movC, cd: Math.max(cl, 0), cc: Math.max(-cl, 0) };
        for (const k of Object.keys(sub) as (keyof typeof sub)[]) sub[k] += t[k];
        rows.push({ cells: cells(b.label, t, b.number) });
      }
      for (const k of Object.keys(tot) as (keyof typeof tot)[]) tot[k] += sub[k];
      rows.push({ cells: cells(`Total classe ${cls}`, sub), style: 'subtotal' });
    }
    rows.push({ cells: cells('Total général', tot), style: 'total' });
    const money = (key: string, label: string): ReportColumn => ({ key, label, kind: 'money', width: 15 });
    return this.doc(s, 'trial-balance', q, {
      currency,
      subtitle: `Période du ${q.from} au ${q.to} (soldes d’ouverture : toutes écritures antérieures au ${q.from})`,
      kpis: [
        { label: 'Comptes', value: String(bal.length), kind: 'int' },
        { label: 'Mouvements débit', value: m(tot.md), kind: 'money' },
        { label: 'Mouvements crédit', value: m(tot.mc), kind: 'money' },
      ],
      sections: [
        {
          columns: [
            { key: 'account', label: 'Compte', kind: 'text', width: 9 },
            { key: 'label', label: 'Intitulé', kind: 'text', width: 44 },
            money('openD', 'Ouverture débit'),
            money('openC', 'Ouverture crédit'),
            money('movD', 'Mouvements débit'),
            money('movC', 'Mouvements crédit'),
            money('closeD', 'Solde débiteur'),
            money('closeC', 'Solde créditeur'),
          ],
          rows,
          emptyText: 'Aucune écriture.',
        },
      ],
      checks: [
        { label: 'Mouvements : débit = crédit', ok: tot.md === tot.mc },
        { label: 'Soldes : débiteurs = créditeurs', ok: tot.cd === tot.cc },
      ],
      footnote: conversion ? BALANCE_RATE_NOTE : undefined,
    });
  }

  // =====================================================================================
  // Compte de résultat
  // =====================================================================================

  private async incomeStatement(s: LabSettings, q: ReportQuery, { currency, conversion }: Presentation): Promise<ReportDocumentDto> {
    const prev = previousPeriod(q.from, q.to);
    const [cur, before] = await Promise.all([this.repo.accountBalances(q.from, q.to, conversion), this.repo.accountBalances(prev.from, prev.to, conversion)]);
    const sums = (rows: AccountBalanceRow[]) => {
      const map = new Map<string, number>();
      for (const b of rows.map(toBal)) {
        if (isProduct(b)) {
          const k = rubricOf(b.number, PRODUCT_RUBRICS, 'P75');
          map.set(k, (map.get(k) ?? 0) + b.movC - b.movD);
        } else if (isCharge(b)) {
          const k = rubricOf(b.number, CHARGE_RUBRICS, 'C65');
          map.set(k, (map.get(k) ?? 0) + b.movD - b.movC);
        }
      }
      return map;
    };
    const a = sums(cur);
    const b = sums(before);
    const group = (map: Map<string, number>, rubrics: Rubric[], g: Rubric['group']) => rubrics.filter((r) => r.group === g).reduce((t, r) => t + (map.get(r.key) ?? 0), 0);
    const results = (map: Map<string, number>) => {
      const re = group(map, PRODUCT_RUBRICS, 'EXPL') - group(map, CHARGE_RUBRICS, 'EXPL');
      const rf = group(map, PRODUCT_RUBRICS, 'FIN') - group(map, CHARGE_RUBRICS, 'FIN');
      const rhao = group(map, PRODUCT_RUBRICS, 'HAO') - group(map, CHARGE_RUBRICS, 'HAO');
      const tax = group(map, CHARGE_RUBRICS, 'TAX');
      return { re, rf, rao: re + rf, rhao, rn: re + rf + rhao - tax };
    };
    const ra = results(a);
    const rb = results(b);
    const line = (label: string, x: number, y: number, style?: ReportRow['style'], ref?: string): ReportRow => ({
      cells: { ref: ref ?? null, label, current: m(x), previous: m(y) },
      style,
    });
    const rubricRows = (rubrics: Rubric[], g: Rubric['group']) =>
      rubrics.filter((r) => r.group === g).map((r) => line(r.label, a.get(r.key) ?? 0, b.get(r.key) ?? 0, undefined, r.prefixes.join(', ')));
    const rows: ReportRow[] = [
      { cells: { label: 'ACTIVITÉ D’EXPLOITATION' }, style: 'heading' },
      ...rubricRows(PRODUCT_RUBRICS, 'EXPL'),
      line('Produits d’exploitation', group(a, PRODUCT_RUBRICS, 'EXPL'), group(b, PRODUCT_RUBRICS, 'EXPL'), 'subtotal'),
      ...rubricRows(CHARGE_RUBRICS, 'EXPL'),
      line('Charges d’exploitation', group(a, CHARGE_RUBRICS, 'EXPL'), group(b, CHARGE_RUBRICS, 'EXPL'), 'subtotal'),
      line('RÉSULTAT D’EXPLOITATION', ra.re, rb.re, 'total'),
      { cells: { label: 'ACTIVITÉ FINANCIÈRE' }, style: 'heading' },
      ...rubricRows(PRODUCT_RUBRICS, 'FIN'),
      ...rubricRows(CHARGE_RUBRICS, 'FIN'),
      line('RÉSULTAT FINANCIER', ra.rf, rb.rf, 'total'),
      line('RÉSULTAT DES ACTIVITÉS ORDINAIRES', ra.rao, rb.rao, 'total'),
      { cells: { label: 'HORS ACTIVITÉS ORDINAIRES' }, style: 'heading' },
      ...rubricRows(PRODUCT_RUBRICS, 'HAO'),
      ...rubricRows(CHARGE_RUBRICS, 'HAO'),
      line('RÉSULTAT HAO', ra.rhao, rb.rhao, 'total'),
      ...rubricRows(CHARGE_RUBRICS, 'TAX'),
      line('RÉSULTAT NET', ra.rn, rb.rn, 'total'),
    ];
    return this.doc(s, 'income-statement', q, {
      currency,
      subtitle: `Période du ${q.from} au ${q.to} (comparée au ${prev.from} – ${prev.to}) — présentation SYSCOHADA simplifiée`,
      kpis: [
        { label: 'Produits d’exploitation', value: m(group(a, PRODUCT_RUBRICS, 'EXPL')), kind: 'money', tone: 'positive' },
        { label: 'Charges d’exploitation', value: m(group(a, CHARGE_RUBRICS, 'EXPL')), kind: 'money', tone: 'negative' },
        { label: 'Résultat net', value: m(ra.rn), kind: 'money', tone: ra.rn >= 0 ? 'positive' : 'negative' },
      ],
      sections: [
        {
          columns: [
            { key: 'label', label: 'Rubrique', kind: 'text', width: 56 },
            { key: 'ref', label: 'Comptes', kind: 'text', width: 16 },
            { key: 'current', label: `Du ${q.from} au ${q.to}`, kind: 'money', width: 18 },
            { key: 'previous', label: `Du ${prev.from} au ${prev.to}`, kind: 'money', width: 18 },
          ],
          rows,
        },
      ],
      footnote: 'Comptabilité tenue à l’encaissement pour les prestations : les créances patients et tiers payant non encore réglées ne figurent pas dans le chiffre d’affaires.',
    });
  }

  // =====================================================================================
  // Bilan
  // =====================================================================================

  private async balanceSheet(s: LabSettings, q: ReportQuery, { currency, conversion }: Presentation): Promise<ReportDocumentDto> {
    const yearStart = `${q.to.slice(0, 4)}-01-01`;
    const bal = (await this.repo.accountBalances(yearStart, q.to, conversion)).map(toBal);
    // Autre devise : tiers et trésorerie (classes 4 et 5) au taux de clôture ; l'écart avec les taux des opérations
    // est porté en capitaux propres (écart de conversion), ce qui équilibre le bilan.
    const pos = conversion ? await this.positions(conversion, q.to) : null;
    const monetary = (b: Bal) => b.class === 4 || b.class === 5;
    // débit − crédit, toutes écritures jusqu'à la date
    const end = (b: Bal) => (pos && monetary(b) ? (pos.amounts.get(b.number) ?? 0) : closing(b));
    const translation = pos ? bal.filter(monetary).reduce((t, b) => t + end(b) - closing(b), 0) : 0;
    const sum = (pred: (b: Bal) => boolean, f: (b: Bal) => number) => bal.filter(pred).reduce((t, b) => t + f(b), 0);
    const pl = (b: Bal) => isProduct(b) || isCharge(b);
    const yearResult = sum(pl, (b) => b.movC - b.movD);
    const priorResults = sum(pl, (b) => b.openC - b.openD);
    const starts = (b: Bal, ...p: string[]) => p.some((x) => b.number.startsWith(x));

    const fixedGross = sum((b) => b.class === 2 && !starts(b, '28', '29'), end);
    const depreciation = -sum((b) => starts(b, '28', '29'), end);
    const stocks = sum((b) => b.class === 3, end);
    const receivablesList = bal.filter((b) => b.class === 4 && end(b) > 0);
    const payablesList = bal.filter((b) => b.class === 4 && end(b) < 0);
    const cashList = bal.filter((b) => b.class === 5 && end(b) > 0);
    const overdraftList = bal.filter((b) => b.class === 5 && end(b) < 0);
    const receivables = receivablesList.reduce((t, b) => t + end(b), 0);
    const payables = -payablesList.reduce((t, b) => t + end(b), 0);
    const cash = cashList.reduce((t, b) => t + end(b), 0);
    const overdraft = -overdraftList.reduce((t, b) => t + end(b), 0);
    const cap = (p: string[]) => -sum((b) => b.class === 1 && starts(b, ...p), end);
    const capital = cap(['10']);
    const reserves = cap(['11']);
    const carried = cap(['12']);
    const resultAccounts = cap(['13']);
    const subsidies = cap(['14', '15']);
    const debts = cap(['16', '17', '18', '19']);

    const totalAssets = fixedGross - depreciation + stocks + receivables + cash;
    const equity = capital + reserves + carried + resultAccounts + yearResult + priorResults + subsidies + translation;
    const totalLiabilities = equity + debts + payables + overdraft;

    const r = (label: string, amount: number | null, style?: ReportRow['style'], account: string | null = null): ReportRow => ({
      cells: { account, label, amount: amount === null ? null : m(amount) },
      style,
    });
    const detail = (list: Bal[], sign: 1 | -1) => list.map((b) => r(`   ${b.label}`, sign * end(b), 'muted', b.number));

    const assets: ReportRow[] = [
      r('ACTIF IMMOBILISÉ', null, 'heading'),
      r('Immobilisations (valeur brute)', fixedGross),
      r('Amortissements et dépréciations', -depreciation),
      r('Actif immobilisé net', fixedGross - depreciation, 'subtotal'),
      r('ACTIF CIRCULANT', null, 'heading'),
      r('Stocks (réactifs, consommables)', stocks),
      r('Créances et emplois assimilés', receivables),
      ...detail(receivablesList, 1),
      r('TRÉSORERIE-ACTIF', null, 'heading'),
      r('Banques, monnaie électronique, caisses', cash),
      ...detail(cashList, 1),
      r('TOTAL ACTIF', totalAssets, 'total'),
    ];
    const liabilities: ReportRow[] = [
      r('CAPITAUX PROPRES ET RESSOURCES ASSIMILÉES', null, 'heading'),
      r('Capital', capital),
      r('Réserves', reserves),
      r('Report à nouveau', carried),
      r('Résultats antérieurs non affectés', priorResults + resultAccounts),
      r(`Résultat net de l’exercice (du ${yearStart} au ${q.to})`, yearResult),
      r('Subventions et provisions réglementées', subsidies),
      ...(pos ? [r('Écart de conversion (variation du taux de change)', translation)] : []),
      r('Total capitaux propres', equity, 'subtotal'),
      r('DETTES FINANCIÈRES', null, 'heading'),
      r('Emprunts et dettes financières', debts),
      r('PASSIF CIRCULANT', null, 'heading'),
      r('Dettes circulantes (fournisseurs, personnel, État, prescripteurs…)', payables),
      ...detail(payablesList, -1),
      r('TRÉSORERIE-PASSIF', null, 'heading'),
      r('Découverts bancaires', overdraft),
      ...detail(overdraftList, -1),
      r('TOTAL PASSIF', totalLiabilities, 'total'),
    ];
    const columns: ReportColumn[] = [
      { key: 'account', label: 'Compte', kind: 'text', width: 9 },
      { key: 'label', label: 'Rubrique', kind: 'text', width: 58 },
      { key: 'amount', label: `Au ${q.to}`, kind: 'money', width: 18 },
    ];
    return this.doc(s, 'balance-sheet', q, {
      currency,
      from: yearStart,
      subtitle: `Situation au ${q.to} — présentation SYSCOHADA simplifiée`,
      kpis: [
        { label: 'Total actif', value: m(totalAssets), kind: 'money' },
        { label: 'Capitaux propres', value: m(equity), kind: 'money', tone: equity >= 0 ? 'neutral' : 'warning' },
        { label: 'Résultat de l’exercice', value: m(yearResult), kind: 'money', tone: yearResult >= 0 ? 'positive' : 'negative' },
        { label: 'Trésorerie nette', value: m(cash - overdraft), kind: 'money' },
      ],
      sections: [
        { title: 'Actif', columns, rows: assets },
        { title: 'Passif', columns, rows: liabilities },
      ],
      checks: [{ label: 'Total actif = total passif', ok: totalAssets === totalLiabilities, detail: totalAssets === totalLiabilities ? undefined : `Écart ${m(totalAssets - totalLiabilities)}` }],
      footnote:
        'Sans écritures d’à-nouveaux, le capital et les immobilisations de départ n’apparaissent pas : saisissez-les une fois dans le journal AN (Comptabilité → Écritures).' +
        (pos ? ` Créances, dettes et trésorerie au taux de clôture (${rateText(pos.rate)}).` : ''),
    });
  }
}
