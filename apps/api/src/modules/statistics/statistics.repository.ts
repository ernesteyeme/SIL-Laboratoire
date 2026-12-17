import { Injectable } from '@nestjs/common';
import { normalizeText } from '@lims/shared';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';

type Num = number | string | null;
const n = (v: Num | bigint | { toString(): string } | undefined): number | null => (v === null || v === undefined ? null : Number(v));

export interface SectionPeriod {
  sectionId: string;
  start: Date;
  end: Date;
  timezone: string;
}

/** Statuts d'un examen reçu au laboratoire et non encore validé. */
const PENDING = Prisma.sql`('TO_ENTER', 'ENTERED', 'TECHNICAL_VALIDATED')`;

/**
 * Requêtes d'agrégation des rapports par service (SQL natif). Bornes : instants UTC des jours locaux du laboratoire.
 * Les demandes annulées sont exclues partout.
 */
@Injectable()
export class StatisticsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async activityTotals(p: SectionPeriod) {
    const [r] = await this.prisma.$queryRaw<
      { orders: number; patients: number; requested: number; validated: number; pending: number; received: number; rejected: number }[]
    >`
      SELECT
        (SELECT count(DISTINCT o."id")::int FROM "order_items" oi JOIN "exams" e ON e."id" = oi."exam_id" JOIN "lab_orders" o ON o."id" = oi."order_id"
          WHERE e."section_id" = ${p.sectionId}::uuid AND o."status" <> 'CANCELLED' AND o."created_at" >= ${p.start} AND o."created_at" < ${p.end}) AS orders,
        (SELECT count(DISTINCT o."patient_id")::int FROM "order_items" oi JOIN "exams" e ON e."id" = oi."exam_id" JOIN "lab_orders" o ON o."id" = oi."order_id"
          WHERE e."section_id" = ${p.sectionId}::uuid AND o."status" <> 'CANCELLED' AND o."created_at" >= ${p.start} AND o."created_at" < ${p.end}) AS patients,
        (SELECT count(*)::int FROM "order_items" oi JOIN "exams" e ON e."id" = oi."exam_id" JOIN "lab_orders" o ON o."id" = oi."order_id"
          WHERE e."section_id" = ${p.sectionId}::uuid AND o."status" <> 'CANCELLED' AND oi."created_at" >= ${p.start} AND oi."created_at" < ${p.end}) AS requested,
        (SELECT count(*)::int FROM "order_items" oi JOIN "exams" e ON e."id" = oi."exam_id" JOIN "lab_orders" o ON o."id" = oi."order_id"
          WHERE e."section_id" = ${p.sectionId}::uuid AND o."status" <> 'CANCELLED' AND oi."analysis_status" = 'VALIDATED'
            AND oi."validated_at" >= ${p.start} AND oi."validated_at" < ${p.end}) AS validated,
        (SELECT count(*)::int FROM "order_items" oi JOIN "exams" e ON e."id" = oi."exam_id" JOIN "lab_orders" o ON o."id" = oi."order_id"
          WHERE e."section_id" = ${p.sectionId}::uuid AND o."status" <> 'CANCELLED' AND oi."analysis_status" IN ${PENDING}) AS pending,
        (SELECT count(DISTINCT s."id")::int FROM "samples" s JOIN "order_items" oi ON oi."sample_id" = s."id" JOIN "exams" e ON e."id" = oi."exam_id"
          WHERE e."section_id" = ${p.sectionId}::uuid AND s."received_at" >= ${p.start} AND s."received_at" < ${p.end}) AS received,
        (SELECT count(DISTINCT nc."id")::int FROM "non_conformities" nc JOIN "order_items" oi ON oi."sample_id" = nc."sample_id" JOIN "exams" e ON e."id" = oi."exam_id"
          WHERE e."section_id" = ${p.sectionId}::uuid AND nc."decision" = 'REJECTED' AND nc."recorded_at" >= ${p.start} AND nc."recorded_at" < ${p.end}) AS rejected`;
    return r;
  }

  async activityByExam(p: SectionPeriod) {
    return this.prisma.$queryRaw<{ exam_code: string; exam_name: string; requested: number; validated: number; pending: number }[]>`
      SELECT e."code" AS exam_code, e."name" AS exam_name,
             count(*) FILTER (WHERE oi."created_at" >= ${p.start} AND oi."created_at" < ${p.end})::int AS requested,
             count(*) FILTER (WHERE oi."analysis_status" = 'VALIDATED' AND oi."validated_at" >= ${p.start} AND oi."validated_at" < ${p.end})::int AS validated,
             count(*) FILTER (WHERE oi."analysis_status" IN ${PENDING})::int AS pending
      FROM "order_items" oi
      JOIN "exams" e ON e."id" = oi."exam_id"
      JOIN "lab_orders" o ON o."id" = oi."order_id"
      WHERE e."section_id" = ${p.sectionId}::uuid AND o."status" <> 'CANCELLED'
        AND ((oi."created_at" >= ${p.start} AND oi."created_at" < ${p.end})
          OR (oi."validated_at" >= ${p.start} AND oi."validated_at" < ${p.end})
          OR oi."analysis_status" IN ${PENDING})
      GROUP BY e."code", e."name"
      ORDER BY e."code"`;
  }

  /** Examens demandés et validés par jour (ou mois) local du laboratoire. */
  async activityByPeriod(p: SectionPeriod, granularity: 'day' | 'month') {
    const fmt = granularity === 'day' ? 'YYYY-MM-DD' : 'YYYY-MM';
    const unit = granularity === 'day' ? Prisma.sql`'day'` : Prisma.sql`'month'`;
    return this.prisma.$queryRaw<{ bucket: string; requested: number; validated: number }[]>`
      WITH ev AS (
        SELECT to_char(date_trunc(${unit}, oi."created_at" AT TIME ZONE ${p.timezone}), ${fmt}) AS bucket, 1 AS requested, 0 AS validated
        FROM "order_items" oi JOIN "exams" e ON e."id" = oi."exam_id" JOIN "lab_orders" o ON o."id" = oi."order_id"
        WHERE e."section_id" = ${p.sectionId}::uuid AND o."status" <> 'CANCELLED' AND oi."created_at" >= ${p.start} AND oi."created_at" < ${p.end}
        UNION ALL
        SELECT to_char(date_trunc(${unit}, oi."validated_at" AT TIME ZONE ${p.timezone}), ${fmt}), 0, 1
        FROM "order_items" oi JOIN "exams" e ON e."id" = oi."exam_id" JOIN "lab_orders" o ON o."id" = oi."order_id"
        WHERE e."section_id" = ${p.sectionId}::uuid AND o."status" <> 'CANCELLED' AND oi."analysis_status" = 'VALIDATED'
          AND oi."validated_at" >= ${p.start} AND oi."validated_at" < ${p.end}
      )
      SELECT bucket, sum(requested)::int AS requested, sum(validated)::int AS validated FROM ev GROUP BY bucket ORDER BY bucket`;
  }

  /** Répartition des résultats validés par paramètre (interprétation, min, max, moyenne, médiane). */
  async resultsByParameter(p: SectionPeriod) {
    const rows = await this.prisma.$queryRaw<
      {
        exam_code: string;
        parameter_code: string;
        parameter_name: string;
        unit: string | null;
        result_type: string;
        total: number;
        normal: number;
        low: number;
        high: number;
        critical_low: number;
        critical_high: number;
        abnormal: number;
        not_interpreted: number;
        min: Num;
        max: Num;
        mean: Num;
        median: Num;
        display_order: number;
      }[]
    >`
      SELECT oi."exam_code" AS exam_code, r."parameter_code" AS parameter_code, min(r."parameter_name") AS parameter_name, min(r."unit") AS unit,
             min(r."result_type"::text) AS result_type, min(r."display_order") AS display_order,
             count(*)::int AS total,
             count(*) FILTER (WHERE r."flag" = 'NORMAL')::int AS normal,
             count(*) FILTER (WHERE r."flag" = 'LOW')::int AS low,
             count(*) FILTER (WHERE r."flag" = 'HIGH')::int AS high,
             count(*) FILTER (WHERE r."flag" = 'CRITICAL_LOW')::int AS critical_low,
             count(*) FILTER (WHERE r."flag" = 'CRITICAL_HIGH')::int AS critical_high,
             count(*) FILTER (WHERE r."flag" = 'ABNORMAL')::int AS abnormal,
             count(*) FILTER (WHERE r."flag" IS NULL)::int AS not_interpreted,
             min(r."numeric_value") AS min, max(r."numeric_value") AS max, avg(r."numeric_value") AS mean,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY r."numeric_value") AS median
      FROM "test_results" r
      JOIN "order_items" oi ON oi."id" = r."order_item_id"
      JOIN "exams" e ON e."id" = oi."exam_id"
      JOIN "lab_orders" o ON o."id" = oi."order_id"
      WHERE e."section_id" = ${p.sectionId}::uuid AND o."status" <> 'CANCELLED' AND oi."analysis_status" = 'VALIDATED'
        AND oi."validated_at" >= ${p.start} AND oi."validated_at" < ${p.end}
        AND (r."numeric_value" IS NOT NULL OR r."text_value" IS NOT NULL)
      GROUP BY oi."exam_code", r."parameter_code"
      ORDER BY oi."exam_code", display_order, r."parameter_code"`;
    return rows.map((r) => ({ ...r, min: n(r.min), max: n(r.max), mean: n(r.mean), median: n(r.median) }));
  }

  /** Valeurs qualitatives les plus fréquentes (5 par paramètre). */
  async topTextValues(p: SectionPeriod) {
    return this.prisma.$queryRaw<{ exam_code: string; parameter_code: string; value: string; count: number }[]>`
      SELECT exam_code, parameter_code, value, count FROM (
        SELECT oi."exam_code" AS exam_code, r."parameter_code" AS parameter_code, r."text_value" AS value, count(*)::int AS count,
               row_number() OVER (PARTITION BY oi."exam_code", r."parameter_code" ORDER BY count(*) DESC, r."text_value") AS rk
        FROM "test_results" r
        JOIN "order_items" oi ON oi."id" = r."order_item_id"
        JOIN "exams" e ON e."id" = oi."exam_id"
        JOIN "lab_orders" o ON o."id" = oi."order_id"
        WHERE e."section_id" = ${p.sectionId}::uuid AND o."status" <> 'CANCELLED' AND oi."analysis_status" = 'VALIDATED'
          AND oi."validated_at" >= ${p.start} AND oi."validated_at" < ${p.end} AND r."text_value" IS NOT NULL
        GROUP BY oi."exam_code", r."parameter_code", r."text_value"
      ) t WHERE rk <= 5`;
  }

  async criticalAlerts(p: SectionPeriod): Promise<number> {
    const [r] = await this.prisma.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM "critical_alerts" ca
      JOIN "order_items" oi ON oi."id" = ca."order_item_id" JOIN "exams" e ON e."id" = oi."exam_id"
      WHERE e."section_id" = ${p.sectionId}::uuid AND ca."cancelled_at" IS NULL AND ca."detected_at" >= ${p.start} AND ca."detected_at" < ${p.end}`;
    return r.count;
  }

  async rejectionsByType(p: SectionPeriod) {
    return this.prisma.$queryRaw<{ type: string; count: number }[]>`
      SELECT nc."type"::text AS type, count(DISTINCT nc."id")::int AS count
      FROM "non_conformities" nc JOIN "order_items" oi ON oi."sample_id" = nc."sample_id" JOIN "exams" e ON e."id" = oi."exam_id"
      WHERE e."section_id" = ${p.sectionId}::uuid AND nc."recorded_at" >= ${p.start} AND nc."recorded_at" < ${p.end}
      GROUP BY nc."type" ORDER BY count DESC`;
  }

  // ---------------------------------------------------------------------------
  // Registre détaillé
  // ---------------------------------------------------------------------------

  private registerWhere(p: SectionPeriod, q: string | undefined, flag: 'ALL' | 'ABNORMAL' | 'CRITICAL'): Prisma.TestResultWhereInput {
    const term = q?.trim();
    return {
      OR: [{ numericValue: { not: null } }, { textValue: { not: null } }],
      ...(flag === 'ABNORMAL' ? { flag: { in: ['LOW', 'HIGH', 'CRITICAL_LOW', 'CRITICAL_HIGH', 'ABNORMAL'] } } : {}),
      ...(flag === 'CRITICAL' ? { flag: { in: ['CRITICAL_LOW', 'CRITICAL_HIGH'] } } : {}),
      orderItem: {
        analysisStatus: 'VALIDATED',
        validatedAt: { gte: p.start, lt: p.end },
        exam: { sectionId: p.sectionId },
        order: { status: { not: 'CANCELLED' } },
        ...(term
          ? {
              OR: [
                { examCode: { contains: term, mode: 'insensitive' } },
                { order: { number: { contains: term, mode: 'insensitive' } } },
                { order: { patient: { code: { contains: term, mode: 'insensitive' } } } },
                { order: { patient: { searchName: { contains: normalizeText(term), mode: 'insensitive' } } } },
              ],
            }
          : {}),
      },
    };
  }

  register(p: SectionPeriod, opts: { q?: string; flag: 'ALL' | 'ABNORMAL' | 'CRITICAL'; skip?: number; take?: number }) {
    const where = this.registerWhere(p, opts.q, opts.flag);
    return this.prisma.$transaction([
      this.prisma.testResult.findMany({
        where,
        include: { orderItem: { select: { examCode: true, examName: true, validatedAt: true, validatedById: true, order: { select: { number: true, createdAt: true, patient: true } } } } },
        orderBy: [{ orderItem: { validatedAt: 'asc' } }, { orderItem: { examCode: 'asc' } }, { displayOrder: 'asc' }],
        skip: opts.skip,
        take: opts.take,
      }),
      this.prisma.testResult.count({ where }),
    ]);
  }
}
