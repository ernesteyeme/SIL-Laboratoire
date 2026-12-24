import { Injectable } from '@nestjs/common';
import { parseIsoDate, type CommissionBalanceFilter, type ListPayoutsQuery } from '@lims/shared';
import { Prisma } from '../../generated/prisma/client';
import { skipTake } from '../../core/common/pagination';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';

/**
 * Période de calcul :
 *  - `start` / `end` : instants UTC [début, fin[ des jours locaux (filtre des encaissements, `received_at`) ;
 *  - `from` / `to`   : jours « AAAA-MM-JJ » (filtre des versements, dont la période couverte est en DATE).
 */
export interface CommissionPeriod {
  start: Date;
  end: Date;
  from: string;
  to: string;
}

/** Montants renvoyés en texte par PostgreSQL (jamais de virgule flottante). */
export interface SummaryRow {
  prescriber_id: string;
  title: string | null;
  last_name: string;
  first_name: string | null;
  specialty: string | null;
  facility: string | null;
  phone: string | null;
  is_active: boolean;
  commission_enabled: boolean;
  commission_percent: string | null;
  exam_count: number;
  invoice_count: number;
  collected: string;
  share_percent: string;
  commission_due: string;
  paid: string;
  balance: string;
  overall_balance: string;
}

export interface BalanceRow {
  period_due: string;
  period_paid: string;
  overall_due: string;
  overall_paid: string;
}

export interface StatementLineRow {
  payment_number: string;
  received_at: Date;
  invoice_number: string;
  order_number: string;
  patient_last_name: string;
  patient_middle_name: string | null;
  patient_first_name: string | null;
  amount: string;
  commission_percent: string;
  commission_amount: string;
}

export const payoutInclude = {
  prescriber: { select: { id: true, title: true, lastName: true, firstName: true } },
  cashSession: { select: { number: true } },
} as const satisfies Prisma.PrescriberPayoutInclude;

export type PayoutRow = Prisma.PrescriberPayoutGetPayload<{ include: typeof payoutInclude }>;

/**
 * Requêtes de la collaboration médecin.
 * Les encaissements viennent de la vue `v_prescriber_commission_payments` (une ligne par paiement valide) :
 * une facture = une demande = un prescripteur, donc aucun double comptage, même en paiements partiels.
 */
