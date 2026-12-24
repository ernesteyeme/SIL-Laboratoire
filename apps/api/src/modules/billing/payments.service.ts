import { Injectable } from '@nestjs/common';
import {
  applicableCommissionPercent,
  computeAge,
  computeInvoiceTotals,
  convertCents,
  formatPatientName,
  formatPrescriberName,
  fromCents,
  PAYMENT_METHOD_LABELS,
  secondaryCurrencyFor,
  toCents,
  type CancelPaymentInput,
  type InvoiceDetailDto,
  type PaymentInput,
  type ReceiptDisplayDto,
  type ReceiptDto,
  type ReceiptPatientInfoDto,
} from '@lims/shared';
import type { Payment } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import { LabContextService } from '../../core/common/lab-context.service';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError, NotFoundError } from '../../core/errors/domain.exception';
import { labPeriods, NumberingService } from '../../core/numbering/numbering.service';
import { dateToIso } from '../../core/common/values';
import { PrismaService } from '../../core/prisma/prisma.service';
import { LedgerService } from '../ledger/ledger.service';
import { BillingRepository } from './billing.repository';
import { toPaymentDto } from './billing.mapper';
import { ExchangeRatesService } from './exchange-rates.service';
import { invoiceAuditView, InvoicesService } from './invoices.service';
import { settleTender } from './tender';

const money = (d: { toFixed(dp: number): string }) => d.toFixed(2);

