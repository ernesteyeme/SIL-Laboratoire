import { HttpStatus, Injectable } from '@nestjs/common';
import {
  isCollectionTooOld,
  MAX_COLLECTION_AGE_DAYS,
  ERROR_CODES,
  NON_CONFORMITY_TYPE_LABELS,
  type CollectSampleInput,
  type ListSamplesQuery,
  type NonConformityInput,
  type Paginated,
  type RecollectInput,
  type SampleContextDto,
} from '@lims/shared';
import type { Sample } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import { LabContextService } from '../../core/common/lab-context.service';
import { toPage } from '../../core/common/pagination';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError, DomainException, NotFoundError } from '../../core/errors/domain.exception';
import { NumberingService } from '../../core/numbering/numbering.service';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';
import { SectionAccessService } from '../../core/security/section-access.service';
import { NotificationsService } from '../notifications/notifications.service';
import { sampleUserIds, toSampleContext } from './orders.mapper';
import { OrdersRepository, type SampleContextRow } from './orders.repository';
import { ResultsService } from '../results/results.service';
import { OrdersService } from './orders.service';

function sampleAuditView(s: Sample) {
  return {
    number: s.number,
    status: s.status,
    collectedAt: s.collectedAt,
    collectedById: s.collectedById,
    receivedAt: s.receivedAt,
    receivedById: s.receivedById,
    hasReservation: s.hasReservation,
    rejectedAt: s.rejectedAt,
    replacesId: s.replacesId,
  };
}

/** Rôles habilités à accepter un échantillon non conforme par dérogation (ISO 15189 §7.2.6). */
const DEROGATION_ROLES = ['BIOLOGISTE', 'ADMIN'] as const;