@Injectable()
export class PrescriberCommissionsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Verrou de ligne du prescripteur : sérialise les versements concurrents pour un même médecin. */
  async lockPrescriber(id: string, db: Db): Promise<void> {
    await db.$queryRaw`SELECT 1 FROM "prescribers" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  async lockPayout(id: string, db: Db): Promise<void> {
    await db.$queryRaw`SELECT 1 FROM "prescriber_payouts" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  /** Recettes totales du laboratoire sur la période (dénominateur de la part de chaque prescripteur). */
  async labCollected(p: CommissionPeriod, db: Db = this.prisma): Promise<string> {
    const rows = await db.$queryRaw<{ total: string }[]>`
      SELECT COALESCE(SUM(v."amount"), 0)::text AS total
      FROM "v_prescriber_commission_payments" v
      WHERE v."received_at" >= ${p.start} AND v."received_at" < ${p.end}`;
    return rows[0]?.total ?? '0';
  }

  /**
   * Tableau récapitulatif par prescripteur sur la période :
   * examens et factures encaissés, montant perçu, part des recettes, rétrocession due,
   * versé (versements dont la période couverte est incluse dans la période), reste à payer,
   * et solde tous temps confondus.
   */
  async summary(p: CommissionPeriod, prescriberId: string | undefined, status: CommissionBalanceFilter, db: Db = this.prisma): Promise<SummaryRow[]> {
    const prescriberFilter = prescriberId ? Prisma.sql`AND pr."id" = ${prescriberId}::uuid` : Prisma.empty;
    const statusFilter =
      status === 'settled' ? Prisma.sql`WHERE r."balance" <= 0` : status === 'outstanding' ? Prisma.sql`WHERE r."balance" > 0` : Prisma.empty;

    return db.$queryRaw<SummaryRow[]>`
      WITH v AS (
        SELECT * FROM "v_prescriber_commission_payments"
        WHERE "received_at" >= ${p.start} AND "received_at" < ${p.end}
      ),
      lab AS (
        SELECT COALESCE(SUM("amount"), 0) AS total FROM v
      ),
      enc AS (
        SELECT "prescriber_id",
               SUM("amount")               AS collected,
               SUM("commission_amount")    AS due,
               COUNT(DISTINCT "invoice_id") AS invoices
        FROM v WHERE "prescriber_id" IS NOT NULL
        GROUP BY "prescriber_id"
      ),
      exams AS (
        SELECT d."prescriber_id", COUNT(il."id") AS exams
        FROM (SELECT DISTINCT "prescriber_id", "invoice_id" FROM v WHERE "prescriber_id" IS NOT NULL) d
        JOIN "invoice_lines" il ON il."invoice_id" = d."invoice_id"
        GROUP BY d."prescriber_id"
      ),
      paid AS (
        SELECT "prescriber_id", SUM("amount") AS paid
        FROM "prescriber_payouts"
        WHERE "status" = 'RECORDED' AND "period_start" >= ${p.from}::date AND "period_end" <= ${p.to}::date
        GROUP BY "prescriber_id"
      ),
      overall_due AS (
        SELECT "prescriber_id", SUM("commission_amount") AS due
        FROM "v_prescriber_commission_payments" WHERE "prescriber_id" IS NOT NULL
        GROUP BY "prescriber_id"
      ),
      overall_paid AS (
        SELECT "prescriber_id", SUM("amount") AS paid
        FROM "prescriber_payouts" WHERE "status" = 'RECORDED'
        GROUP BY "prescriber_id"
      ),
      r AS (
        SELECT pr."id" AS prescriber_id, pr."title", pr."last_name", pr."first_name", pr."specialty", pr."facility",
               pr."phone", pr."is_active", pr."commission_enabled", pr."commission_percent",
               COALESCE(exams."exams", 0)                          AS exam_count,
               COALESCE(enc."invoices", 0)                         AS invoice_count,
               COALESCE(enc."collected", 0)                        AS collected,
               CASE WHEN lab."total" > 0 THEN ROUND(COALESCE(enc."collected", 0) * 100 / lab."total", 2) ELSE 0 END AS share_percent,
               COALESCE(enc."due", 0)                              AS commission_due,
               COALESCE(paid."paid", 0)                            AS paid,
               COALESCE(enc."due", 0) - COALESCE(paid."paid", 0)   AS balance,
               COALESCE(od."due", 0) - COALESCE(op."paid", 0)      AS overall_balance
        FROM "prescribers" pr
        CROSS JOIN lab
        LEFT JOIN enc ON enc."prescriber_id" = pr."id"
        LEFT JOIN exams ON exams."prescriber_id" = pr."id"
        LEFT JOIN paid ON paid."prescriber_id" = pr."id"
        LEFT JOIN overall_due od ON od."prescriber_id" = pr."id"
        LEFT JOIN overall_paid op ON op."prescriber_id" = pr."id"
        WHERE (enc."prescriber_id" IS NOT NULL OR paid."prescriber_id" IS NOT NULL)
        ${prescriberFilter}
      )
      SELECT r."prescriber_id", r."title", r."last_name", r."first_name", r."specialty", r."facility", r."phone", r."is_active",
             r."commission_enabled", r."commission_percent"::text AS commission_percent,
             r."exam_count"::int AS exam_count, r."invoice_count"::int AS invoice_count,
             r."collected"::text AS collected, r."share_percent"::text AS share_percent,
             r."commission_due"::text AS commission_due, r."paid"::text AS paid,
             r."balance"::text AS balance, r."overall_balance"::text AS overall_balance
      FROM r
      ${statusFilter}
      ORDER BY r."balance" DESC, r."collected" DESC, r."last_name" ASC`;
  }

  /** Dû et versé d'un prescripteur, sur une période et tous temps confondus (contrôle avant versement). */
  async balances(prescriberId: string, p: CommissionPeriod, db: Db): Promise<BalanceRow> {
    const rows = await db.$queryRaw<BalanceRow[]>`
      SELECT
        (SELECT COALESCE(SUM("commission_amount"), 0) FROM "v_prescriber_commission_payments"
          WHERE "prescriber_id" = ${prescriberId}::uuid AND "received_at" >= ${p.start} AND "received_at" < ${p.end})::text AS period_due,
        (SELECT COALESCE(SUM("amount"), 0) FROM "prescriber_payouts"
          WHERE "prescriber_id" = ${prescriberId}::uuid AND "status" = 'RECORDED'
            AND "period_start" >= ${p.from}::date AND "period_end" <= ${p.to}::date)::text AS period_paid,
        (SELECT COALESCE(SUM("commission_amount"), 0) FROM "v_prescriber_commission_payments"
          WHERE "prescriber_id" = ${prescriberId}::uuid)::text AS overall_due,
        (SELECT COALESCE(SUM("amount"), 0) FROM "prescriber_payouts"
          WHERE "prescriber_id" = ${prescriberId}::uuid AND "status" = 'RECORDED')::text AS overall_paid`;
    return rows[0];
  }

  /** Détail des encaissements d'un prescripteur sur la période (relevé). */
  statementLines(prescriberId: string, p: CommissionPeriod): Promise<StatementLineRow[]> {
    return this.prisma.$queryRaw<StatementLineRow[]>`
      SELECT v."payment_number", v."received_at", v."invoice_number", v."order_number",
             pa."last_name" AS patient_last_name, pa."middle_name" AS patient_middle_name, pa."first_name" AS patient_first_name,
             v."amount"::text AS amount, v."commission_percent"::text AS commission_percent, v."commission_amount"::text AS commission_amount
      FROM "v_prescriber_commission_payments" v
      JOIN "patients" pa ON pa."id" = v."patient_id"
      WHERE v."prescriber_id" = ${prescriberId}::uuid AND v."received_at" >= ${p.start} AND v."received_at" < ${p.end}
      ORDER BY v."received_at" ASC`;
  }

  findPrescriber(id: string, db: Db = this.prisma) {
    return db.prescriber.findUnique({ where: { id } });
  }

  updatePrescriberRate(id: string, data: { commissionEnabled: boolean; commissionPercent: string | null }, db: Db) {
    return db.prescriber.update({ where: { id }, data });
  }

  updateDefaultRate(percent: string, actorId: string, db: Db) {
    return db.labSettings.update({ where: { id: 1 }, data: { prescriberCommissionPercent: percent, updatedById: actorId } });
  }

  // --- Versements ---------------------------------------------------------------

  findPayout(id: string, db: Db = this.prisma): Promise<PayoutRow | null> {
    return db.prescriberPayout.findUnique({ where: { id }, include: payoutInclude });
  }

  findPayoutByRequestKey(requestKey: string, db: Db): Promise<PayoutRow | null> {
    return db.prescriberPayout.findUnique({ where: { requestKey }, include: payoutInclude });
  }

  createPayout(data: Prisma.PrescriberPayoutUncheckedCreateInput, db: Db): Promise<PayoutRow> {
    return db.prescriberPayout.create({ data, include: payoutInclude });
  }

  cancelPayout(id: string, actorId: string, reason: string, db: Db): Promise<PayoutRow> {
    return db.prescriberPayout.update({
      where: { id },
      data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: actorId, cancellationReason: reason },
      include: payoutInclude,
    });
  }

  /** Versements dont la période couverte est incluse dans [from ; to] (relevé). */
  payoutsInPeriod(prescriberId: string, from: string, to: string): Promise<PayoutRow[]> {
    return this.prisma.prescriberPayout.findMany({
      where: { prescriberId, periodStart: { gte: parseIsoDate(from) }, periodEnd: { lte: parseIsoDate(to) } },
      include: payoutInclude,
      orderBy: { paidAt: 'asc' },
    });
  }

  /** Historique des versements (tous statuts), le plus récent d'abord ; filtre sur la date du versement. */
  async listPayouts(query: ListPayoutsQuery, range?: { start: Date; end: Date }): Promise<[PayoutRow[], number]> {
    const where: Prisma.PrescriberPayoutWhereInput = {
      prescriberId: query.prescriberId,
      paidAt: range ? { gte: range.start, lt: range.end } : undefined,
    };
    return this.prisma.$transaction([
      this.prisma.prescriberPayout.findMany({ where, include: payoutInclude, orderBy: { paidAt: 'desc' }, ...skipTake(query) }),
      this.prisma.prescriberPayout.count({ where }),
    ]);
  }
}
