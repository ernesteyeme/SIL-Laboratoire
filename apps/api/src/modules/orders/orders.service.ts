import { Injectable } from '@nestjs/common';
import { canSeePrices, COMPLEMENTARY_FORM_KINDS, convertCents, fromCents, isDataClerkOnly, priceCurrencyFor, toCents, type Role } from '@lims/shared';
import type { CancelOrderInput, CreateOrderInput, ListOrdersQuery, OrderDetailDto, OrderListItemDto, Paginated } from '@lims/shared';
import { AuditService } from '../../core/audit/audit.service';
import { LabContextService } from '../../core/common/lab-context.service';
import { toPage } from '../../core/common/pagination';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError, NotFoundError } from '../../core/errors/domain.exception';
import { NumberingService } from '../../core/numbering/numbering.service';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';
import { SectionAccessService } from '../../core/security/section-access.service';
import { ExchangeRatesService } from '../billing/exchange-rates.service';
import { InvoicesService } from '../billing/invoices.service';
import { computeOrderStatus } from './order-status';
import { sampleUserIds, toOrderDetail, toOrderListItem } from './orders.mapper';
import { OrdersRepository, type OrderDetailRow } from './orders.repository';

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: OrdersRepository,
    private readonly invoices: InvoicesService,
    private readonly numbering: NumberingService,
    private readonly lab: LabContextService,
    private readonly audit: AuditService,
    private readonly sections: SectionAccessService,
    private readonly rates: ExchangeRatesService,
  ) {}

  async list(query: ListOrdersQuery, actor: RequestUser): Promise<Paginated<OrderListItemDto>> {
    const sections = await this.sections.allowedSections(actor);
    const [rows, total] = await this.repo.listOrders(query, sections ? [...sections] : null);
    return toPage(rows.map((r) => toOrderListItem(r, sections, canSeePrices(actor.roles as Role[]))), total, query);
  }

  /** ESS déjà saisis (demandes et fiches patients), les plus fréquents d'abord. */
  async facilities(q?: string): Promise<string[]> {
    const term = q?.trim();
    const where = { facilityName: term ? { contains: term, mode: 'insensitive' as const } : { not: null } };
    const [fromOrders, fromPatients] = await Promise.all([
      this.prisma.labOrder.groupBy({ by: ['facilityName'], where, _count: { _all: true }, orderBy: { _count: { facilityName: 'desc' } }, take: 20 }),
      this.prisma.patient.groupBy({ by: ['facilityName'], where, _count: { _all: true }, orderBy: { _count: { facilityName: 'desc' } }, take: 20 }),
    ]);
    const counts = new Map<string, number>();
    for (const r of [...fromOrders, ...fromPatients]) {
      if (r.facilityName) counts.set(r.facilityName, (counts.get(r.facilityName) ?? 0) + r._count._all);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr'))
      .slice(0, 20)
      .map(([name]) => name);
  }

  async get(id: string, actor: RequestUser): Promise<OrderDetailDto> {
    const order = await this.getOrThrow(id);
    // Cloisonnement : une demande sans examen des services de la personne n'existe pas pour elle.
    const sections = await this.sections.allowedSections(actor);
    if (sections && !order.items.some((i) => sections.has(i.exam.sectionId))) throw new NotFoundError('Demande', id);
    return this.toDetail(order, actor);
  }

  /**
   * Enregistrement d'une demande, en une seule transaction :
   * n° de demande → un échantillon par type d'échantillon → examens (tarif figé) → facture → audit.
   */
  async create(input: CreateOrderInput, actor: RequestUser): Promise<OrderDetailDto> {
    const orderId = await this.prisma.$transaction(
      async (tx) => {
        const settings = await this.lab.settings(tx);

        const patient = await tx.patient.findUnique({ where: { id: input.patientId } });
        if (!patient) throw new NotFoundError('Patient', input.patientId);
        if (!patient.isActive) throw new BusinessRuleError('PATIENT_INACTIVE', 'Ce dossier patient est désactivé.');

        // Prescripteur et ESS : ceux de la fiche patient, sauf s'ils sont fournis explicitement pour la demande.
        // La demande en garde sa propre copie (reçu, bon de résultats, statistiques, rétrocession).
        let prescriberId: string | null = null;
        if (input.prescriberId) {
          const prescriber = await tx.prescriber.findUnique({ where: { id: input.prescriberId } });
          if (!prescriber) throw new NotFoundError('Prescripteur', input.prescriberId);
          if (!prescriber.isActive) throw new BusinessRuleError('PRESCRIBER_INACTIVE', 'Ce prescripteur est désactivé.');
          prescriberId = prescriber.id;
        } else if (input.prescriberId === undefined && patient.prescriberId) {
          const prescriber = await tx.prescriber.findUnique({ where: { id: patient.prescriberId }, select: { isActive: true } });
          // Prescripteur désactivé depuis : la demande est enregistrée sans prescripteur.
          if (prescriber?.isActive) prescriberId = patient.prescriberId;
        }
        const facilityName = input.facilityName !== undefined ? input.facilityName : patient.facilityName;

        // Bilans demandés : chacun apporte ses examens, qui deviennent des examens distincts de la demande.
        const panels = input.panelIds.length
          ? await tx.examPanel.findMany({
              where: { id: { in: input.panelIds } },
              include: { items: { orderBy: { displayOrder: 'asc' }, select: { examId: true } } },
            })
          : [];
        const missingPanels = input.panelIds.filter((id) => !panels.some((p) => p.id === id && p.isActive));
        if (missingPanels.length > 0) {
          throw new BusinessRuleError('PANEL_UNAVAILABLE', `${missingPanels.length} bilan(s) demandé(s) n’existent pas ou ne sont plus commandables. Actualisez la sélection.`);
        }
        /** Bilan d'origine de chaque examen demandé au titre d'un bilan */
        const panelOfExam = new Map<string, (typeof panels)[number]>();
        for (const panel of panels) {
          for (const { examId } of panel.items) {
            const other = panelOfExam.get(examId);
            if (other) {
              throw new BusinessRuleError('EXAM_IN_TWO_PANELS', `Les bilans « ${other.name} » et « ${panel.name} » ont un examen en commun : ne demandez que l’un des deux.`);
            }
            panelOfExam.set(examId, panel);
          }
        }
        const requestedIds = [...input.examIds, ...panelOfExam.keys()];

        const exams = await tx.exam.findMany({
          where: { id: { in: requestedIds } },
          include: { sampleType: { select: { id: true, isActive: true } } },
        });
        const alreadyInPanel = input.examIds.filter((id) => panelOfExam.has(id));
        if (alreadyInPanel.length > 0) {
          const exam = exams.find((e) => e.id === alreadyInPanel[0]);
          throw new BusinessRuleError(
            'EXAM_ALREADY_IN_PANEL',
            `L’examen « ${exam?.name ?? alreadyInPanel[0]} » est déjà compris dans le bilan « ${panelOfExam.get(alreadyInPanel[0])!.name} ».`,
          );
        }
        const unavailable = requestedIds.filter((id) => !exams.some((e) => e.id === id && e.isActive));
        if (unavailable.length > 0) {
          throw new BusinessRuleError(
            'EXAM_UNAVAILABLE',
            `${unavailable.length} examen(s) demandé(s) n’existent pas ou ne sont plus commandables. Actualisez la sélection.`,
          );
        }

        await this.assertClerkOrder(tx, input, exams, actor);

        // Tarifs saisis dans la devise secondaire (ex. USD) : conversion en devise de base au taux du jour,
        // figée sur la demande et la facture (la comptabilité reste en devise de base).
        const priceCurrency = priceCurrencyFor(settings.currency, settings.secondaryCurrencyEnabled, settings.priceCurrency);
        let priceRate: string | null = null;
        if (priceCurrency !== settings.currency) {
          const rate = await this.rates.today(tx);
          if (!rate) {
            throw new BusinessRuleError(
              'RATE_REQUIRED',
              `Les tarifs sont en ${priceCurrency} : saisissez d'abord le taux du jour (Caisse) pour enregistrer la demande.`,
            );
          }
          priceRate = rate.cdfPerUsd.toFixed(4);
        }
        const basePrice = (price: { toFixed(dp: number): string }): string =>
          priceRate ? fromCents(convertCents(toCents(price.toFixed(2)), priceCurrency, settings.currency, priceRate)) : price.toFixed(2);

        const order = await this.repo.createOrder(
          {
            number: await this.numbering.orderNumber(tx, settings.timezone),
            patientId: patient.id,
            prescriberId,
            priority: input.priority,
            clinicalInfo: input.clinicalInfo ?? null,
            facilityName: facilityName ?? null,
            createdById: actor.id,
          },
          tx,
        );

        // Un échantillon (un tube, un flacon…) par type d'échantillon, tous sous le même n° de code-barres :
        // c'est le type d'échantillon, imprimé sur l'étiquette, qui distingue les tubes d'une même demande.
        const sampleCode = await this.numbering.sampleNumber(tx, settings.timezone);
        const byType = new Map<string, typeof exams>();
        for (const exam of exams) byType.set(exam.sampleTypeId, [...(byType.get(exam.sampleTypeId) ?? []), exam]);

        const lines: { orderItemId: string | null; panelId?: string; label: string; amount: string; priceAmount: string | null }[] = [];
        const sampleNumbers: string[] = [];
        for (const [sampleTypeId, group] of byType) {
          const sample = await this.repo.createSample(
            { number: sampleCode, orderId: order.id, sampleTypeId },
            tx,
          );
          sampleNumbers.push(sample.number);
          for (const exam of group) {
            const panel = panelOfExam.get(exam.id);
            const item = await this.repo.createItem(
              {
                orderId: order.id,
                examId: exam.id,
                examCode: exam.code,
                examName: exam.name,
                // Examen d'un bilan : le prix est porté par la ligne de facture du bilan.
                unitPrice: panel ? '0.00' : basePrice(exam.price),
                panelId: panel?.id ?? null,
                panelName: panel?.name ?? null,
                sampleId: sample.id,
              },
              tx,
            );
            if (panel) continue;
            lines.push({
              orderItemId: item.id,
              label: `${exam.code} — ${exam.name}`,
              amount: basePrice(exam.price),
              priceAmount: priceRate ? exam.price.toFixed(2) : null,
            });
          }
        }

        // Une ligne par bilan, au prix forfaitaire du bilan.
        for (const panel of panels) {
          lines.push({
            orderItemId: null,
            panelId: panel.id,
            label: `${panel.code} — ${panel.name}`,
            amount: basePrice(panel.price),
            priceAmount: priceRate ? panel.price.toFixed(2) : null,
          });
        }

        const invoice = await this.invoices.createForOrder(tx, {
          orderId: order.id,
          patientId: patient.id,
          lines,
          payerName: input.payerName ?? null,
          coveragePercent: input.coveragePercent,
          timeZone: settings.timezone,
          priceCurrency: priceRate ? priceCurrency : null,
          priceRate,
        });

        await this.audit.record(tx, {
          action: 'CREATE',
          entity: 'Order',
          entityId: order.id,
          after: {
            number: order.number,
            patientId: patient.id,
            patientCode: patient.code,
            prescriberId: order.prescriberId,
            priority: order.priority,
            clinicalInfo: order.clinicalInfo,
            facilityName: order.facilityName,
            exams: exams.map((e) => ({
              code: e.code,
              ...(panelOfExam.has(e.id)
                ? { panel: panelOfExam.get(e.id)!.code }
                : { price: e.price.toFixed(2), ...(priceRate ? { priceCurrency, billed: basePrice(e.price) } : {}) }),
            })),
            panels: panels.map((p) => ({ code: p.code, price: p.price.toFixed(2), ...(priceRate ? { priceCurrency, billed: basePrice(p.price) } : {}) })),
            ...(priceRate ? { exchangeRate: priceRate } : {}),
            samples: sampleNumbers,
            invoice: invoice.number,
          },
        });
        return order.id;
      },
      { timeout: 20_000 },
    );
    return this.get(orderId, actor);
  }

  /** Data clerk : charge virale et PCR-DNA de ses services seulement ; la prise en charge relève de la réception. */
  private async assertClerkOrder(tx: Db, input: CreateOrderInput, exams: { name: string; sectionId: string; complementaryForm: string | null }[], actor: RequestUser): Promise<void> {
    if (!isDataClerkOnly(actor.roles as Role[])) return;
    const allowed = await this.sections.allowedSections(actor, tx);
    const refused = exams.find((e) => !(COMPLEMENTARY_FORM_KINDS as readonly string[]).includes(e.complementaryForm ?? '') || !allowed?.has(e.sectionId));
    if (refused || input.panelIds.length > 0) {
      throw new BusinessRuleError(
        'CLERK_EXAM_NOT_ALLOWED',
        `Votre compte enregistre seulement les demandes de charge virale et de PCR-DNA (EID) de votre service${refused ? ` : « ${refused.name} » relève de la réception` : ''}.`,
      );
    }
    if (input.coveragePercent > 0 || input.payerName) throw new BusinessRuleError('CLERK_COVERAGE_NOT_ALLOWED', 'La prise en charge par un tiers est enregistrée par la réception.');
  }

  async cancel(id: string, input: CancelOrderInput, actor: RequestUser): Promise<OrderDetailDto> {
    await this.prisma.$transaction(async (tx) => {
      await this.repo.lock('lab_orders', id, tx);
      const order = await this.getOrThrow(id, tx);
      if (order.status === 'CANCELLED') throw new BusinessRuleError('ORDER_ALREADY_CANCELLED', 'Cette demande est déjà annulée.');
      if (order.samples.some((s) => s.status === 'RECEIVED')) {
        throw new BusinessRuleError(
          'ORDER_ALREADY_RECEIVED',
          'Des échantillons ont déjà été reçus au laboratoire : la demande ne peut plus être annulée.',
        );
      }
      await this.invoices.cancelForOrder(tx, id, input.reason);
      const next = await this.repo.updateOrder(
        id,
        { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: actor.id, cancellationReason: input.reason },
        tx,
      );
      await this.audit.record(tx, {
        action: 'DELETE',
        entity: 'Order',
        entityId: id,
        before: { number: order.number, status: order.status },
        after: { number: next.number, status: next.status },
        reason: input.reason,
      });
    });
    return this.get(id, actor);
  }

  /** Recalcule et enregistre le statut de la demande après une opération sur ses échantillons. */
  async refreshStatus(tx: Db, orderId: string): Promise<void> {
    const order = await tx.labOrder.findUnique({ where: { id: orderId }, select: { status: true } });
    if (!order || order.status === 'CANCELLED') return;
    const [samples, items] = await Promise.all([
      this.repo.sampleStates(orderId, tx),
      tx.orderItem.findMany({ where: { orderId }, select: { analysisStatus: true } }),
    ]);
    const status = computeOrderStatus(
      samples.map((s) => ({ status: s.status, itemCount: s._count.items })),
      false,
      items.map((i) => i.analysisStatus),
    );
    if (status !== order.status) await this.repo.updateOrder(orderId, { status }, tx);
  }

  private async getOrThrow(id: string, db: Db = this.prisma): Promise<OrderDetailRow> {
    const order = await this.repo.findOrder(id, db);
    if (!order) throw new NotFoundError('Demande', id);
    return order;
  }

  private async toDetail(order: OrderDetailRow, actor: RequestUser): Promise<OrderDetailDto> {
    const [names, settings, sections] = await Promise.all([
      this.lab.userNames([order.createdById, ...sampleUserIds(order.samples)]),
      this.lab.settings(),
      this.sections.allowedSections(actor),
    ]);
    return toOrderDetail(order, names, settings.requirePaymentBeforeCollection, sections, canSeePrices(actor.roles as Role[]));
  }
}
