import { Injectable } from '@nestjs/common';
import { normalizeText } from '@lims/shared';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';

export interface ReceptionPeriod {
  start: Date;
  end: Date;
  timezone: string;
}

type Breakdown = { label: string | null; orders: number; exams: number; patients: number };

/**
 * Activité de la réception (tous services) : demandes, échantillons, examens demandés. Aucune valeur de résultat.
 * Les demandes annulées sont exclues des comptages (sauf « annulées »). Bornes : instants UTC des jours locaux.
 */
@Injectable()
export class ReceptionStatsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async totals(p: ReceptionPeriod) {
    const [r] = await this.prisma.$queryRaw<
      {
        orders: number;
        urgent: number;
        cancelled: number;
        patients: number;
        new_patients: number;
        exams: number;
        expected: number;
        collected: number;
        received: number;
        rejected: number;
        pending_collection: number;
        awaiting_reception: number;
        collect_to_receive: number | null;
      }[]
    >`
      SELECT
        (SELECT count(*)::int FROM "lab_orders" o WHERE o."status" <> 'CANCELLED' AND o."created_at" >= ${p.start} AND o."created_at" < ${p.end}) AS orders,
        (SELECT count(*)::int FROM "lab_orders" o WHERE o."status" <> 'CANCELLED' AND o."priority" <> 'ROUTINE' AND o."created_at" >= ${p.start} AND o."created_at" < ${p.end}) AS urgent,
        (SELECT count(*)::int FROM "lab_orders" o WHERE o."status" = 'CANCELLED' AND o."created_at" >= ${p.start} AND o."created_at" < ${p.end}) AS cancelled,
        (SELECT count(DISTINCT o."patient_id")::int FROM "lab_orders" o WHERE o."status" <> 'CANCELLED' AND o."created_at" >= ${p.start} AND o."created_at" < ${p.end}) AS patients,
        (SELECT count(*)::int FROM "patients" pa WHERE pa."created_at" >= ${p.start} AND pa."created_at" < ${p.end}) AS new_patients,
        (SELECT count(*)::int FROM "order_items" oi JOIN "lab_orders" o ON o."id" = oi."order_id"
          WHERE o."status" <> 'CANCELLED' AND o."created_at" >= ${p.start} AND o."created_at" < ${p.end}) AS exams,
        (SELECT count(*)::int FROM "samples" s JOIN "lab_orders" o ON o."id" = s."order_id"
          WHERE o."status" <> 'CANCELLED' AND s."replaces_id" IS NULL AND o."created_at" >= ${p.start} AND o."created_at" < ${p.end}) AS expected,
        (SELECT count(*)::int FROM "samples" s JOIN "lab_orders" o ON o."id" = s."order_id"
          WHERE o."status" <> 'CANCELLED' AND s."collected_at" >= ${p.start} AND s."collected_at" < ${p.end}) AS collected,
        (SELECT count(*)::int FROM "samples" s JOIN "lab_orders" o ON o."id" = s."order_id"
          WHERE o."status" <> 'CANCELLED' AND s."received_at" >= ${p.start} AND s."received_at" < ${p.end}) AS received,
        (SELECT count(*)::int FROM "samples" s WHERE s."rejected_at" >= ${p.start} AND s."rejected_at" < ${p.end}) AS rejected,
        (SELECT count(*)::int FROM "samples" s JOIN "lab_orders" o ON o."id" = s."order_id"
          WHERE o."status" <> 'CANCELLED' AND s."status" = 'PENDING_COLLECTION') AS pending_collection,
        (SELECT count(*)::int FROM "samples" s JOIN "lab_orders" o ON o."id" = s."order_id"
          WHERE o."status" <> 'CANCELLED' AND s."status" = 'COLLECTED') AS awaiting_reception,
        (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM s."received_at" - s."collected_at") / 3600.0)
           FROM "samples" s WHERE s."collected_at" IS NOT NULL AND s."received_at" >= ${p.start} AND s."received_at" < ${p.end}) AS collect_to_receive`;
    return { ...r, collect_to_receive: r.collect_to_receive === null ? null : Number(r.collect_to_receive) };
  }

  /** Demandes, examens, échantillons prélevés et réceptionnés par jour (ou mois) local. */
  byPeriod(p: ReceptionPeriod, granularity: 'day' | 'month') {
    const fmt = granularity === 'day' ? 'YYYY-MM-DD' : 'YYYY-MM';
    const unit = granularity === 'day' ? Prisma.sql`'day'` : Prisma.sql`'month'`;
    const b = (col: Prisma.Sql) => Prisma.sql`to_char(date_trunc(${unit}, ${col} AT TIME ZONE ${p.timezone}), ${fmt})`;
    return this.prisma.$queryRaw<{ bucket: string; orders: number; exams: number; collected: number; received: number }[]>`
      WITH ev AS (
        SELECT ${b(Prisma.sql`o."created_at"`)} AS bucket, 1 AS orders, 0 AS exams, 0 AS collected, 0 AS received
          FROM "lab_orders" o WHERE o."status" <> 'CANCELLED' AND o."created_at" >= ${p.start} AND o."created_at" < ${p.end}
        UNION ALL
        SELECT ${b(Prisma.sql`o."created_at"`)}, 0, 1, 0, 0
          FROM "order_items" oi JOIN "lab_orders" o ON o."id" = oi."order_id"
          WHERE o."status" <> 'CANCELLED' AND o."created_at" >= ${p.start} AND o."created_at" < ${p.end}
        UNION ALL
        SELECT ${b(Prisma.sql`s."collected_at"`)}, 0, 0, 1, 0
          FROM "samples" s JOIN "lab_orders" o ON o."id" = s."order_id"
          WHERE o."status" <> 'CANCELLED' AND s."collected_at" >= ${p.start} AND s."collected_at" < ${p.end}
        UNION ALL
        SELECT ${b(Prisma.sql`s."received_at"`)}, 0, 0, 0, 1
          FROM "samples" s JOIN "lab_orders" o ON o."id" = s."order_id"
          WHERE o."status" <> 'CANCELLED' AND s."received_at" >= ${p.start} AND s."received_at" < ${p.end}
      )
      SELECT bucket, sum(orders)::int AS orders, sum(exams)::int AS exams, sum(collected)::int AS collected, sum(received)::int AS received
      FROM ev GROUP BY bucket ORDER BY bucket`;
  }

  /** Répartition des demandes de la période selon une expression (service, ESS, prescripteur, catégorie…). */
  private breakdown(p: ReceptionPeriod, label: Prisma.Sql, joins: Prisma.Sql = Prisma.empty) {
    return this.prisma.$queryRaw<Breakdown[]>`
      SELECT ${label} AS label,
             count(DISTINCT o."id")::int AS orders,
             count(oi."id")::int AS exams,
             count(DISTINCT o."patient_id")::int AS patients
      FROM "lab_orders" o
      JOIN "order_items" oi ON oi."order_id" = o."id"
      JOIN "patients" pa ON pa."id" = o."patient_id"
      ${joins}
      WHERE o."status" <> 'CANCELLED' AND o."created_at" >= ${p.start} AND o."created_at" < ${p.end}
      GROUP BY 1
      ORDER BY orders DESC, exams DESC, label`;
  }

  bySection(p: ReceptionPeriod) {
    return this.breakdown(
      p,
      Prisma.sql`ls."name"`,
      Prisma.sql`JOIN "exams" e ON e."id" = oi."exam_id" JOIN "lab_sections" ls ON ls."id" = e."section_id"`,
    );
  }

  byFacility(p: ReceptionPeriod) {
    return this.breakdown(p, Prisma.sql`NULLIF(btrim(o."facility_name"), '')`);
  }

  byPrescriber(p: ReceptionPeriod) {
    return this.breakdown(
      p,
      Prisma.sql`NULLIF(btrim(concat_ws(' ', pr."title", pr."last_name", pr."first_name")), '')`,
      Prisma.sql`LEFT JOIN "prescribers" pr ON pr."id" = o."prescriber_id"`,
    );
  }

  byPatientCategory(p: ReceptionPeriod) {
    return this.breakdown(p, Prisma.sql`pa."category"`);
  }

  bySamplingPlace(p: ReceptionPeriod) {
    return this.breakdown(p, Prisma.sql`pa."sampling_place"`);
  }

  bySex(p: ReceptionPeriod) {
    return this.breakdown(p, Prisma.sql`pa."sex"::text`);
  }

  byExam(p: ReceptionPeriod) {
    return this.prisma.$queryRaw<{ exam_code: string; exam_name: string; section: string; requested: number }[]>`
      SELECT oi."exam_code", oi."exam_name", ls."name" AS section, count(*)::int AS requested
      FROM "order_items" oi
      JOIN "lab_orders" o ON o."id" = oi."order_id"
      JOIN "exams" e ON e."id" = oi."exam_id"
      JOIN "lab_sections" ls ON ls."id" = e."section_id"
      WHERE o."status" <> 'CANCELLED' AND o."created_at" >= ${p.start} AND o."created_at" < ${p.end}
      GROUP BY oi."exam_code", oi."exam_name", ls."name", ls."display_order"
      ORDER BY requested DESC, ls."display_order", oi."exam_code"`;
  }

  bySampleType(p: ReceptionPeriod) {
    return this.prisma.$queryRaw<{ sample_type: string; expected: number; collected: number; received: number; rejected: number }[]>`
      SELECT st."name" AS sample_type,
             count(*) FILTER (WHERE s."replaces_id" IS NULL AND o."status" <> 'CANCELLED' AND o."created_at" >= ${p.start} AND o."created_at" < ${p.end})::int AS expected,
             count(*) FILTER (WHERE o."status" <> 'CANCELLED' AND s."collected_at" >= ${p.start} AND s."collected_at" < ${p.end})::int AS collected,
             count(*) FILTER (WHERE o."status" <> 'CANCELLED' AND s."received_at" >= ${p.start} AND s."received_at" < ${p.end})::int AS received,
             count(*) FILTER (WHERE s."rejected_at" >= ${p.start} AND s."rejected_at" < ${p.end})::int AS rejected
      FROM "samples" s
      JOIN "sample_types" st ON st."id" = s."sample_type_id"
      JOIN "lab_orders" o ON o."id" = s."order_id"
      WHERE (o."created_at" >= ${p.start} AND o."created_at" < ${p.end})
         OR (s."collected_at" >= ${p.start} AND s."collected_at" < ${p.end})
         OR (s."received_at" >= ${p.start} AND s."received_at" < ${p.end})
         OR (s."rejected_at" >= ${p.start} AND s."rejected_at" < ${p.end})
      GROUP BY st."name"
      ORDER BY expected DESC, st."name"`;
  }

  byStatus(p: ReceptionPeriod) {
    return this.prisma.$queryRaw<{ status: string; orders: number }[]>`
      SELECT o."status"::text AS status, count(*)::int AS orders
      FROM "lab_orders" o
      WHERE o."created_at" >= ${p.start} AND o."created_at" < ${p.end}
      GROUP BY 1 ORDER BY orders DESC`;
  }

  // ---------------------------------------------------------------------------
  // Registre des demandes
  // ---------------------------------------------------------------------------

  private registerWhere(p: ReceptionPeriod, q: string | undefined, cancelled: 'EXCLUDE' | 'ONLY'): Prisma.LabOrderWhereInput {
    const term = q?.trim();
    return {
      createdAt: { gte: p.start, lt: p.end },
      status: cancelled === 'ONLY' ? 'CANCELLED' : { not: 'CANCELLED' },
      ...(term
        ? {
            OR: [
              { number: { contains: term, mode: 'insensitive' } },
              { facilityName: { contains: term, mode: 'insensitive' } },
              { patient: { code: { contains: term, mode: 'insensitive' } } },
              { patient: { searchName: { contains: normalizeText(term), mode: 'insensitive' } } },
              { samples: { some: { number: { contains: term } } } },
              { items: { some: { OR: [{ examCode: { contains: term, mode: 'insensitive' } }, { examName: { contains: term, mode: 'insensitive' } }] } } },
            ],
          }
        : {}),
    };
  }

  register(p: ReceptionPeriod, opts: { q?: string; cancelled: 'EXCLUDE' | 'ONLY'; skip?: number; take?: number }) {
    const where = this.registerWhere(p, opts.q, opts.cancelled);
    return this.prisma.$transaction([
      this.prisma.labOrder.findMany({
        where,
        select: {
          number: true,
          priority: true,
          status: true,
          createdAt: true,
          createdById: true,
          facilityName: true,
          patient: true,
          prescriber: { select: { title: true, lastName: true, firstName: true } },
          items: { select: { examCode: true, examName: true }, orderBy: { examCode: 'asc' } },
          samples: { select: { number: true, status: true, replacesId: true, replacedBy: { select: { id: true } } }, orderBy: { createdAt: 'asc' } },
        },
        orderBy: { createdAt: 'asc' },
        skip: opts.skip,
        take: opts.take,
      }),
      this.prisma.labOrder.count({ where }),
    ]);
  }
}
