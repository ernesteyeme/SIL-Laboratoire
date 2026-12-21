import { Injectable } from '@nestjs/common';
import { parseIsoDate, type ListCashOperationsQuery, type ListEntriesQuery } from '@lims/shared';
import { Prisma } from '../../generated/prisma/client';
import { skipTake } from '../../core/common/pagination';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';

export const cashOperationInclude = {
  category: { include: { account: { select: { number: true } } } },
  cashSession: { select: { number: true } },
} as const satisfies Prisma.CashOperationInclude;
export type CashOperationRow = Prisma.CashOperationGetPayload<{ include: typeof cashOperationInclude }>;

export const entryInclude = {
  lines: { include: { account: { select: { id: true, number: true, label: true } } }, orderBy: { lineNo: 'asc' } },
  reversalOf: { select: { id: true, number: true } },
  reversedBy: { select: { id: true, number: true } },
} as const satisfies Prisma.JournalEntryInclude;
export type EntryRow = Prisma.JournalEntryGetPayload<{ include: typeof entryInclude }>;

/** Soldes par compte : ouverture (avant `from`) et mouvements de la période [from ; to]. Montants en texte. */
export interface AccountBalanceRow {
  number: string;
  label: string;
  class: number;
  open_debit: string;
  open_credit: string;
  debit: string;
  credit: string;
}

export interface LedgerLineRow {
  entry_id: string;
  entry_number: string;
  journal_code: string;
  entry_date: Date;
  entry_label: string;
  reference: string | null;
  source_type: string | null;
  account_number: string;
  account_label: string;
  line_label: string | null;
  debit: string;
  credit: string;
  currency: string | null;
  foreign_amount: string | null;
}

const dateOnly = (iso: string) => Prisma.sql`${iso}::date`;

@Injectable()
export class FinanceRepository {
  constructor(private readonly prisma: PrismaService) {}

  // --- Plan comptable et rubriques -------------------------------------------------------

  listAccounts(db: Db = this.prisma) {
    return db.account.findMany({ orderBy: { number: 'asc' } });
  }
  findAccount(id: string, db: Db = this.prisma) {
    return db.account.findUnique({ where: { id } });
  }
  findAccountByNumber(number: string, db: Db = this.prisma) {
    return db.account.findUnique({ where: { number } });
  }
  createAccount(data: Prisma.AccountUncheckedCreateInput, db: Db) {
    return db.account.create({ data });
  }
  updateAccount(id: string, data: Prisma.AccountUncheckedUpdateInput, db: Db) {
    return db.account.update({ where: { id }, data });
  }

  listCategories(db: Db = this.prisma) {
    return db.cashOperationCategory.findMany({ include: { account: { select: { id: true, number: true, label: true } } }, orderBy: [{ direction: 'asc' }, { sortOrder: 'asc' }, { label: 'asc' }] });
  }
  findCategory(id: string, db: Db = this.prisma) {
    return db.cashOperationCategory.findUnique({ where: { id }, include: { account: { select: { id: true, number: true, label: true, isActive: true, class: true } } } });
  }
  createCategory(data: Prisma.CashOperationCategoryUncheckedCreateInput, db: Db) {
    return db.cashOperationCategory.create({ data, include: { account: { select: { id: true, number: true, label: true } } } });
  }
  updateCategory(id: string, data: Prisma.CashOperationCategoryUncheckedUpdateInput, db: Db) {
    return db.cashOperationCategory.update({ where: { id }, data, include: { account: { select: { id: true, number: true, label: true } } } });
  }

  // --- Opérations de caisse ---------------------------------------------------------------

