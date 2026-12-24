import { Injectable } from '@nestjs/common';
import {
  convertCents,
  formatPrescriberName,
  fromCents,
  PAYMENT_METHOD_LABELS,
  secondaryCurrencyFor,
  toCents,
  type CancelPayoutInput,
  type CommissionPeriodQuery,
  type CommissionStatementDto,
  type CommissionSummaryDto,
  type CommissionSummaryQuery,
  type CreatePayoutInput,
  type DefaultCommissionRateInput,
  type ListPayoutsQuery,
  type Paginated,
  type PayoutReceiptDto,
  type PrescriberCommissionRateInput,
  type PrescriberPayoutDto,
} from '@lims/shared';
import type { LabSettings } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import { LabContextService } from '../../core/common/lab-context.service';
import { toPage } from '../../core/common/pagination';
import { zonedPeriod } from '../../core/common/time';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError, ConflictError, NotFoundError } from '../../core/errors/domain.exception';
import { labPeriods, NumberingService } from '../../core/numbering/numbering.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { BillingRepository } from '../billing/billing.repository';
import { expectedCash } from '../billing/billing.mapper';
import { ExchangeRatesService } from '../billing/exchange-rates.service';
import { LedgerService } from '../ledger/ledger.service';
import {
  normMoney,
  payoutAuditView,
  toLabHeader,
  toPayoutDto,
  toStatementLineDto,
  toSummaryRowDto,
} from './prescriber-commissions.mapper';
import { PrescriberCommissionsRepository, type CommissionPeriod, type PayoutRow } from './prescriber-commissions.repository';

const pct = (d: { toFixed(dp: number): string }) => d.toFixed(2);

/**
 * Collaboration médecin (rétrocessions).
 *
 * Accordée prescripteur par prescripteur, jamais automatique.
 * Règle : rétrocession = montant réellement encaissé × taux du prescripteur (10 % par défaut),
 * taux figé au moment de chaque paiement. Ni les montants impayés, ni la part tiers payant,
 * ni les paiements / factures / demandes annulés n'entrent dans le calcul.
 *
 * Un versement couvre une période [début ; fin]. Il ne peut dépasser :
 *  - le reste dû sur la période couverte (dû − versements inclus dans cette période) ;
 *  - le reste dû tous temps confondus (protège contre des périodes qui se chevauchent).
 */