function paymentAuditView(p: Payment) {
  return {
    number: p.number,
    invoiceId: p.invoiceId,
    cashSessionId: p.cashSessionId,
    amount: money(p.amount),
    currency: p.currency,
    tenderedAmount: money(p.tenderedAmount),
    exchangeRate: p.exchangeRate ? p.exchangeRate.toFixed(4) : null,
    changeAmount: money(p.changeAmount),
    changeCurrency: p.changeCurrency,
    method: p.method,
    reference: p.reference,
    receivedById: p.receivedById,
    commissionPercent: p.commissionPercent ? p.commissionPercent.toFixed(2) : null,
    cancelledAt: p.cancelledAt,
    cancellationReason: p.cancellationReason,
  };
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: BillingRepository,
    private readonly invoices: InvoicesService,
    private readonly numbering: NumberingService,
    private readonly lab: LabContextService,
    private readonly audit: AuditService,
    private readonly rates: ExchangeRatesService,
    private readonly ledger: LedgerService,
  ) {}

  /**
   * Encaissement sur la session de caisse ouverte de l'utilisateur.
   * Montant remis dans la devise de base ou la devise secondaire (taux du jour figé) ;
   * en espèces, l'excédent est rendu dans la devise remise.
   */
  async pay(invoiceId: string, input: PaymentInput, actor: RequestUser): Promise<{ invoice: InvoiceDetailDto; paymentId: string }> {
    const paymentId = await this.prisma.$transaction(async (tx) => {
      const session = await this.repo.findOpenSession(actor.id, tx);
      if (!session) {
        throw new BusinessRuleError('NO_OPEN_CASH_SESSION', 'Ouvrez votre session de caisse avant d’encaisser.');
      }
      await this.repo.lock('cash_sessions', session.id, tx);
      await this.repo.lock('invoices', invoiceId, tx);
      const invoice = await this.invoices.getOrThrow(invoiceId, tx);
      if (invoice.status === 'CANCELLED') throw new BusinessRuleError('INVOICE_CANCELLED', 'Cette facture est annulée.');

      const currency = input.currency ?? session.baseCurrency;
      if (currency !== session.baseCurrency && currency !== session.secondaryCurrency) {
        throw new BusinessRuleError(
          'CURRENCY_NOT_ACCEPTED',
          `Devise ${currency} non acceptée sur cette session (acceptées : ${[session.baseCurrency, session.secondaryCurrency].filter(Boolean).join(', ')}).`,
        );
      }
      const rate = currency === session.baseCurrency ? null : await this.rates.today(tx);

      const paidCents = toCents(await this.repo.sumActivePayments(invoiceId, tx));
      const totals = computeInvoiceTotals({
        lineCents: invoice.lines.map((l) => toCents(money(l.amount))),
        discountCents: toCents(money(invoice.discountAmount)),
        coveragePercent: invoice.coveragePercent,
        paidCents,
      });
      const settled = settleTender({
        tenderedCents: toCents(input.amount),
        currency,
        baseCurrency: session.baseCurrency,
        cdfPerUsd: rate ? rate.cdfPerUsd.toFixed(4) : null,
        balanceCents: totals.balanceCents,
        method: input.method,
      });
      if (!settled.ok) {
        switch (settled.rule) {
          case 'ALREADY_PAID':
            throw new BusinessRuleError('ALREADY_PAID', 'Cette facture est déjà entièrement payée.');
          case 'RATE_REQUIRED':
            throw new BusinessRuleError(
              'RATE_NOT_SET',
              'Le taux de change du jour n’a pas été saisi : un administrateur ou le comptable doit le renseigner avant tout paiement en devise.',
            );
          case 'AMOUNT_EXCEEDS_BALANCE':
            throw new BusinessRuleError(
              'AMOUNT_EXCEEDS_BALANCE',
              `Le montant (${fromCents(settled.convertedCents ?? 0)} ${session.baseCurrency}) dépasse le reste à payer (${fromCents(totals.balanceCents)} ${session.baseCurrency}). Aucune monnaie ne peut être rendue pour ce moyen de paiement.`,
            );
        }
      }

      const settings = await this.lab.settings(tx);
      // Rétrocession, si elle est accordée au prescripteur : son taux (ou le taux par défaut) figé sur le paiement.
      const prescriber = await this.repo.findOrderPrescriberRate(invoice.orderId, tx);
      const payment = await this.repo.createPayment(
        {
          number: await this.numbering.receiptNumber(tx, settings.timezone),
          invoiceId,
          cashSessionId: session.id,
          amount: fromCents(settled.appliedCents),
          currency,
          tenderedAmount: fromCents(toCents(input.amount)),
          exchangeRate: rate ? rate.cdfPerUsd : null,
          changeAmount: fromCents(settled.changeCents),
          // Monnaie rendue dans la devise remise
          changeCurrency: currency,
          method: input.method,
          reference: input.reference ?? null,
          receivedById: actor.id,
          commissionPercent: prescriber ? applicableCommissionPercent(prescriber, settings.prescriberCommissionPercent) : null,
        },
        tx,
      );
      const next = await this.invoices.recompute(tx, invoiceId);
      await this.ledger.postPayment(tx, payment.id);
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'Payment',
        entityId: payment.id,
        after: paymentAuditView(payment),
        reason: `Encaissement ${PAYMENT_METHOD_LABELS[input.method]} ${fromCents(toCents(input.amount))} ${currency} sur ${invoice.number} (session ${session.number})${
          rate ? `, taux ${rate.cdfPerUsd.toFixed(4)} CDF/USD` : ''
        }${settled.changeCents > 0 ? `, monnaie rendue ${fromCents(settled.changeCents)} ${currency}` : ''}`,
      });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Invoice',
        entityId: invoiceId,
        before: invoiceAuditView(invoice),
        after: invoiceAuditView(next),
        reason: `Paiement ${payment.number}`,
      });
      return payment.id;
    });
    return { invoice: await this.invoices.get(invoiceId), paymentId };
  }

  /** Annulation d'un paiement (erreur de saisie) : administrateur uniquement, et seulement tant que la session est ouverte. */
  async cancel(paymentId: string, input: CancelPaymentInput, actor: RequestUser): Promise<InvoiceDetailDto> {
    const invoiceId = await this.prisma.$transaction(async (tx) => {
      const payment = await this.repo.findPayment(paymentId, tx);
      if (!payment) throw new NotFoundError('Paiement', paymentId);
      await this.repo.lock('cash_sessions', payment.cashSessionId, tx);
      await this.repo.lock('invoices', payment.invoiceId, tx);
      await this.repo.lock('payments', paymentId, tx);
      const fresh = await this.repo.findPayment(paymentId, tx);
      if (!fresh || fresh.cancelledAt) throw new BusinessRuleError('PAYMENT_ALREADY_CANCELLED', 'Ce paiement est déjà annulé.');
      if (fresh.cashSession.status !== 'OPEN') {
        throw new BusinessRuleError(
          'CASH_SESSION_CLOSED',
          'La session de caisse de ce paiement est clôturée : il ne peut plus être annulé (un remboursement sera nécessaire).',
        );
      }
      const invoiceBefore = await this.invoices.getOrThrow(payment.invoiceId, tx);
      const updated = await this.repo.updatePayment(
        paymentId,
        { cancelledAt: new Date(), cancelledById: actor.id, cancellationReason: input.reason },
        tx,
      );
      const invoiceAfter = await this.invoices.recompute(tx, payment.invoiceId);
      await this.ledger.cancelPayment(tx, paymentId);
      await this.audit.record(tx, {
        action: 'DELETE',
        entity: 'Payment',
        entityId: paymentId,
        before: paymentAuditView(fresh),
        after: paymentAuditView(updated),
        reason: input.reason,
      });
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Invoice',
        entityId: payment.invoiceId,
        before: invoiceAuditView(invoiceBefore),
        after: invoiceAuditView(invoiceAfter),
        reason: `Annulation du paiement ${payment.number}`,
      });
      return payment.invoiceId;
    });
    return this.invoices.get(invoiceId);
  }

  async receipt(paymentId: string): Promise<ReceiptDto> {
    const payment = await this.repo.findPayment(paymentId);
    if (!payment) throw new NotFoundError('Paiement', paymentId);
    const [invoice, settings, names] = await Promise.all([
      this.invoices.get(payment.invoiceId),
      this.lab.settings(),
      this.lab.userNames([payment.receivedById]),
    ]);
    const paymentDto = toPaymentDto(payment, names);
    return {
      payment: paymentDto,
      invoice,
      patientInfo: await this.receiptPatientInfo(invoice.orderId, settings.timezone),
      display: await this.receiptDisplay(invoice, paymentDto.currency, paymentDto.exchangeRate, settings.currency),
      lab: {
        name: settings.name,
        address: settings.address,
        city: settings.city,
        phone: settings.phone,
        currency: settings.currency,
        secondaryCurrency: secondaryCurrencyFor(settings.currency, settings.secondaryCurrencyEnabled),
        reportFooter: settings.reportFooter,
      },
    };
  }

  /**
   * Montants du reçu dans la devise remise par le patient. Les tarifs d'origine (ex. USD) sont repris tels quels ;
   * les autres montants sont convertis au taux figé sur la facture, à défaut au taux du paiement.
   */
  private async receiptDisplay(
    invoice: InvoiceDetailDto,
    currency: string,
    paymentRate: string | null,
    baseCurrency: string,
  ): Promise<ReceiptDisplayDto> {
    const same = {
      currency: baseCurrency,
      rate: null,
      lines: invoice.lines.map((l) => ({ id: l.id, label: l.label, amount: l.amount })),
      totalAmount: invoice.totalAmount,
      discountAmount: invoice.discountAmount,
      thirdPartyAmount: invoice.thirdPartyAmount,
      patientAmount: invoice.patientAmount,
      paidAmount: invoice.paidAmount,
      balance: invoice.balance,
    };
    if (currency === baseCurrency) return same;
    const row = await this.prisma.invoice.findUnique({
      where: { id: invoice.id },
      select: { priceCurrency: true, priceRate: true, lines: { select: { id: true, priceAmount: true } } },
    });
    const originalPrices = row?.priceCurrency === currency && row.priceRate ? row : null;
    const rate = originalPrices ? originalPrices.priceRate!.toFixed(4) : paymentRate;
    if (!rate) return same;
    const conv = (amount: string) => convertCents(toCents(amount), baseCurrency, currency, rate);
    const priceOf = new Map<string, { toFixed(dp: number): string } | null>((originalPrices?.lines ?? []).map((l) => [l.id, l.priceAmount]));
    const lines = invoice.lines.map((l) => {
      const original = priceOf.get(l.id);
      return { id: l.id, label: l.label, cents: original ? toCents(original.toFixed(2)) : conv(l.amount) };
    });
    const total = lines.reduce((s, l) => s + l.cents, 0);
    const discount = conv(invoice.discountAmount);
    const thirdParty = conv(invoice.thirdPartyAmount);
    const patient = Math.max(total - discount - thirdParty, 0);
    const settled = toCents(invoice.balance) === 0;
    const paid = settled ? patient : Math.min(conv(invoice.paidAmount), patient);
    return {
      currency,
      rate,
      lines: lines.map((l) => ({ id: l.id, label: l.label, amount: fromCents(l.cents) })),
      totalAmount: fromCents(total),
      discountAmount: fromCents(discount),
      thirdPartyAmount: fromCents(thirdParty),
      patientAmount: fromCents(patient),
      paidAmount: fromCents(paid),
      balance: fromCents(settled ? 0 : patient - paid),
    };
  }

  /** Mêmes informations patient / demande que sur le bon de résultats (voir ReportsService.compose). */
  private async receiptPatientInfo(orderId: string, tz: string): Promise<ReceiptPatientInfoDto> {
    const order = await this.prisma.labOrder.findUnique({
      where: { id: orderId },
      include: {
        patient: true,
        prescriber: true,
        samples: { select: { number: true, collectedAt: true, replacedBy: { select: { id: true } } } },
        items: { select: { exam: { select: { turnaroundHours: true } } } },
      },
    });
    if (!order) throw new NotFoundError('Demande', orderId);
    const samples = order.samples.filter((s) => !s.replacedBy);
    const firstCollected = samples
      .map((s) => s.collectedAt)
      .filter((d): d is Date => !!d)
      .sort((a, b) => a.getTime() - b.getTime())[0];
    const birth = dateToIso(order.patient.birthDate);
    const longestTurnaround = Math.max(0, ...order.items.map((i) => i.exam.turnaroundHours));
    const appointment = order.items.length > 0 ? new Date(order.createdAt.getTime() + longestTurnaround * 3600_000) : undefined;
    const fmt = (d: Date | undefined) =>
      d ? new Intl.DateTimeFormat('fr-FR', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }).format(d) : null;
    return {
      fullName: formatPatientName(order.patient),
      code: order.patient.externalId || order.patient.code,
      sex: order.patient.sex,
      birthDate: order.patient.birthDate ? new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', dateStyle: 'short' }).format(order.patient.birthDate) : null,
      age: birth
        ? computeAge(birth, labPeriods(firstCollected ?? new Date(), tz).isoDate).label + (order.patient.birthDateEstimated ? ' (estimé)' : '')
        : null,
      sampleNumber: [...new Set(samples.map((s) => s.number))].join(', ') || order.number,
      facility: order.facilityName,
      prescriber: order.prescriber ? formatPrescriberName(order.prescriber) : null,
      collectedAt: fmt(firstCollected),
      clinicalInfo: order.clinicalInfo,
      // Date seule : l'heure du rendez-vous n'est pas imprimée.
      appointmentAt: appointment ? new Intl.DateTimeFormat('fr-FR', { timeZone: tz, dateStyle: 'short' }).format(appointment) : null,
    };
  }
}
