import { Injectable, Logger } from '@nestjs/common';
import { applicableCommissionPercent,
  commissionCents,
  convertCents,
  formatPrescriberName,
  fromCents,
  PAYMENT_METHOD_LABELS,
  SYSTEM_ACCOUNTS,
  toCents,
  type EntrySourceType,
  type JournalCode,
  type PaymentMethod,
} from '@lims/shared';
import { labPeriods, NumberingService } from '../../core/numbering/numbering.service';
import { LabContextService } from '../../core/common/lab-context.service';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';

const cents = (d: { toFixed(dp: number): string } | null | undefined) => (d ? toCents(d.toFixed(2)) : 0);

export interface LineSpec {
  account: string;
  label?: string | null;
  debit?: number;
  credit?: number;
  /** Devise et montant d'origine (centimes) d'un mouvement en devise étrangère */
  currency?: string | null;
  foreign?: number | null;
}

export interface EntrySpec {
  journal: JournalCode;
  /** Instant de l'événement : la date comptable est le jour local du laboratoire */
  at: Date;
  label: string;
  reference?: string | null;
  source?: { type: EntrySourceType; id: string };
  reversalOfId?: string;
  cashSessionId?: string | null;
  createdById?: string | null;
  lines: LineSpec[];
}

/** Compte de trésorerie et journal d'un moyen de paiement. */
export function treasuryFor(method: PaymentMethod, currency: string, baseCurrency: string): { account: string; journal: JournalCode } {
  switch (method) {
    case 'CASH':
      return { account: currency === baseCurrency ? SYSTEM_ACCOUNTS.CASH_BASE : SYSTEM_ACCOUNTS.CASH_SECONDARY, journal: 'CA' };
    case 'MOBILE_MONEY':
      return { account: SYSTEM_ACCOUNTS.MOBILE_MONEY, journal: 'MM' };
    case 'CARD':
    case 'BANK_TRANSFER':
      return { account: SYSTEM_ACCOUNTS.BANK, journal: 'BQ' };
    default:
      return { account: SYSTEM_ACCOUNTS.CHEQUES, journal: 'OD' };
  }
}

/**
 * Comptabilisation automatique en partie double (SYSCOHADA révisé), dans la transaction de l'opération de caisse.
 *
 *  Encaissement          : D trésorerie (remis)            / C 7061 prestations (imputé) [/ C 5711 monnaie rendue]
 *  Rétrocession due      : D 6322 rétrocessions             / C 4671 prescripteurs
 *  Versement au médecin  : D 4671                           / C trésorerie
 *  Dépense               : D compte de la rubrique          / C trésorerie
 *  Recette diverse       : D trésorerie                     / C compte de la rubrique
 *  Écart de clôture      : manquant D 658 / C caisse ; excédent D caisse / C 758
 *  Annulation            : contre-passation de l'écriture d'origine, datée du jour de l'annulation.
 *
 * Chaque écriture porte sa source (type + id, unique) : la comptabilisation est idempotente,
 * ce qui permet aussi la reprise de l'historique (backfill) sans doublon.
 */