  findOperation(id: string, db: Db = this.prisma): Promise<CashOperationRow | null> {
    return db.cashOperation.findUnique({ where: { id }, include: cashOperationInclude });
  }
  findOperationByKey(requestKey: string, db: Db): Promise<CashOperationRow | null> {
    return db.cashOperation.findUnique({ where: { requestKey }, include: cashOperationInclude });
  }
  createOperation(data: Prisma.CashOperationUncheckedCreateInput, db: Db): Promise<CashOperationRow> {
    return db.cashOperation.create({ data, include: cashOperationInclude });
  }
  cancelOperation(id: string, actorId: string, reason: string, db: Db): Promise<CashOperationRow> {
    return db.cashOperation.update({
      where: { id },
      data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: actorId, cancellationReason: reason },
      include: cashOperationInclude,
    });
  }
  async lockOperation(id: string, db: Db): Promise<void> {
    await db.$queryRaw`SELECT 1 FROM "cash_operations" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }
  async listOperations(query: ListCashOperationsQuery, range?: { start: Date; end: Date }): Promise<[CashOperationRow[], number]> {
    const where: Prisma.CashOperationWhereInput = {
      direction: query.direction,
      categoryId: query.categoryId,
      performedAt: range ? { gte: range.start, lt: range.end } : undefined,
    };
    return this.prisma.$transaction([
      this.prisma.cashOperation.findMany({ where, include: cashOperationInclude, orderBy: { performedAt: 'desc' }, ...skipTake(query) }),
      this.prisma.cashOperation.count({ where }),
    ]);
  }
  entryForSource(sourceType: string, sourceId: string) {
    return this.prisma.journalEntry.findUnique({ where: { sourceType_sourceId: { sourceType, sourceId } }, select: { number: true } });
  }

  // --- Écritures et périodes ---------------------------------------------------------------

  findEntry(id: string, db: Db = this.prisma): Promise<EntryRow | null> {
    return db.journalEntry.findUnique({ where: { id }, include: entryInclude });
  }
  async listEntries(query: ListEntriesQuery): Promise<[EntryRow[], number]> {
    const where: Prisma.JournalEntryWhereInput = {
      journalCode: query.journalCode,
      entryDate: query.from || query.to ? { gte: query.from ? parseIsoDate(query.from) : undefined, lte: query.to ? parseIsoDate(query.to) : undefined } : undefined,
      OR: query.q
        ? [
            { number: { contains: query.q, mode: 'insensitive' } },
            { label: { contains: query.q, mode: 'insensitive' } },
            { reference: { contains: query.q, mode: 'insensitive' } },
          ]
        : undefined,
    };
    return this.prisma.$transaction([
      this.prisma.journalEntry.findMany({ where, include: entryInclude, orderBy: [{ entryDate: 'desc' }, { number: 'desc' }], ...skipTake(query) }),
      this.prisma.journalEntry.count({ where }),
    ]);
  }
  listPeriods(db: Db = this.prisma) {
    return db.accountingPeriod.findMany({ orderBy: { period: 'desc' } });
  }
  findPeriod(period: string, db: Db = this.prisma) {
    return db.accountingPeriod.findUnique({ where: { period } });
  }
  createPeriod(data: Prisma.AccountingPeriodUncheckedCreateInput, db: Db) {
    return db.accountingPeriod.create({ data });
  }
  deletePeriod(period: string, db: Db) {
    return db.accountingPeriod.delete({ where: { period } });
  }
  async lastEntryDate(): Promise<Date | null> {
    const r = await this.prisma.journalEntry.aggregate({ _max: { entryDate: true } });
    return r._max.entryDate;
  }

  // --- Requêtes des rapports comptables --------------------------------------------------------

  /** Soldes d'ouverture (avant `from`) et mouvements [from ; to] de chaque compte. */
  accountBalances(from: string, to: string): Promise<AccountBalanceRow[]> {
    return this.prisma.$queryRaw<AccountBalanceRow[]>`
      SELECT a."number", a."label", a."class",
             COALESCE(SUM(l."debit")  FILTER (WHERE e."entry_date" <  ${dateOnly(from)}), 0)::text AS open_debit,
             COALESCE(SUM(l."credit") FILTER (WHERE e."entry_date" <  ${dateOnly(from)}), 0)::text AS open_credit,
             COALESCE(SUM(l."debit")  FILTER (WHERE e."entry_date" >= ${dateOnly(from)}), 0)::text AS debit,
             COALESCE(SUM(l."credit") FILTER (WHERE e."entry_date" >= ${dateOnly(from)}), 0)::text AS credit
      FROM "accounts" a
      LEFT JOIN "journal_lines" l ON l."account_id" = a."id"
      LEFT JOIN "journal_entries" e ON e."id" = l."entry_id" AND e."entry_date" <= ${dateOnly(to)}
      GROUP BY a."id", a."number", a."label", a."class"
      ORDER BY a."number"`;
  }

  /** Lignes d'écritures de la période, filtrables par journal et par préfixe de compte. */
  ledgerLines(from: string, to: string, opts: { journal?: string; accountPrefix?: string; accountNumbers?: string[] } = {}): Promise<LedgerLineRow[]> {
    const journal = opts.journal ? Prisma.sql`AND e."journal_code" = ${opts.journal}` : Prisma.empty;
    const prefix = opts.accountPrefix ? Prisma.sql`AND a."number" LIKE ${`${opts.accountPrefix}%`}` : Prisma.empty;
    const numbers = opts.accountNumbers ? Prisma.sql`AND a."number" IN (${Prisma.join(opts.accountNumbers)})` : Prisma.empty;
    return this.prisma.$queryRaw<LedgerLineRow[]>`
      SELECT e."id" AS entry_id, e."number" AS entry_number, e."journal_code", e."entry_date", e."label" AS entry_label, e."reference",
             e."source_type", a."number" AS account_number, a."label" AS account_label, l."label" AS line_label,
             l."debit"::text AS debit, l."credit"::text AS credit, l."currency", l."foreign_amount"::text AS foreign_amount
      FROM "journal_lines" l
      JOIN "journal_entries" e ON e."id" = l."entry_id"
      JOIN "accounts" a ON a."id" = l."account_id"
      WHERE e."entry_date" BETWEEN ${dateOnly(from)} AND ${dateOnly(to)} ${journal} ${prefix} ${numbers}
      ORDER BY e."entry_date", e."created_at", e."number", l."line_no"`;
  }

  /** Solde d'un compte avant une date : en devise de base et, s'il y a lieu, en devise d'origine. */
  async accountOpening(number: string, before: string): Promise<{ base: string; foreign: string }> {
    const rows = await this.prisma.$queryRaw<{ base: string; foreign: string }[]>`
      SELECT COALESCE(SUM(l."debit" - l."credit"), 0)::text AS base,
             COALESCE(SUM(CASE WHEN l."debit" > 0 THEN COALESCE(l."foreign_amount", l."debit") ELSE -COALESCE(l."foreign_amount", l."credit") END), 0)::text AS foreign
      FROM "journal_lines" l
      JOIN "journal_entries" e ON e."id" = l."entry_id"
      JOIN "accounts" a ON a."id" = l."account_id"
      WHERE a."number" = ${number} AND e."entry_date" < ${dateOnly(before)}`;
    return rows[0];
  }

  // --- Requêtes du rapport financier (données de gestion) ---------------------------------------

  paymentsByMethod(start: Date, end: Date) {
    return this.prisma.$queryRaw<{ method: string; currency: string; count: number; tendered: string; amount: string }[]>`
      SELECT p."method"::text AS method, p."currency", count(*)::int AS count,
             SUM(p."tendered_amount")::text AS tendered, SUM(p."amount")::text AS amount
      FROM "payments" p
      WHERE p."cancelled_at" IS NULL AND p."received_at" >= ${start} AND p."received_at" < ${end}
      GROUP BY p."method", p."currency" ORDER BY SUM(p."amount") DESC`;
  }

  /** Encaissements ventilés au prorata des lignes de facture (service du laboratoire, examen). */
  revenueAllocation(start: Date, end: Date, by: 'section' | 'exam') {
    const key = by === 'section' ? Prisma.sql`COALESCE(sec."name", 'Non affecté')` : Prisma.sql`COALESCE(oi."exam_code" || ' — ' || oi."exam_name", il."label")`;
    const limit = by === 'exam' ? Prisma.sql`LIMIT 10` : Prisma.empty;
    return this.prisma.$queryRaw<{ label: string; exams: number; amount: string }[]>`
      WITH pay AS (
        SELECT p."invoice_id", SUM(p."amount") AS amount FROM "payments" p
        WHERE p."cancelled_at" IS NULL AND p."received_at" >= ${start} AND p."received_at" < ${end}
        GROUP BY p."invoice_id"
      ),
      tot AS (SELECT "invoice_id", SUM("amount") AS t FROM "invoice_lines" GROUP BY "invoice_id")
      SELECT ${key} AS label, count(DISTINCT il."id")::int AS exams,
             ROUND(SUM(pay."amount" * il."amount" / NULLIF(tot."t", 0)), 2)::text AS amount
      FROM pay
      JOIN "invoice_lines" il ON il."invoice_id" = pay."invoice_id"
      JOIN tot ON tot."invoice_id" = pay."invoice_id"
      LEFT JOIN "order_items" oi ON oi."id" = il."order_item_id"
      LEFT JOIN "exams" ex ON ex."id" = oi."exam_id"
      -- Ligne d'un bilan : service du premier examen du bilan
      LEFT JOIN LATERAL (
        SELECT e2."section_id" FROM "exam_panel_items" pi JOIN "exams" e2 ON e2."id" = pi."exam_id"
        WHERE pi."panel_id" = il."panel_id" ORDER BY pi."display_order" LIMIT 1
      ) ps ON il."panel_id" IS NOT NULL
      LEFT JOIN "lab_sections" sec ON sec."id" = COALESCE(ex."section_id", ps."section_id")
      GROUP BY 1 ORDER BY SUM(pay."amount" * il."amount" / NULLIF(tot."t", 0)) DESC NULLS LAST ${limit}`;
  }

  cashOperationsByCategory(start: Date, end: Date) {
    return this.prisma.$queryRaw<{ direction: 'IN' | 'OUT'; label: string; account: string; account_class: number; count: number; amount: string }[]>`
      SELECT o."direction"::text AS direction, c."label", a."number" AS account, a."class"::int AS account_class,
             count(*)::int AS count, SUM(o."amount")::text AS amount
      FROM "cash_operations" o
      JOIN "cash_operation_categories" c ON c."id" = o."category_id"
      JOIN "accounts" a ON a."id" = c."account_id"
      WHERE o."status" = 'RECORDED' AND o."performed_at" >= ${start} AND o."performed_at" < ${end}
      GROUP BY o."direction", c."label", a."number", a."class" ORDER BY o."direction", SUM(o."amount") DESC`;
  }

  async invoiceActivity(start: Date, end: Date) {
    const rows = await this.prisma.$queryRaw<{ invoices: number; total: string; discounts: string; third_party: string }[]>`
      SELECT count(*)::int AS invoices, COALESCE(SUM(i."total_amount"), 0)::text AS total,
             COALESCE(SUM(i."discount_amount"), 0)::text AS discounts, COALESCE(SUM(i."third_party_amount"), 0)::text AS third_party
      FROM "invoices" i
      WHERE i."status" <> 'CANCELLED' AND i."created_at" >= ${start} AND i."created_at" < ${end}`;
    return rows[0];
  }

  thirdPartyByPayer(start: Date, end: Date) {
    return this.prisma.$queryRaw<{ payer: string; invoices: number; amount: string }[]>`
      SELECT COALESCE(NULLIF(i."payer_name", ''), 'Non précisé') AS payer, count(*)::int AS invoices, SUM(i."third_party_amount")::text AS amount
      FROM "invoices" i
      WHERE i."status" <> 'CANCELLED' AND i."third_party_amount" > 0 AND i."created_at" >= ${start} AND i."created_at" < ${end}
      GROUP BY 1 ORDER BY SUM(i."third_party_amount") DESC`;
  }

  /** Factures dont la part patient n'est pas soldée (état à la date d'édition). */
  async patientReceivables() {
    const rows = await this.prisma.$queryRaw<{ invoices: number; amount: string }[]>`
      SELECT count(*)::int AS invoices, COALESCE(SUM(i."patient_amount" - i."paid_amount"), 0)::text AS amount
      FROM "invoices" i WHERE i."status" IN ('UNPAID', 'PARTIALLY_PAID')`;
    return rows[0];
  }

  async payoutsTotal(start: Date, end: Date): Promise<{ count: number; amount: string }> {
    const rows = await this.prisma.$queryRaw<{ count: number; amount: string }[]>`
      SELECT count(*)::int AS count, COALESCE(SUM("amount"), 0)::text AS amount
      FROM "prescriber_payouts" WHERE "status" = 'RECORDED' AND "paid_at" >= ${start} AND "paid_at" < ${end}`;
    return rows[0];
  }
}