@Injectable()
export class PrescriberCommissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: PrescriberCommissionsRepository,
    private readonly billing: BillingRepository,
    private readonly rates: ExchangeRatesService,
    private readonly numbering: NumberingService,
    private readonly lab: LabContextService,
    private readonly audit: AuditService,
    private readonly ledger: LedgerService,
  ) {}

  private period(from: string, to: string, settings: LabSettings): CommissionPeriod {
    return { ...zonedPeriod(from, to, settings.timezone), from, to };
  }

  // --- Lecture ----------------------------------------------------------------------

  async summary(query: CommissionSummaryQuery): Promise<CommissionSummaryDto> {
    const settings = await this.lab.settings();
    const period = this.period(query.from, query.to, settings);
    const defaultPercent = pct(settings.prescriberCommissionPercent);
    const [labCollected, rows] = await Promise.all([this.repo.labCollected(period), this.repo.summary(period, query.prescriberId, query.status)]);
    const items = rows.map((r) => toSummaryRowDto(r, defaultPercent));
    const sum = (pick: (r: (typeof items)[number]) => string) => fromCents(items.reduce((s, r) => s + toCents(pick(r)), 0));
    return {
      from: query.from,
      to: query.to,
      currency: settings.currency,
      secondaryCurrency: secondaryCurrencyFor(settings.currency, settings.secondaryCurrencyEnabled),
      defaultPercent,
      labCollected: normMoney(labCollected),
      totals: {
        collected: sum((r) => r.collected),
        commissionDue: sum((r) => r.commissionDue),
        paid: sum((r) => r.paid),
        balance: sum((r) => r.balance),
      },
      rows: items,
    };
  }

  async statement(prescriberId: string, query: CommissionPeriodQuery): Promise<CommissionStatementDto> {
    const settings = await this.lab.settings();
    const prescriber = await this.repo.findPrescriber(prescriberId);
    if (!prescriber) throw new NotFoundError('Prescripteur', prescriberId);
    const period = this.period(query.from, query.to, settings);
    const [lines, payouts, balances] = await Promise.all([
      this.repo.statementLines(prescriberId, period),
      this.repo.payoutsInPeriod(prescriberId, query.from, query.to),
      this.repo.balances(prescriberId, period, this.prisma),
    ]);
    const names = await this.lab.userNames(payouts.flatMap((p) => [p.paidById, p.cancelledById]));
    const lineDtos = lines.map(toStatementLineDto);
    const collected = lineDtos.reduce((s, l) => s + toCents(l.amount), 0);
    const due = toCents(balances.period_due);
    const paid = toCents(balances.period_paid);
    return {
      lab: toLabHeader(settings),
      from: query.from,
      to: query.to,
      prescriber: {
        id: prescriber.id,
        fullName: formatPrescriberName(prescriber),
        specialty: prescriber.specialty,
        facility: prescriber.facility,
        phone: prescriber.phone,
        isActive: prescriber.isActive,
      },
      lines: lineDtos,
      payouts: payouts.map((p) => toPayoutDto(p, names)),
      totals: {
        collected: fromCents(collected),
        commissionDue: fromCents(due),
        paid: fromCents(paid),
        balance: fromCents(due - paid),
        overallBalance: fromCents(toCents(balances.overall_due) - toCents(balances.overall_paid)),
      },
      generatedAt: new Date().toISOString(),
    };
  }

  async listPayouts(query: ListPayoutsQuery): Promise<Paginated<PrescriberPayoutDto>> {
    let range: { start: Date; end: Date } | undefined;
    if (query.from || query.to) {
      const settings = await this.lab.settings();
      range = zonedPeriod(query.from ?? '2000-01-01', query.to ?? labPeriods(new Date(), settings.timezone).isoDate, settings.timezone);
    }
    const [rows, total] = await this.repo.listPayouts(query, range);
    const names = await this.lab.userNames(rows.flatMap((p) => [p.paidById, p.cancelledById]));
    return toPage(
      rows.map((p) => toPayoutDto(p, names)),
      total,
      query,
    );
  }

  async receipt(payoutId: string): Promise<PayoutReceiptDto> {
    const payout = await this.repo.findPayout(payoutId);
    if (!payout) throw new NotFoundError('Versement de rétrocession', payoutId);
    const settings = await this.lab.settings();
    const from = payout.periodStart.toISOString().slice(0, 10);
    const to = payout.periodEnd.toISOString().slice(0, 10);
    const balances = await this.repo.balances(payout.prescriberId, this.period(from, to, settings), this.prisma);
    const names = await this.lab.userNames([payout.paidById, payout.cancelledById]);
    const due = toCents(balances.period_due);
    const paid = toCents(balances.period_paid);
    return {
      lab: toLabHeader(settings),
      payout: toPayoutDto(payout, names),
      period: { commissionDue: fromCents(due), paid: fromCents(paid), balance: fromCents(due - paid) },
    };
  }

  // --- Versements ---------------------------------------------------------------------

  async createPayout(input: CreatePayoutInput, actor: RequestUser): Promise<PrescriberPayoutDto> {
    const payout = await this.prisma.$transaction(async (tx) => {
      // Verrou du prescripteur d'abord : deux versements simultanés pour le même médecin sont sérialisés,
      // et un double envoi (même clé) voit le premier versement une fois celui-ci validé.
      await this.repo.lockPrescriber(input.prescriberId, tx);
      const existing = await this.repo.findPayoutByRequestKey(input.requestKey, tx);
      if (existing) {
        if (existing.prescriberId !== input.prescriberId || existing.tenderedAmount.toFixed(2) !== fromCents(toCents(input.amount))) {
          throw new ConflictError('Cette clé de requête a déjà servi pour un autre versement.');
        }
        return existing; // idempotence : le double clic renvoie le versement déjà enregistré
      }

      const prescriber = await this.repo.findPrescriber(input.prescriberId, tx);
      if (!prescriber) throw new NotFoundError('Prescripteur', input.prescriberId);

      const settings = await this.lab.settings(tx);
      const today = labPeriods(new Date(), settings.timezone).isoDate;
      if (input.periodEnd > today) {
        throw new BusinessRuleError('PERIOD_IN_FUTURE', 'La période couverte ne peut pas se terminer après aujourd’hui.');
      }

      // Devise : base, ou devise secondaire au taux du jour (comme les encaissements)
      const base = settings.currency;
      const secondary = secondaryCurrencyFor(base, settings.secondaryCurrencyEnabled);
      const currency = input.currency ?? base;
      if (currency !== base && currency !== secondary) {
        throw new BusinessRuleError('CURRENCY_NOT_ACCEPTED', `Devise ${currency} non acceptée (acceptées : ${[base, secondary].filter(Boolean).join(', ')}).`);
      }
      const rate = currency === base ? null : await this.rates.today(tx);
      if (currency !== base && !rate) {
        throw new BusinessRuleError(
          'RATE_NOT_SET',
          'Le taux de change du jour n’a pas été saisi : un administrateur ou le comptable doit le renseigner avant tout versement en devise.',
        );
      }
      const tenderedCents = toCents(input.amount);
      const appliedCents = convertCents(tenderedCents, currency, base, rate ? rate.cdfPerUsd.toFixed(4) : '1');

      // Session de caisse : obligatoire en espèces (les fonds sortent du tiroir), rattachée si ouverte sinon.
      const session = await this.billing.findOpenSession(actor.id, tx);
      if (input.method === 'CASH') {
        if (!session) {
          throw new BusinessRuleError('NO_OPEN_CASH_SESSION', 'Ouvrez votre session de caisse avant un versement en espèces.');
        }
        await this.billing.lock('cash_sessions', session.id, tx);
        if (currency !== session.baseCurrency && currency !== session.secondaryCurrency) {
          throw new BusinessRuleError('CURRENCY_NOT_ACCEPTED', `La session ${session.number} n’accepte pas la devise ${currency}.`);
        }
        const expected = expectedCash(session, await this.billing.sessionTotals(session.id, tx));
        const available = currency === session.baseCurrency ? expected.baseCents : (expected.secondaryCents ?? 0);
        if (tenderedCents > available) {
          throw new BusinessRuleError(
            'INSUFFICIENT_CASH',
            `Espèces insuffisantes dans la caisse : ${fromCents(available)} ${currency} disponibles pour ${fromCents(tenderedCents)} ${currency} à verser.`,
          );
        }
      }

      // Plafonds : reste dû sur la période couverte, et reste dû tous temps confondus.
      const period = this.period(input.periodStart, input.periodEnd, settings);
      const b = await this.repo.balances(input.prescriberId, period, tx);
      const periodBalance = toCents(b.period_due) - toCents(b.period_paid);
      const overallBalance = toCents(b.overall_due) - toCents(b.overall_paid);
      if (appliedCents > periodBalance) {
        throw new BusinessRuleError(
          'PAYOUT_EXCEEDS_BALANCE',
          `Le versement (${fromCents(appliedCents)} ${base}) dépasse le reste à payer sur la période (${fromCents(Math.max(0, periodBalance))} ${base}).`,
        );
      }
      if (appliedCents > overallBalance) {
        throw new BusinessRuleError(
          'PAYOUT_EXCEEDS_OVERALL_BALANCE',
          `Le versement (${fromCents(appliedCents)} ${base}) dépasse le solde global dû à ce prescripteur (${fromCents(Math.max(0, overallBalance))} ${base}) : des versements couvrent déjà une période qui chevauche celle-ci.`,
        );
      }

      const created = await this.repo.createPayout(
        {
          number: await this.numbering.prescriberPayoutNumber(tx, settings.timezone),
          requestKey: input.requestKey,
          prescriberId: input.prescriberId,
          periodStart: new Date(`${input.periodStart}T00:00:00Z`),
          periodEnd: new Date(`${input.periodEnd}T00:00:00Z`),
          amount: fromCents(appliedCents),
          currency,
          tenderedAmount: fromCents(tenderedCents),
          exchangeRate: rate ? rate.cdfPerUsd : null,
          method: input.method,
          reference: input.reference ?? null,
          note: input.note ?? null,
          cashSessionId: session?.id ?? null,
          paidById: actor.id,
        },
        tx,
      );
      await this.ledger.postPayout(tx, created.id);
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'PrescriberPayout',
        entityId: created.id,
        after: payoutAuditView(created),
        reason: `Rétrocession ${formatPrescriberName(prescriber)} du ${input.periodStart} au ${input.periodEnd} : ${PAYMENT_METHOD_LABELS[input.method]} ${fromCents(tenderedCents)} ${currency}${
          rate ? ` (taux ${rate.cdfPerUsd.toFixed(4)} CDF/USD, soit ${fromCents(appliedCents)} ${base})` : ''
        }${session ? `, session ${session.number}` : ''}`,
      });
      return created;
    });
    return this.toDto(payout);
  }

  /** Annulation (erreur de saisie) : administrateur ; en espèces, seulement tant que la session est ouverte. */
  async cancelPayout(id: string, input: CancelPayoutInput, actor: RequestUser): Promise<PrescriberPayoutDto> {
    const payout = await this.prisma.$transaction(async (tx) => {
      await this.repo.lockPayout(id, tx);
      const current = await this.repo.findPayout(id, tx);
      if (!current) throw new NotFoundError('Versement de rétrocession', id);
      if (current.status === 'CANCELLED') throw new BusinessRuleError('PAYOUT_ALREADY_CANCELLED', 'Ce versement est déjà annulé.');
      if (current.cashSessionId && current.method === 'CASH') {
        await this.billing.lock('cash_sessions', current.cashSessionId, tx);
        const session = await this.billing.findSession(current.cashSessionId, tx);
        if (session?.status !== 'OPEN') {
          throw new BusinessRuleError(
            'CASH_SESSION_CLOSED',
            'La session de caisse de ce versement est clôturée : il ne peut plus être annulé (enregistrez une régularisation).',
          );
        }
      }
      const updated = await this.repo.cancelPayout(id, actor.id, input.reason, tx);
      await this.ledger.cancelPayout(tx, id);
      await this.audit.record(tx, {
        action: 'DELETE',
        entity: 'PrescriberPayout',
        entityId: id,
        before: payoutAuditView(current),
        after: payoutAuditView(updated),
        reason: input.reason,
      });
      return updated;
    });
    return this.toDto(payout);
  }

  // --- Taux ---------------------------------------------------------------------------

  async setDefaultRate(input: DefaultCommissionRateInput, actor: RequestUser): Promise<{ percent: string }> {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.lab.settings(tx);
      const after = await this.repo.updateDefaultRate(input.percent, actor.id, tx);
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'LabSettings',
        entityId: '1',
        before: { prescriberCommissionPercent: pct(before.prescriberCommissionPercent) },
        after: { prescriberCommissionPercent: pct(after.prescriberCommissionPercent) },
        reason: 'Taux de rétrocession par défaut (s’applique aux paiements futurs)',
      });
      return { percent: pct(after.prescriberCommissionPercent) };
    });
  }

  async setPrescriberRate(prescriberId: string, input: PrescriberCommissionRateInput): Promise<{ enabled: boolean; percent: string | null }> {
    return this.prisma.$transaction(async (tx) => {
      await this.repo.lockPrescriber(prescriberId, tx);
      const before = await this.repo.findPrescriber(prescriberId, tx);
      if (!before) throw new NotFoundError('Prescripteur', prescriberId);
      const after = await this.repo.updatePrescriberRate(prescriberId, { commissionEnabled: input.enabled, commissionPercent: input.percent }, tx);
      const view = (v: { toFixed(dp: number): string } | null) => (v ? pct(v) : null);
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'Prescriber',
        entityId: prescriberId,
        before: { commissionEnabled: before.commissionEnabled, commissionPercent: view(before.commissionPercent) },
        after: { commissionEnabled: after.commissionEnabled, commissionPercent: view(after.commissionPercent) },
        reason: !input.enabled
          ? 'Rétrocession retirée (paiements futurs)'
          : input.percent === null
            ? 'Rétrocession accordée au taux par défaut (paiements futurs)'
            : `Rétrocession accordée au taux propre de ${input.percent} % (paiements futurs)`,
      });
      return { enabled: after.commissionEnabled, percent: view(after.commissionPercent) };
    });
  }

  private async toDto(p: PayoutRow): Promise<PrescriberPayoutDto> {
    const names = await this.lab.userNames([p.paidById, p.cancelledById]);
    return toPayoutDto(p, names);
  }
}
