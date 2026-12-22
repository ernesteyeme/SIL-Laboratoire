import { Injectable } from '@nestjs/common';
import type { NotificationsDto, SectionNotificationDto } from '@lims/shared';
import type { RequestUser } from '../../core/context/request-context';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';
import { SectionAccessService } from '../../core/security/section-access.service';

/** Notifications des 7 derniers jours, 50 au plus. */
const WINDOW_MS = 7 * 24 * 3600_000;
const LIMIT = 50;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export interface SampleSentInput {
  sample: { id: string; number: string; orderId: string; sampleType: { name: string }; items: { examName: string; exam: { sectionId: string } }[] };
  order: { number: string; priority: string; patient: { code: string; lastName: string; firstName: string | null } };
  actorId: string;
}

/**
 * Notifications adressées au personnel d'un service. Destinataires : les techniciens et biologistes
 * habilités au service ; les autres rôles (sans restriction de service) n'en reçoivent pas.
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sections: SectionAccessService,
  ) {}

  /** Échantillon prélevé → une notification par service concerné par ses examens. */
  async sampleSent(tx: Db, input: SampleSentInput): Promise<void> {
    const bySection = new Map<string, string[]>();
    for (const i of input.sample.items) bySection.set(i.exam.sectionId, [...(bySection.get(i.exam.sectionId) ?? []), i.examName]);
    if (bySection.size === 0) return;
    const urgent = input.order.priority === 'URGENT';
    const patient = [input.order.patient.lastName, input.order.patient.firstName].filter(Boolean).join(' ');
    await tx.sectionNotification.createMany({
      data: [...bySection.entries()].map(([sectionId, exams]) => ({
        sectionId,
        kind: 'SAMPLE_SENT',
        title: `${urgent ? 'URGENT — ' : ''}Échantillon ${input.sample.number} envoyé pour analyse`,
        // Noms des examens raccourcis au besoin : le patient et la demande restent toujours lisibles.
        body: `${input.sample.sampleType.name} · ${clip(exams.join(', '), 250)} · ${patient} (${input.order.patient.code}) · demande ${input.order.number}`.slice(0, 500),
        link: `/echantillons?numero=${encodeURIComponent(input.sample.number)}`,
        urgent,
        sampleId: input.sample.id,
        orderId: input.sample.orderId,
        createdById: input.actorId,
      })),
    });
  }

  async list(actor: RequestUser): Promise<NotificationsDto> {
    const allowed = await this.sections.allowedSections(actor);
    if (!allowed || allowed.size === 0) return { items: [], unread: 0, awaitingReception: 0, awaitingUrgent: 0 };
    const where = { sectionId: { in: [...allowed] }, createdAt: { gte: new Date(Date.now() - WINDOW_MS) } };
    const [rows, unread] = await Promise.all([
      this.prisma.sectionNotification.findMany({
        where,
        include: { section: { select: { id: true, name: true } }, reads: { where: { userId: actor.id }, select: { userId: true } } },
        orderBy: { createdAt: 'desc' },
        take: LIMIT,
      }),
      this.prisma.sectionNotification.count({ where: { ...where, reads: { none: { userId: actor.id } } } }),
    ]);
    const awaiting = await this.awaitingSamples(where);
    return {
      unread,
      awaitingReception: awaiting.size,
      awaitingUrgent: [...awaiting.values()].filter(Boolean).length,
      items: rows.map(
        (n): SectionNotificationDto => ({
          id: n.id,
          kind: 'SAMPLE_SENT',
          section: n.section,
          title: n.title,
          body: n.body,
          link: n.link,
          urgent: n.urgent,
          createdAt: n.createdAt.toISOString(),
          read: n.reads.length > 0,
          awaitingReception: !!n.sampleId && awaiting.has(n.sampleId),
        }),
      ),
    };
  }

  /**
   * Échantillons notifiés aux services visibles, encore « Prélevé » (ni réceptionné ni rejeté),
   * dans une demande non annulée. Clé : id de l'échantillon ; valeur : urgent.
   */
  private async awaitingSamples(where: { sectionId: { in: string[] }; createdAt: { gte: Date } }): Promise<Map<string, boolean>> {
    const notified = await this.prisma.sectionNotification.findMany({
      where: { ...where, sampleId: { not: null } },
      select: { sampleId: true, urgent: true },
    });
    if (notified.length === 0) return new Map();
    const urgentIds = new Set(notified.filter((n) => n.urgent).map((n) => n.sampleId!));
    const samples = await this.prisma.sample.findMany({
      where: { id: { in: [...new Set(notified.map((n) => n.sampleId!))] }, status: 'COLLECTED', order: { status: { not: 'CANCELLED' } } },
      select: { id: true },
    });
    return new Map(samples.map((s) => [s.id, urgentIds.has(s.id)]));
  }

  /** Marque comme lues (toutes celles visibles si `ids` est absent). */
  async markRead(actor: RequestUser, ids?: string[]): Promise<NotificationsDto> {
    const allowed = await this.sections.allowedSections(actor);
    if (allowed && allowed.size > 0) {
      const targets = await this.prisma.sectionNotification.findMany({
        where: {
          sectionId: { in: [...allowed] },
          createdAt: { gte: new Date(Date.now() - WINDOW_MS) },
          ...(ids ? { id: { in: ids } } : {}),
          reads: { none: { userId: actor.id } },
        },
        select: { id: true },
      });
      if (targets.length > 0) {
        await this.prisma.notificationRead.createMany({ data: targets.map((t) => ({ notificationId: t.id, userId: actor.id })), skipDuplicates: true });
      }
    }
    return this.list(actor);
  }
}
