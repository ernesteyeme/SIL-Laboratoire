import { Injectable } from '@nestjs/common';
import { normalizeText, toCents, type ListCashSessionsQuery, type ListInvoicesQuery } from '@lims/shared';
import type { PaymentMethod, Prisma } from '../../generated/prisma/client';
import { skipTake } from '../../core/common/pagination';
import { patientCodeWhere } from '../../core/common/patient-search';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';

export const invoiceListInclude = {
  order: { select: { id: true, number: true, facilityName: true, samples: { select: { number: true, replacedBy: { select: { id: true } } }, orderBy: { createdAt: 'asc' } } } },
  patient: true,
} as const satisfies Prisma.InvoiceInclude;

export const invoiceDetailInclude = {
  ...invoiceListInclude,
  lines: { orderBy: { label: 'asc' } },
  payments: { include: { cashSession: { select: { number: true } } }, orderBy: { receivedAt: 'asc' } },
} as const satisfies Prisma.InvoiceInclude;

export type InvoiceListRow = Prisma.InvoiceGetPayload<{ include: typeof invoiceListInclude }>;
export type InvoiceDetailRow = Prisma.InvoiceGetPayload<{ include: typeof invoiceDetailInclude }>;

@Injectable()
export class BillingRepository {
  constructor(private readonly prisma: PrismaService) {}

  async lock(table: 'invoices' | 'payments' | 'cash_sessions' | 'prescribers', id: string, db: Db): Promise<void> {
    await db.$queryRawUnsafe(`SELECT 1 FROM "${table}" WHERE "id" = $1::uuid FOR UPDATE`, id);
  }

  // --- Factures ----------------------------------------------------------------

  findInvoice(id: string, db: Db = this.prisma): Promise<InvoiceDetailRow | null> {
    return db.invoice.findUnique({ where: { id }, include: invoiceDetailInclude });
  }

  findInvoiceByOrder(orderId: string, db: Db = this.prisma) {
    return db.invoice.findUnique({ where: { orderId } });
  }

  /** @param period bornes [début, fin[ (instants UTC des jours locaux) */
  async listInvoices(query: ListInvoicesQuery, period?: { start?: Date; end?: Date }): Promise<[InvoiceListRow[], number]> {
    const tokens = query.q ? normalizeText(query.q).split(' ').filter(Boolean) : [];
    const where: Prisma.InvoiceWhereInput = {
      status: query.outstanding ? { in: ['UNPAID', 'PARTIALLY_PAID'] } : query.status,
      createdAt: period?.start || period?.end ? { gte: period.start, lt: period.end } : undefined,
      OR: query.q
        ? [
            { number: { contains: query.q.trim(), mode: 'insensitive' } },
            { order: { number: { contains: query.q.trim(), mode: 'insensitive' } } },
            { patient: patientCodeWhere(query.q) },
            ...(tokens.length > 0 ? [{ patient: { AND: tokens.map((t) => ({ searchName: { contains: t } })) } }] : []),
          ]
        : undefined,
    };
    return this.prisma.$transaction([
      this.prisma.invoice.findMany({ where, include: invoiceListInclude, orderBy: { createdAt: 'desc' }, ...skipTake(query) }),
      this.prisma.invoice.count({ where }),
    ]);
  }

  createInvoice(data: Prisma.InvoiceUncheckedCreateInput, db: Db) {
    return db.invoice.create({ data });
  }

  updateInvoice(id: string, data: Prisma.InvoiceUncheckedUpdateInput, db: Db) {
    return db.invoice.update({ where: { id }, data });
  }

  createLines(data: Prisma.InvoiceLineCreateManyInput[], db: Db) {
    return db.invoiceLine.createMany({ data });
  }

  // --- Paiements ---------------------------------------------------------------

  findPayment(id: string, db: Db = this.prisma) {
    return db.payment.findUnique({ where: { id }, include: { cashSession: true } });
  }

  createPayment(data: Prisma.PaymentUncheckedCreateInput, db: Db) {
    return db.payment.create({ data, include: { cashSession: { select: { number: true } } } });
  }

  updatePayment(id: string, data: Prisma.PaymentUncheckedUpdateInput, db: Db) {
    return db.payment.update({ where: { id }, data });
  }

  /** Prescripteur de la demande facturée et sa rétrocession (null si demande sans prescripteur). */
  async findOrderPrescriberRate(orderId: string, db: Db) {
    const order = await db.labOrder.findUnique({
      where: { id: orderId },
      select: { prescriber: { select: { id: true, commissionEnabled: true, commissionPercent: true } } },
    });
    return order?.prescriber ?? null;
  }

  /** Somme des paiements non annulés d'une facture, en chaîne décimale. */
  async sumActivePayments(invoiceId: string, db: Db): Promise<string> {
    const r = await db.payment.aggregate({ where: { invoiceId, cancelledAt: null }, _sum: { amount: true } });
    return r._sum.amount?.toFixed(2) ?? '0.00';
  }

