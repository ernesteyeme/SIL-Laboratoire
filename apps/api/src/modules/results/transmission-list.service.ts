import { Injectable } from '@nestjs/common';
import { COMPLEMENTARY_FORM_KINDS, formatPatientName, formatPrescriberName, normalizeText, type TransmissionListQuery } from '@lims/shared';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import { LabContextService } from '../../core/common/lab-context.service';
import { zonedPeriod } from '../../core/common/time';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError } from '../../core/errors/domain.exception';
import { loadLabHeader } from '../../core/pdf/lab-pdf';
import { PrismaService } from '../../core/prisma/prisma.service';
import { SectionAccessService, SectionNotAuthorizedError } from '../../core/security/section-access.service';
import { buildTransmissionListPdf, type TransmissionSection } from './transmission-list-pdf';

/** Au-delà, la liste est refusée plutôt que tronquée. */
export const TRANSMISSION_MAX_ROWS = 5_000;

const itemSelect = {
  orderId: true,
  examCode: true,
  examName: true,
  analysisStatus: true,
  exam: {
    select: {
      section: { select: { id: true, name: true, exams: { where: { complementaryForm: { in: [...COMPLEMENTARY_FORM_KINDS] } }, select: { id: true }, take: 1 } } },
    },
  },
  sample: { select: { number: true, status: true, sampleType: { select: { name: true } } } },
  order: {
    select: {
      createdAt: true,
      priority: true,
      facilityName: true,
      patient: { select: { code: true, externalId: true, lastName: true, middleName: true, firstName: true, birthDate: true, sex: true } },
      prescriber: { select: { title: true, lastName: true, firstName: true } },
      // Tous les examens de la demande : le RDV du patient suit le délai le plus long, comme sur son reçu.
      items: { select: { exam: { select: { turnaroundHours: true } } } },
    },
  },
} as const satisfies Prisma.OrderItemSelect;

export type TransmissionItem = Prisma.OrderItemGetPayload<{ select: typeof itemSelect }>;

/**
 * Biologie moléculaire (charge virale, PCR-DNA) : le nom du patient est remplacé par son code dans toute la liste du service.
 * Reconnue à ses examens (fiche complémentaire au catalogue) ou à son nom.
 */
export function isConfidentialSection(section: TransmissionItem['exam']['section']): boolean {
  return section.exams.length > 0 || normalizeText(section.name).includes('moleculaire');
}

/** Regroupe les examens (déjà triés) par service, puis par n° d'échantillon. */
export function groupTransmission(items: TransmissionItem[], timeZone: string): TransmissionSection[] {
  const day = (d: Date, tz = timeZone) => new Intl.DateTimeFormat('fr-FR', { timeZone: tz, dateStyle: 'short' }).format(d);
  const sections = new Map<string, TransmissionSection & { index: Map<string, TransmissionSection['groups'][number]> }>();
  for (const i of items) {
    const { order, sample } = i;
    let section = sections.get(i.exam.section.id);
    if (!section) sections.set(i.exam.section.id, (section = { name: i.exam.section.name, groups: [], index: new Map() }));
    const key = `${i.orderId}|${sample.number}`;
    let group = section.index.get(key);
    if (!group) {
      const { patient } = order;
      const sex = patient.sex === 'MALE' ? 'M' : patient.sex === 'FEMALE' ? 'F' : null;
      group = {
        sampleNumber: sample.number,
        patient: [isConfidentialSection(i.exam.section) ? `Code patient : ${patient.externalId || patient.code}` : formatPatientName(patient), patient.birthDate ? day(patient.birthDate, 'UTC') : null, sex].filter(Boolean).join(' - '),
        facility: order.facilityName || '—',
        rows: [],
      };
      section.index.set(key, group);
      section.groups.push(group);
    }
    const longest = Math.max(0, ...order.items.map((x) => x.exam.turnaroundHours));
    group.rows.push({
      requestedOn: day(order.createdAt),
      prescriber: order.prescriber ? formatPrescriberName(order.prescriber) : '—',
      examCode: i.examCode,
      examName: i.examName,
      sampleType: sample.sampleType.name,
      appointmentOn: day(new Date(order.createdAt.getTime() + longest * 3600_000)),
      state: i.analysisStatus === 'VALIDATED' ? 'T' : 'NT',
      observation: [order.priority === 'URGENT' ? 'Urgent' : null, sample.status === 'REJECTED' ? 'Échantillon refusé' : null].filter(Boolean).join(' · '),
    });
  }
  return [...sections.values()].map(({ name, groups }) => ({ name, groups }));
}

/** Liste de transmission des échantillons d'un service, par période de demande (PDF). */
@Injectable()
export class TransmissionListService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lab: LabContextService,
    private readonly sections: SectionAccessService,
    private readonly audit: AuditService,
  ) {}

  async pdf(query: TransmissionListQuery, actor: RequestUser): Promise<{ filename: string; content: Buffer }> {
    const scope = await this.sections.scopeFilter(actor, query.sectionId);
    if (!scope.requestedAllowed) {
      const section = await this.prisma.labSection.findUnique({ where: { id: query.sectionId! }, select: { name: true } });
      throw new SectionNotAuthorizedError(section?.name ?? 'demandé', 'impression de la liste de transmission');
    }
    const settings = await this.lab.settings();
    const { start, end } = zonedPeriod(query.from, query.to, settings.timezone);
    const items = await this.prisma.orderItem.findMany({
      where: {
        order: { status: { not: 'CANCELLED' }, createdAt: { gte: start, lt: end } },
        exam: scope.sectionIds ? { sectionId: { in: scope.sectionIds } } : undefined,
      },
      select: itemSelect,
      orderBy: [
        { exam: { section: { displayOrder: 'asc' } } },
        { exam: { section: { name: 'asc' } } },
        { order: { createdAt: 'asc' } },
        { sample: { number: 'asc' } },
        { exam: { displayOrder: 'asc' } },
        { examCode: 'asc' },
      ],
      take: TRANSMISSION_MAX_ROWS + 1,
    });
    if (items.length === 0) throw new BusinessRuleError('TRANSMISSION_LIST_EMPTY', 'Aucun échantillon à transmettre pour cette période.');
    if (items.length > TRANSMISSION_MAX_ROWS) {
      throw new BusinessRuleError('TRANSMISSION_LIST_TOO_LONG', `Plus de ${TRANSMISSION_MAX_ROWS} examens sur cette période : choisissez un service ou réduisez la période.`);
    }

    const list = groupTransmission(items, settings.timezone);
    const frDate = (iso: string) => iso.split('-').reverse().join('/');
    const content = await buildTransmissionListPdf({
      lab: await loadLabHeader(this.prisma, settings),
      from: frDate(query.from),
      to: frDate(query.to),
      sections: list,
      printedAt: new Intl.DateTimeFormat('fr-FR', { timeZone: settings.timezone, dateStyle: 'short', timeStyle: 'short' }).format(new Date()),
      printedBy: actor.fullName,
    });
    await this.audit.record(this.prisma, {
      action: 'CREATE',
      entity: 'Report',
      entityId: query.sectionId ?? 'liste-transmission',
      after: { sections: list.map((s) => s.name), from: query.from, to: query.to, rows: items.length, format: 'PDF' },
      reason: `Impression de la liste de transmission des échantillons (${query.from} → ${query.to})`,
    });
    return { filename: `liste-transmission-${query.from}_${query.to}.pdf`, content };
  }
}