@Injectable()
export class SamplesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: OrdersRepository,
    private readonly orders: OrdersService,
    private readonly numbering: NumberingService,
    private readonly lab: LabContextService,
    private readonly audit: AuditService,
    private readonly results: ResultsService,
    private readonly sections: SectionAccessService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Un technicien ou un biologiste ne voit que les échantillons destinés à ses services. */
  async list(query: ListSamplesQuery, actor: RequestUser): Promise<Paginated<SampleContextDto>> {
    const sections = await this.sections.allowedSections(actor);
    const [rows, total] = await this.repo.listSamples(query, sections ? [...sections] : null);
    const names = await this.lab.userNames(sampleUserIds(rows));
    return toPage(rows.map((r) => toSampleContext(r, names, sections)), total, query);
  }

  /**
   * Lecture d'un code-barres (douchette). Les tubes d'une demande partagent le même n° : on ne garde que ceux
   * destinés aux services de la personne ; s'il en reste plusieurs, c'est à elle de choisir le type d'échantillon.
   */
  async getByNumber(number: string, actor: RequestUser): Promise<SampleContextDto[]> {
    const samples = await this.repo.findSamplesByNumber(number.trim());
    if (samples.length === 0) throw new NotFoundError('Échantillon', number);
    const allowed = await this.sections.allowedSections(actor);
    const visible = allowed ? samples.filter((s) => s.items.some((i) => allowed.has(i.exam.sectionId))) : samples;
    if (visible.length === 0) await this.assertForActor(samples[0], actor); // message « destiné à un autre service »
    // Tube remplacé (nouveau prélèvement) : seul le remplaçant reste utile, sauf s'il est le seul.
    const current = visible.filter((s) => !s.replacedBy);
    return Promise.all((current.length > 0 ? current : visible).map((s) => this.toContext(s, actor)));
  }

  async collect(id: string, input: CollectSampleInput, actor: RequestUser): Promise<SampleContextDto> {
    await this.prisma.$transaction(async (tx) => {
      const sample = await this.lockAndLoad(id, tx);
      await this.assertForActor(sample, actor, tx);
      this.assertOrderActive(sample);
      if (sample.status !== 'PENDING_COLLECTION') {
        throw new BusinessRuleError('SAMPLE_NOT_PENDING', 'Cet échantillon a déjà été prélevé.');
      }
      if (input.collectedAt && isCollectionTooOld(input.collectedAt, sample.items.some((i) => i.exam.complementaryForm))) {
        throw new BusinessRuleError('COLLECTION_TOO_OLD', `L’heure de prélèvement remonte à plus de ${MAX_COLLECTION_AGE_DAYS} jours.`);
      }
      const settings = await this.lab.settings(tx);
      if (settings.requirePaymentBeforeCollection && sample.order.priority !== 'URGENT') {
        const invoice = await tx.invoice.findUnique({ where: { orderId: sample.orderId }, select: { status: true } });
        if (invoice && invoice.status !== 'PAID') {
          throw new BusinessRuleError(
            'PAYMENT_REQUIRED',
            'Le paiement doit être réglé avant le prélèvement (paramètre du laboratoire). Les demandes urgentes en sont dispensées.',
          );
        }
      }
      const next = await this.repo.updateSample(
        id,
        { status: 'COLLECTED', collectedAt: input.collectedAt ?? new Date(), collectedById: actor.id },
        tx,
      );
      await this.orders.refreshStatus(tx, sample.orderId);
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Sample',
        entityId: id,
        before: sampleAuditView(sample),
        after: sampleAuditView(next),
        reason: 'Prélèvement',
      });
      // L'échantillon part au service : son personnel est notifié (une notification par service concerné).
      await this.notifications.sampleSent(tx, { sample, order: sample.order, actorId: actor.id });
    });
    return this.getById(id, actor);
  }

  /**
   * Prélèvement automatique : enregistre le prélèvement de tous les tubes encore « à prélever » de la demande
   * (après l'encaissement, ou dès l'enregistrement quand le paiement préalable n'est pas exigé). Mêmes règles que
   * le prélèvement d'un tube (paiement préalable, demande active, notifications aux services).
   */
  async collectPending(orderId: string, actor: RequestUser): Promise<{ collected: number }> {
    const pending = await this.prisma.sample.findMany({
      where: { orderId, status: 'PENDING_COLLECTION', items: { some: {} } },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    for (const s of pending) await this.collect(s.id, {}, actor);
    return { collected: pending.length };
  }

  async receive(id: string, actor: RequestUser): Promise<SampleContextDto> {
    await this.prisma.$transaction(async (tx) => {
      const sample = await this.lockAndLoad(id, tx);
      await this.assertForActor(sample, actor, tx);
      this.assertOrderActive(sample);
      if (sample.status === 'PENDING_COLLECTION') {
        throw new BusinessRuleError('SAMPLE_NOT_COLLECTED', 'Cet échantillon n’a pas encore été enregistré comme prélevé.');
      }
      if (sample.status !== 'COLLECTED') {
        throw new BusinessRuleError('SAMPLE_ALREADY_PROCESSED', 'Cet échantillon a déjà été reçu ou refusé.');
      }
      const next = await this.repo.updateSample(id, { status: 'RECEIVED', receivedAt: new Date(), receivedById: actor.id }, tx);
      await this.results.initializeForSample(tx, id);
      await this.orders.refreshStatus(tx, sample.orderId);
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Sample',
        entityId: id,
        before: sampleAuditView(sample),
        after: sampleAuditView(next),
        reason: 'Réception conforme au laboratoire',
      });
    });
    return this.getById(id, actor);
  }

  /**
   * Non-conformité pré-analytique :
   *  - REFUS : l'échantillon est refusé, un nouveau prélèvement devra être demandé ;
   *  - DÉROGATION (biologiste) : l'échantillon est accepté avec une réserve à reporter sur le compte rendu.
   */
  async recordNonConformity(id: string, input: NonConformityInput, actor: RequestUser): Promise<SampleContextDto> {
    if (input.decision === 'ACCEPTED_WITH_RESERVATION' && !actor.roles.some((r) => (DEROGATION_ROLES as readonly string[]).includes(r))) {
      throw new DomainException(
        HttpStatus.FORBIDDEN,
        ERROR_CODES.ACCESS_DENIED,
        'Seul un biologiste peut accepter un échantillon non conforme par dérogation.',
        { rule: 'DEROGATION_BIOLOGIST_ONLY' },
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const sample = await this.lockAndLoad(id, tx);
      await this.assertForActor(sample, actor, tx);
      this.assertOrderActive(sample);
      if (sample.status !== 'COLLECTED' && sample.status !== 'RECEIVED') {
        throw new BusinessRuleError(
          'SAMPLE_NOT_AT_LAB',
          sample.status === 'REJECTED' ? 'Cet échantillon est déjà refusé.' : 'Cet échantillon n’a pas encore été prélevé.',
        );
      }
      const nc = await this.repo.createNonConformity(
        { sampleId: id, type: input.type, decision: input.decision, comment: input.comment ?? null, recordedById: actor.id },
        tx,
      );
      const now = new Date();
      const next = await this.repo.updateSample(
        id,
        input.decision === 'REJECTED'
          ? { status: 'REJECTED', rejectedAt: now }
          : {
              status: 'RECEIVED',
              hasReservation: true,
              receivedAt: sample.receivedAt ?? now,
              receivedById: sample.receivedById ?? actor.id,
            },
        tx,
      );
      if (input.decision === 'REJECTED') await this.results.resetForSample(tx, id);
      else await this.results.initializeForSample(tx, id);
      await this.orders.refreshStatus(tx, sample.orderId);
      const label = NON_CONFORMITY_TYPE_LABELS[input.type];
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'NonConformity',
        entityId: nc.id,
        after: { sample: sample.number, type: nc.type, decision: nc.decision, comment: nc.comment },
        reason: label,
      });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Sample',
        entityId: id,
        before: sampleAuditView(sample),
        after: sampleAuditView(next),
        reason: input.decision === 'REJECTED' ? `Refus : ${label}` : `Dérogation : ${label} — ${input.comment}`,
      });
    });
    return this.getById(id, actor);
  }

  /** Nouveau prélèvement après refus : nouvel échantillon (nouveau code-barres), les examens y sont transférés. */
  async recollect(id: string, input: RecollectInput, actor: RequestUser): Promise<SampleContextDto> {
    const newId = await this.prisma.$transaction(async (tx) => {
      const sample = await this.lockAndLoad(id, tx);
      await this.assertForActor(sample, actor, tx);
      this.assertOrderActive(sample);
      if (sample.status !== 'REJECTED') {
        throw new BusinessRuleError('SAMPLE_NOT_REJECTED', 'Seul un échantillon refusé peut faire l’objet d’un nouveau prélèvement.');
      }
      if (sample.replacedBy) {
        throw new BusinessRuleError('ALREADY_RECOLLECTED', `Un nouveau prélèvement existe déjà (${sample.replacedBy.number}).`);
      }
      const settings = await this.lab.settings(tx);
      const replacement = await this.repo.createSample(
        {
          number: await this.numbering.sampleNumber(tx, settings.timezone),
          orderId: sample.orderId,
          sampleTypeId: sample.sampleTypeId,
          replacesId: sample.id,
        },
        tx,
      );
      await this.repo.moveItems(sample.id, replacement.id, tx);
      await this.orders.refreshStatus(tx, sample.orderId);
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'Sample',
        entityId: replacement.id,
        after: { ...sampleAuditView(replacement), replaces: sample.number, exams: sample.items.map((i) => i.examCode) },
        reason: `Nouveau prélèvement en remplacement de ${sample.number} : ${input.reason}`,
      });
      return replacement.id;
    });
    // Le nouveau tube est prélevé à ce moment : prélèvement enregistré automatiquement (sinon il reste « à prélever »).
    try {
      return await this.collect(newId, {}, actor);
    } catch {
      return this.getById(newId, actor);
    }
  }

  private async getById(id: string, actor: RequestUser): Promise<SampleContextDto> {
    const sample = await this.repo.findSampleContext({ id });
    if (!sample) throw new NotFoundError('Échantillon', id);
    return this.toContext(sample, actor);
  }

  /**
   * Échantillon destiné à un autre service : ni visible ni modifiable par un technicien ou un biologiste
   * qui n'y est pas habilité (lecture du code-barres, prélèvement, réception, non-conformité).
   */
  private async assertForActor(sample: SampleContextRow, actor: RequestUser, db: Db = this.prisma): Promise<void> {
    const allowed = await this.sections.allowedSections(actor, db);
    if (!allowed || sample.items.some((i) => allowed.has(i.exam.sectionId))) return;
    throw new DomainException(
      HttpStatus.FORBIDDEN,
      ERROR_CODES.ACCESS_DENIED,
      `L’échantillon ${sample.number} est destiné à un autre service : il n’est pas accessible depuis vos services.`,
      { rule: 'SECTION_NOT_AUTHORIZED' },
    );
  }

  private async lockAndLoad(id: string, tx: Db): Promise<SampleContextRow> {
    await this.repo.lock('samples', id, tx);
    const sample = await this.repo.findSampleContext({ id }, tx);
    if (!sample) throw new NotFoundError('Échantillon', id);
    return sample;
  }

  private assertOrderActive(sample: SampleContextRow): void {
    if (sample.order.status === 'CANCELLED') {
      throw new BusinessRuleError('ORDER_CANCELLED', `La demande ${sample.order.number} est annulée.`);
    }
  }

  private async toContext(sample: SampleContextRow, actor: RequestUser): Promise<SampleContextDto> {
    const [names, sections] = await Promise.all([this.lab.userNames(sampleUserIds([sample])), this.sections.allowedSections(actor)]);
    return toSampleContext(sample, names, sections);
  }
}