  // --- Sessions de caisse --------------------------------------------------------

  findOpenSession(cashierId: string, db: Db = this.prisma) {
    return db.cashSession.findFirst({ where: { cashierId, status: 'OPEN' } });
  }

  findSession(id: string, db: Db = this.prisma) {
    return db.cashSession.findUnique({ where: { id } });
  }

  createSession(data: Prisma.CashSessionUncheckedCreateInput, db: Db) {
    return db.cashSession.create({ data });
  }

  updateSession(id: string, data: Prisma.CashSessionUncheckedUpdateInput, db: Db) {
    return db.cashSession.update({ where: { id }, data });
  }

  /** @param period bornes [début, fin[ (instants UTC des jours locaux) */
  async listSessions(query: ListCashSessionsQuery, cashierId?: string, period?: { start?: Date; end?: Date }) {
    const where: Prisma.CashSessionWhereInput = {
      cashierId,
      openedAt: period?.start || period?.end ? { gte: period.start, lt: period.end } : undefined,
    };
    return this.prisma.$transaction([
      this.prisma.cashSession.findMany({ where, orderBy: { openedAt: 'desc' }, ...skipTake(query) }),
      this.prisma.cashSession.count({ where }),
    ]);
  }

  /** Totaux par moyen de paiement et devise remise (paiements non annulés), monnaie rendue et nombre d'annulations. */
  async sessionTotals(
    sessionId: string,
    db: Db = this.prisma,
  ): Promise<{
    byMethod: { method: PaymentMethod; currency: string; count: number; tendered: string; applied: string }[];
    cancelledCount: number;
    changeCents: number;
    changeSecondaryCents: number;
    cashPayouts: { currency: string; count: number; amount: string }[];
    cashOperations: { direction: 'IN' | 'OUT'; currency: string; count: number; amount: string }[];
  }> {
    const [session, groups, cancelledCount, change, payouts, operations] = await Promise.all([
      db.cashSession.findUnique({ where: { id: sessionId }, select: { baseCurrency: true } }),
      db.payment.groupBy({
        by: ['method', 'currency'],
        where: { cashSessionId: sessionId, cancelledAt: null },
        _sum: { amount: true, tenderedAmount: true },
        _count: { _all: true },
        orderBy: [{ method: 'asc' }, { currency: 'asc' }],
      }),
      db.payment.count({ where: { cashSessionId: sessionId, cancelledAt: { not: null } } }),
      db.payment.groupBy({
        by: ['changeCurrency'],
        where: { cashSessionId: sessionId, cancelledAt: null },
        _sum: { changeAmount: true },
        orderBy: { changeCurrency: 'asc' },
      }),
      db.prescriberPayout.groupBy({
        by: ['currency'],
        where: { cashSessionId: sessionId, method: 'CASH', status: 'RECORDED' },
        _sum: { tenderedAmount: true },
        _count: { _all: true },
        orderBy: { currency: 'asc' },
      }),
      db.cashOperation.groupBy({
        by: ['direction', 'currency'],
        where: { cashSessionId: sessionId, method: 'CASH', status: 'RECORDED' },
        _sum: { tenderedAmount: true },
        _count: { _all: true },
        orderBy: [{ direction: 'asc' }, { currency: 'asc' }],
      }),
    ]);
    return {
      byMethod: groups.map((g) => ({
        method: g.method,
        currency: g.currency,
        count: g._count._all,
        tendered: g._sum.tenderedAmount?.toFixed(2) ?? '0.00',
        applied: g._sum.amount?.toFixed(2) ?? '0.00',
      })),
      cancelledCount,
      // Monnaie rendue par devise : devise de base d'un côté, devise secondaire de l'autre.
      changeCents: change
        .filter((c) => c.changeCurrency === session?.baseCurrency)
        .reduce((sum, c) => sum + toCents(c._sum.changeAmount?.toFixed(2) ?? '0'), 0),
      changeSecondaryCents: change
        .filter((c) => c.changeCurrency !== session?.baseCurrency)
        .reduce((sum, c) => sum + toCents(c._sum.changeAmount?.toFixed(2) ?? '0'), 0),
      cashPayouts: payouts.map((p) => ({
        currency: p.currency,
        count: p._count._all,
        amount: p._sum.tenderedAmount?.toFixed(2) ?? '0.00',
      })),
      cashOperations: operations.map((o) => ({
        direction: o.direction,
        currency: o.currency,
        count: o._count._all,
        amount: o._sum.tenderedAmount?.toFixed(2) ?? '0.00',
      })),
    };
  }

  sessionPayments(sessionId: string) {
    return this.prisma.payment.findMany({
      where: { cashSessionId: sessionId },
      include: {
        cashSession: { select: { number: true } },
        invoice: { select: { number: true, order: { select: { number: true } }, patient: true } },
      },
      orderBy: { receivedAt: 'asc' },
    });
  }
}
