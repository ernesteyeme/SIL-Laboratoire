import { Injectable } from '@nestjs/common';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';

export const panelInclude = {
  items: {
    orderBy: [{ displayOrder: 'asc' as const }],
    include: {
      exam: {
        select: {
          id: true,
          code: true,
          name: true,
          price: true,
          isActive: true,
          turnaroundHours: true,
          section: { select: { name: true } },
          sampleType: { select: { name: true } },
        },
      },
    },
  },
};

/** Accès aux données des bilans (profils d'examens). */
@Injectable()
export class PanelsRepository {
  constructor(private readonly prisma: PrismaService) {}

  list(status: 'active' | 'inactive' | 'all', db: Db = this.prisma) {
    return db.examPanel.findMany({
      where: status === 'all' ? undefined : { isActive: status === 'active' },
      include: panelInclude,
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    });
  }

  find(id: string, db: Db = this.prisma) {
    return db.examPanel.findUnique({ where: { id }, include: panelInclude });
  }

  findByCode(code: string, db: Db = this.prisma) {
    return db.examPanel.findUnique({ where: { code }, select: { id: true } });
  }

  async lock(id: string, db: Db): Promise<void> {
    await db.$queryRaw`SELECT 1 FROM "exam_panels" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  examsByIds(ids: string[], db: Db) {
    return db.exam.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, isActive: true } });
  }

  create(data: { code: string; name: string; price: string; displayOrder: number; examIds: string[] }, db: Db) {
    return db.examPanel.create({
      data: {
        code: data.code,
        name: data.name,
        price: data.price,
        displayOrder: data.displayOrder,
        items: { create: data.examIds.map((examId, i) => ({ examId, displayOrder: i })) },
      },
      include: panelInclude,
    });
  }

  async update(
    id: string,
    data: { name?: string; price?: string; displayOrder?: number; isActive?: boolean; examIds?: string[] },
    db: Db,
  ) {
    if (data.examIds) {
      await db.examPanelItem.deleteMany({ where: { panelId: id } });
      await db.examPanelItem.createMany({ data: data.examIds.map((examId, i) => ({ panelId: id, examId, displayOrder: i })) });
    }
    return db.examPanel.update({
      where: { id },
      data: { name: data.name, price: data.price, displayOrder: data.displayOrder, isActive: data.isActive },
      include: panelInclude,
    });
  }
}

export type PanelRow = NonNullable<Awaited<ReturnType<PanelsRepository['find']>>>;