@Injectable()
export class LedgerService {
  private readonly logger = new Logger(LedgerService.name);
  private backfillRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly numbering: NumberingService,
    private readonly lab: LabContextService,
  ) {}

  // --- Primitive ---------------------------------------------------------------------

  async createEntry(db: Db, spec: EntrySpec): Promise<{ id: string; number: string } | null> {
    if (spec.source) {
      const existing = await db.journalEntry.findUnique({
        where: { sourceType_sourceId: { sourceType: spec.source.type, sourceId: spec.source.id } },
        select: { id: true, number: true },
      });
      if (existing) return existing;
    }
    const lines = spec.lines.filter((l) => (l.debit ?? 0) > 0 || (l.credit ?? 0) > 0);
    if (lines.length === 0) return null;
    const debit = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
    const credit = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
    if (debit !== credit) throw new Error(`Écriture déséquilibrée (${spec.label}) : débit ${fromCents(debit)} ≠ crédit ${fromCents(credit)}`);

    const numbers = [...new Set(lines.map((l) => l.account))];
    const accounts = await db.account.findMany({ where: { number: { in: numbers } }, select: { id: true, number: true } });
    const ids = new Map(accounts.map((a) => [a.number, a.id]));
    const missing = numbers.filter((n) => !ids.has(n));
    if (missing.length > 0) throw new Error(`Compte(s) absent(s) du plan comptable : ${missing.join(', ')}`);

    const settings = await this.lab.settings(db);
    const entryDate = labPeriods(spec.at, settings.timezone).isoDate;
    const number = await this.numbering.journalEntryNumber(db, spec.journal, entryDate);
    const entry = await db.journalEntry.create({
      data: {
        number,
        journalCode: spec.journal,
        entryDate: new Date(`${entryDate}T00:00:00Z`),
        label: spec.label.slice(0, 250),
        reference: spec.reference ?? null,
        sourceType: spec.source?.type ?? null,
        sourceId: spec.source?.id ?? null,
        reversalOfId: spec.reversalOfId ?? null,
        cashSessionId: spec.cashSessionId ?? null,
        createdById: spec.createdById ?? null,
        lines: {
          create: lines.map((l, i) => ({
            lineNo: i + 1,
            accountId: ids.get(l.account)!,
            label: l.label?.slice(0, 250) ?? null,
            debit: fromCents(l.debit ?? 0),
            credit: fromCents(l.credit ?? 0),
            currency: l.currency && l.foreign ? l.currency : null,
            foreignAmount: l.currency && l.foreign ? fromCents(l.foreign) : null,
          })),
        },
      },
      select: { id: true, number: true },
    });
    return entry;
  }

  /** Contre-passation : mêmes lignes, débit et crédit inversés. Idempotente (source unique). */
  async reverse(
    db: Db,
    original: { id: string; number: string },
    source: { type: EntrySourceType; id: string },
    at: Date,
    label: string,
    createdById?: string | null,
  ): Promise<{ id: string; number: string } | null> {
    const full = await db.journalEntry.findUnique({
      where: { id: original.id },
      include: { lines: { include: { account: { select: { number: true } } }, orderBy: { lineNo: 'asc' } } },
    });
    if (!full) return null;
    return this.createEntry(db, {
      journal: full.journalCode as JournalCode,
      at,
      label: `${label} (contre-passation de ${full.number})`,
      reference: full.reference,
      source,
      reversalOfId: full.id,
      cashSessionId: full.cashSessionId,
      createdById,
      lines: full.lines.map((l) => ({
        account: l.account.number,
        label: l.label,
        debit: cents(l.credit),
        credit: cents(l.debit),
        currency: l.currency,
        foreign: l.foreignAmount ? cents(l.foreignAmount) : null,
      })),
    });
  }

  private async reverseSource(db: Db, from: EntrySourceType, to: EntrySourceType, id: string, at: Date, label: string, createdById?: string | null) {
    const original = await db.journalEntry.findUnique({ where: { sourceType_sourceId: { sourceType: from, sourceId: id } }, select: { id: true, number: true } });
    if (!original) return null;
    return this.reverse(db, original, { type: to, id }, at, label, createdById);
  }

  // --- Encaissements -----------------------------------------------------------------

  async postPayment(db: Db, paymentId: string): Promise<void> {
    const p = await db.payment.findUnique({
      where: { id: paymentId },
      include: {
        cashSession: { select: { baseCurrency: true } },
        invoice: { select: { number: true, order: { select: { number: true, prescriber: true } } } },
      },
    });
    if (!p) return;
    const base = p.cashSession.baseCurrency;
    const amount = cents(p.amount);
    const change = cents(p.changeAmount);
    const foreign = p.currency !== base;
    // Monnaie rendue dans la devise remise (v1.40.3) : la trésorerie en devise ne garde que le net remis.
    // Paiements antérieurs : monnaie rendue en devise de base, sortie de la caisse en devise de base.
    const changeInBase = p.changeCurrency === base;
    const t = treasuryFor(p.method, p.currency, base);
    const lines: LineSpec[] = [
      {
        account: t.account,
        label: `${PAYMENT_METHOD_LABELS[p.method]} ${p.currency}`,
        debit: foreign && changeInBase ? amount + change : amount,
        currency: foreign ? p.currency : null,
        foreign: foreign ? cents(p.tenderedAmount) - (changeInBase ? 0 : change) : null,
      },
    ];
    if (foreign && changeInBase && change > 0) lines.push({ account: SYSTEM_ACCOUNTS.CASH_BASE, label: 'Monnaie rendue', credit: change });
    lines.push({ account: SYSTEM_ACCOUNTS.REVENUE, label: `Facture ${p.invoice.number}`, credit: amount });
    await this.createEntry(db, {
      journal: t.journal,
      at: p.receivedAt,
      label: `Encaissement ${p.number} — facture ${p.invoice.number} (demande ${p.invoice.order.number})`,
      reference: p.number,
      source: { type: 'PAYMENT', id: p.id },
      cashSessionId: p.cashSessionId,
      createdById: p.receivedById,
      lines,
    });

    // Rétrocession due au prescripteur (charge à payer), au taux figé sur le paiement
    const prescriber = p.invoice.order.prescriber;
    if (prescriber) {
      const settings = await this.lab.settings(db);
      const percent = p.commissionPercent ?? applicableCommissionPercent(prescriber, settings.prescriberCommissionPercent);
      const commission = commissionCents(amount, percent.toFixed(2));
      if (commission > 0) {
        const name = formatPrescriberName(prescriber);
        await this.createEntry(db, {
          journal: 'OD',
          at: p.receivedAt,
          label: `Rétrocession ${percent.toFixed(2)} % — ${name} (${p.number})`,
          reference: p.number,
          source: { type: 'COMMISSION', id: p.id },
          createdById: p.receivedById,
          lines: [
            { account: SYSTEM_ACCOUNTS.COMMISSION_EXPENSE, label: name, debit: commission },
            { account: SYSTEM_ACCOUNTS.COMMISSION_PAYABLE, label: name, credit: commission },
          ],
        });
      }
    }
  }

  async cancelPayment(db: Db, paymentId: string): Promise<void> {
    const p = await db.payment.findUnique({ where: { id: paymentId }, select: { number: true, cancelledAt: true, cancelledById: true } });
    if (!p?.cancelledAt) return;
    await this.postPayment(db, paymentId); // garantit l'écriture d'origine (reprise)
    await this.reverseSource(db, 'PAYMENT', 'PAYMENT_CANCEL', paymentId, p.cancelledAt, `Annulation de l’encaissement ${p.number}`, p.cancelledById);
    await this.reverseSource(db, 'COMMISSION', 'COMMISSION_CANCEL', paymentId, p.cancelledAt, `Annulation de la rétrocession sur ${p.number}`, p.cancelledById);
  }

  // --- Rétrocessions versées ---------------------------------------------------------

  async postPayout(db: Db, payoutId: string): Promise<void> {
    const v = await db.prescriberPayout.findUnique({ where: { id: payoutId }, include: { prescriber: true, cashSession: { select: { baseCurrency: true } } } });
    if (!v) return;
    const base = v.cashSession?.baseCurrency ?? (await this.lab.settings(db)).currency;
    const foreign = v.currency !== base;
    const t = treasuryFor(v.method, v.currency, base);
    const name = formatPrescriberName(v.prescriber);
    const amount = cents(v.amount);
    await this.createEntry(db, {
      journal: t.journal,
      at: v.paidAt,
      label: `Versement de rétrocession ${v.number} — ${name}`,
      reference: v.number,
      source: { type: 'PAYOUT', id: v.id },
      cashSessionId: v.cashSessionId,
      createdById: v.paidById,
      lines: [
        { account: SYSTEM_ACCOUNTS.COMMISSION_PAYABLE, label: name, debit: amount },
        {
          account: t.account,
          label: `${PAYMENT_METHOD_LABELS[v.method]} ${v.currency}`,
          credit: amount,
          currency: foreign ? v.currency : null,
          foreign: foreign ? cents(v.tenderedAmount) : null,
        },
      ],
    });
  }

  async cancelPayout(db: Db, payoutId: string): Promise<void> {
    const v = await db.prescriberPayout.findUnique({ where: { id: payoutId }, select: { number: true, cancelledAt: true, cancelledById: true } });
    if (!v?.cancelledAt) return;
    await this.postPayout(db, payoutId);
    await this.reverseSource(db, 'PAYOUT', 'PAYOUT_CANCEL', payoutId, v.cancelledAt, `Annulation du versement ${v.number}`, v.cancelledById);
  }

  // --- Opérations de caisse ----------------------------------------------------------

  async postCashOperation(db: Db, operationId: string): Promise<{ id: string; number: string } | null> {
    const o = await db.cashOperation.findUnique({
      where: { id: operationId },
      include: { category: { include: { account: { select: { number: true } } } }, cashSession: { select: { baseCurrency: true } } },
    });
    if (!o) return null;
    const base = o.cashSession?.baseCurrency ?? (await this.lab.settings(db)).currency;
    const foreign = o.currency !== base;
    const t = treasuryFor(o.method, o.currency, base);
    const amount = cents(o.amount);
    const treasury: LineSpec = {
      account: t.account,
      label: `${PAYMENT_METHOD_LABELS[o.method]} ${o.currency}`,
      currency: foreign ? o.currency : null,
      foreign: foreign ? cents(o.tenderedAmount) : null,
    };
    const counter: LineSpec = { account: o.category.account.number, label: `${o.category.label} — ${o.counterparty}` };
    if (o.direction === 'OUT') {
      counter.debit = amount;
      treasury.credit = amount;
    } else {
      treasury.debit = amount;
      counter.credit = amount;
    }
    return this.createEntry(db, {
      journal: t.journal,
      at: o.performedAt,
      label: `${o.number} — ${o.category.label} : ${o.description}`,
      reference: o.documentRef ? `${o.number} / ${o.documentRef}` : o.number,
      source: { type: 'CASH_OPERATION', id: o.id },
      cashSessionId: o.cashSessionId,
      createdById: o.performedById,
      lines: o.direction === 'OUT' ? [counter, treasury] : [treasury, counter],
    });
  }

  async cancelCashOperation(db: Db, operationId: string): Promise<void> {
    const o = await db.cashOperation.findUnique({ where: { id: operationId }, select: { number: true, cancelledAt: true, cancelledById: true } });
    if (!o?.cancelledAt) return;
    await this.postCashOperation(db, operationId);
    await this.reverseSource(db, 'CASH_OPERATION', 'CASH_OPERATION_CANCEL', operationId, o.cancelledAt, `Annulation de l’opération ${o.number}`, o.cancelledById);
  }

  // --- Clôture de caisse ---------------------------------------------------------------

  /** Écarts de clôture : manquant en charge (658), excédent en produit (758), par devise. */
  async postSessionClose(db: Db, sessionId: string): Promise<void> {
    const s = await db.cashSession.findUnique({ where: { id: sessionId } });
    if (!s || s.status !== 'CLOSED' || !s.closedAt) return;
    const lines: LineSpec[] = [];
    const add = (diffBase: number, cashAccount: string, currency: string | null, foreign: number | null) => {
      if (diffBase === 0) return;
      const abs = Math.abs(diffBase);
      const cash: LineSpec = { account: cashAccount, label: `Écart de caisse ${currency ?? s.baseCurrency}`, currency, foreign };
      if (diffBase < 0) {
        lines.push({ account: SYSTEM_ACCOUNTS.CASH_SHORTAGE, label: 'Manquant de caisse', debit: abs }, { ...cash, credit: abs });
      } else {
        lines.push({ ...cash, debit: abs }, { account: SYSTEM_ACCOUNTS.CASH_SURPLUS, label: 'Excédent de caisse', credit: abs });
      }
    };
    add(cents(s.difference), SYSTEM_ACCOUNTS.CASH_BASE, null, null);
    const diffSecondary = cents(s.differenceSecondary);
    if (s.secondaryCurrency && diffSecondary !== 0) {
      const settings = await this.lab.settings(db);
      const day = labPeriods(s.closedAt, settings.timezone).isoDate;
      const rate = await db.exchangeRate.findFirst({ where: { effectiveDate: { lte: new Date(`${day}T00:00:00Z`) } }, orderBy: { effectiveDate: 'desc' } });
      if (rate) {
        const baseCents = convertCents(Math.abs(diffSecondary), s.secondaryCurrency, s.baseCurrency, rate.cdfPerUsd.toFixed(4));
        add(Math.sign(diffSecondary) * baseCents, SYSTEM_ACCOUNTS.CASH_SECONDARY, s.secondaryCurrency, Math.abs(diffSecondary));
      } else {
        this.logger.warn(`Session ${s.number} : écart en ${s.secondaryCurrency} non comptabilisé (aucun taux de change).`);
      }
    }
    if (lines.length === 0) return;
    await this.createEntry(db, {
      journal: 'CA',
      at: s.closedAt,
      label: `Écart de clôture de la session ${s.number}${s.closingNote ? ` : ${s.closingNote}` : ''}`,
      reference: s.number,
      source: { type: 'SESSION_CLOSE', id: s.id },
      cashSessionId: s.id,
      createdById: s.cashierId,
      lines,
    });
  }

  // --- Reprise de l'historique ---------------------------------------------------------

  /** Documents de caisse sans écriture (reprise de l'historique en attente). */
  async unposted(db: Db = this.prisma): Promise<{ payments: number; payouts: number; cashSessions: number; cashOperations: number }> {
    const rows = await db.$queryRaw<{ payments: number; payouts: number; sessions: number; operations: number }[]>`
      SELECT
        ((SELECT count(*) FROM "payments" p WHERE NOT EXISTS (SELECT 1 FROM "journal_entries" e WHERE e."source_type" = 'PAYMENT' AND e."source_id" = p."id"))
         + (SELECT count(*) FROM "payments" p WHERE p."cancelled_at" IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM "journal_entries" e WHERE e."source_type" = 'PAYMENT_CANCEL' AND e."source_id" = p."id")))::int AS payments,
        ((SELECT count(*) FROM "prescriber_payouts" v WHERE NOT EXISTS (SELECT 1 FROM "journal_entries" e WHERE e."source_type" = 'PAYOUT' AND e."source_id" = v."id"))
         + (SELECT count(*) FROM "prescriber_payouts" v WHERE v."status" = 'CANCELLED'
              AND NOT EXISTS (SELECT 1 FROM "journal_entries" e WHERE e."source_type" = 'PAYOUT_CANCEL' AND e."source_id" = v."id")))::int AS payouts,
        (SELECT count(*) FROM "cash_sessions" s WHERE s."status" = 'CLOSED'
              AND (COALESCE(s."difference", 0) <> 0 OR COALESCE(s."difference_secondary", 0) <> 0)
              AND NOT EXISTS (SELECT 1 FROM "journal_entries" e WHERE e."source_type" = 'SESSION_CLOSE' AND e."source_id" = s."id"))::int AS sessions,
        ((SELECT count(*) FROM "cash_operations" o WHERE NOT EXISTS (SELECT 1 FROM "journal_entries" e WHERE e."source_type" = 'CASH_OPERATION' AND e."source_id" = o."id"))
         + (SELECT count(*) FROM "cash_operations" o WHERE o."status" = 'CANCELLED'
              AND NOT EXISTS (SELECT 1 FROM "journal_entries" e WHERE e."source_type" = 'CASH_OPERATION_CANCEL' AND e."source_id" = o."id")))::int AS operations`;
    const r = rows[0];
    return { payments: r.payments, payouts: r.payouts, cashSessions: r.sessions, cashOperations: r.operations };
  }

  /**
   * Comptabilise, dans l'ordre chronologique, tous les documents de caisse qui n'ont pas encore d'écriture.
   * Chaque document dans sa propre transaction. Une seule reprise à la fois ; la contrainte d'unicité de la source
   * protège en plus contre toute double comptabilisation (une écriture concurrente fait échouer la seconde).
   */
  async backfill(): Promise<{ posted: number; failed: number; skipped: boolean }> {
    if (this.backfillRunning) return { posted: 0, failed: 0, skipped: true };
    this.backfillRunning = true;
    try {
      const events = await this.prisma.$queryRaw<{ kind: string; id: string; at: Date }[]>`
        SELECT 'PAYMENT' AS kind, p."id", p."received_at" AS at FROM "payments" p
          WHERE NOT EXISTS (SELECT 1 FROM "journal_entries" e WHERE e."source_type" = 'PAYMENT' AND e."source_id" = p."id")
        UNION ALL
        SELECT 'PAYMENT_CANCEL', p."id", p."cancelled_at" FROM "payments" p WHERE p."cancelled_at" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "journal_entries" e WHERE e."source_type" = 'PAYMENT_CANCEL' AND e."source_id" = p."id")
        UNION ALL
        SELECT 'PAYOUT', v."id", v."paid_at" FROM "prescriber_payouts" v
          WHERE NOT EXISTS (SELECT 1 FROM "journal_entries" e WHERE e."source_type" = 'PAYOUT' AND e."source_id" = v."id")
        UNION ALL
        SELECT 'PAYOUT_CANCEL', v."id", v."cancelled_at" FROM "prescriber_payouts" v WHERE v."status" = 'CANCELLED'
          AND NOT EXISTS (SELECT 1 FROM "journal_entries" e WHERE e."source_type" = 'PAYOUT_CANCEL' AND e."source_id" = v."id")
        UNION ALL
        SELECT 'CASH_OPERATION', o."id", o."performed_at" FROM "cash_operations" o
          WHERE NOT EXISTS (SELECT 1 FROM "journal_entries" e WHERE e."source_type" = 'CASH_OPERATION' AND e."source_id" = o."id")
        UNION ALL
        SELECT 'CASH_OPERATION_CANCEL', o."id", o."cancelled_at" FROM "cash_operations" o WHERE o."status" = 'CANCELLED'
          AND NOT EXISTS (SELECT 1 FROM "journal_entries" e WHERE e."source_type" = 'CASH_OPERATION_CANCEL' AND e."source_id" = o."id")
        UNION ALL
        SELECT 'SESSION_CLOSE', s."id", s."closed_at" FROM "cash_sessions" s WHERE s."status" = 'CLOSED'
          AND (COALESCE(s."difference", 0) <> 0 OR COALESCE(s."difference_secondary", 0) <> 0)
          AND NOT EXISTS (SELECT 1 FROM "journal_entries" e WHERE e."source_type" = 'SESSION_CLOSE' AND e."source_id" = s."id")
        ORDER BY at ASC`;
      let posted = 0;
      let failed = 0;
      for (const ev of events) {
        try {
          await this.prisma.$transaction(async (tx) => {
            switch (ev.kind) {
              case 'PAYMENT':
                return this.postPayment(tx, ev.id);
              case 'PAYMENT_CANCEL':
                return this.cancelPayment(tx, ev.id);
              case 'PAYOUT':
                return this.postPayout(tx, ev.id);
              case 'PAYOUT_CANCEL':
                return this.cancelPayout(tx, ev.id);
              case 'CASH_OPERATION':
                return this.postCashOperation(tx, ev.id);
              case 'CASH_OPERATION_CANCEL':
                return this.cancelCashOperation(tx, ev.id);
              case 'SESSION_CLOSE':
                return this.postSessionClose(tx, ev.id);
            }
          });
          posted++;
        } catch (err) {
          failed++;
          this.logger.error(`Reprise comptable : ${ev.kind} ${ev.id} non comptabilisé : ${(err as Error).message}`);
        }
      }
      if (events.length > 0) this.logger.log(`Reprise comptable : ${posted} document(s) comptabilisé(s), ${failed} en échec.`);
      return { posted, failed, skipped: false };
    } finally {
      this.backfillRunning = false;
    }
  }
}
