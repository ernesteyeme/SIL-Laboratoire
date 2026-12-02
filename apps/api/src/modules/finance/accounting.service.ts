import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CASH_FLOW_DIRECTION_LABELS,
  convertCents,
  ERROR_CODES,
  fromCents,
  PAYMENT_METHOD_LABELS,
  secondaryCurrencyFor,
  toCents,
  type AccountDto,
  type AccountingPeriodDto,
  type AccountingStatusDto,
  type CancelCashOperationInput,
  type CashOperationCategoryDto,
  type CashOperationDto,
  type CashOperationReceiptDto,
  type CategoryInput,
  type ClosePeriodInput,
  type CreateAccountInput,
  type CreateCashOperationInput,
  type JournalEntryDto,
  type ListCashOperationsQuery,
  type ListEntriesQuery,
  type ManualEntryInput,
  type Paginated,
  type ReopenPeriodInput,
  type ReverseEntryInput,
  type UpdateAccountInput,
} from '@lims/shared';
import { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import { LabContextService } from '../../core/common/lab-context.service';
import { toPage } from '../../core/common/pagination';
import { zonedPeriod } from '../../core/common/time';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError, ConflictError, DomainException, NotFoundError } from '../../core/errors/domain.exception';
import { labPeriods, NumberingService } from '../../core/numbering/numbering.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { BillingRepository } from '../billing/billing.repository';
import { expectedCash } from '../billing/billing.mapper';
import { ExchangeRatesService } from '../billing/exchange-rates.service';
import { LedgerService, treasuryFor } from '../ledger/ledger.service';
import { FinanceRepository, type CashOperationRow } from './finance.repository';
import { cashOperationAuditView, toAccountDto, toCashOperationDto, toCategoryDto, toEntryDto } from './finance.mapper';

/** Classes de comptes admises en contrepartie d'une rubrique de caisse. */
const CATEGORY_CLASSES = { OUT: [2, 4, 5, 6], IN: [1, 4, 5, 7] } as const;

const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

@Injectable()
export class AccountingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: FinanceRepository,
    private readonly billing: BillingRepository,
    private readonly rates: ExchangeRatesService,
    private readonly ledger: LedgerService,
    private readonly numbering: NumberingService,
    private readonly lab: LabContextService,
    private readonly audit: AuditService,
  ) {}

  // --- Plan comptable ---------------------------------------------------------------------

  async accounts(): Promise<AccountDto[]> {
    return (await this.repo.listAccounts()).map(toAccountDto);
  }

  async createAccount(input: CreateAccountInput): Promise<AccountDto> {
    return this.prisma.$transaction(async (tx) => {
      if (await this.repo.findAccountByNumber(input.number, tx)) throw new ConflictError(`Le compte ${input.number} existe déjà.`);
      const a = await this.repo.createAccount({ number: input.number, label: input.label, class: Number(input.number[0]) }, tx);
      await this.audit.record(tx, { action: 'CREATE', entity: 'Account', entityId: a.id, after: toAccountDto(a), reason: `Compte ${a.number} ${a.label}` });
      return toAccountDto(a);
    });
  }

  async updateAccount(id: string, input: UpdateAccountInput): Promise<AccountDto> {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.repo.findAccount(id, tx);
      if (!before) throw new NotFoundError('Compte', id);
      if (input.isActive === false && before.isSystem) {
        throw new BusinessRuleError('SYSTEM_ACCOUNT', `Le compte ${before.number} sert à la comptabilisation automatique : il ne peut pas être désactivé.`);
      }
      const after = await this.repo.updateAccount(id, { label: input.label, isActive: input.isActive }, tx);
      await this.audit.record(tx, { action: 'UPDATE', entity: 'Account', entityId: id, before: toAccountDto(before), after: toAccountDto(after) });
      return toAccountDto(after);
    });
  }

  // --- Rubriques de caisse ---------------------------------------------------------------------

  async categories(): Promise<CashOperationCategoryDto[]> {
    return (await this.repo.listCategories()).map(toCategoryDto);
  }

  private async checkCategoryAccount(input: CategoryInput, db: Prisma.TransactionClient) {
    const account = await this.repo.findAccount(input.accountId, db);
    if (!account || !account.isActive) throw new BusinessRuleError('ACCOUNT_INACTIVE', 'Compte de contrepartie inconnu ou désactivé.');
    const allowed: readonly number[] = CATEGORY_CLASSES[input.direction];
    if (!allowed.includes(account.class)) {
      throw new BusinessRuleError(
        'ACCOUNT_CLASS_NOT_ALLOWED',
        `Une rubrique de ${CASH_FLOW_DIRECTION_LABELS[input.direction].toLowerCase()} se rattache à un compte de classe ${allowed.join(', ')} (compte ${account.number} : classe ${account.class}).`,
      );
    }
  }

  async createCategory(input: CategoryInput): Promise<CashOperationCategoryDto> {
    return this.prisma.$transaction(async (tx) => {
      await this.checkCategoryAccount(input, tx);
      try {
        const c = await this.repo.createCategory(input, tx);
        await this.audit.record(tx, { action: 'CREATE', entity: 'CashOperationCategory', entityId: c.id, after: toCategoryDto(c) });
        return toCategoryDto(c);
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictError(`Le code ${input.code} est déjà utilisé.`);
        throw err;
      }
    });
  }

  async updateCategory(id: string, input: CategoryInput): Promise<CashOperationCategoryDto> {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.repo.findCategory(id, tx);
      if (!before) throw new NotFoundError('Rubrique', id);
      await this.checkCategoryAccount(input, tx);
      try {
        const c = await this.repo.updateCategory(id, input, tx);
        await this.audit.record(tx, { action: 'UPDATE', entity: 'CashOperationCategory', entityId: id, before: toCategoryDto(before), after: toCategoryDto(c) });
        return toCategoryDto(c);
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictError(`Le code ${input.code} est déjà utilisé.`);
        throw err;
      }
    });
  }

  // --- Opérations de caisse ----------------------------------------------------------------------

  async listOperations(query: ListCashOperationsQuery): Promise<Paginated<CashOperationDto>> {
    let range: { start: Date; end: Date } | undefined;
    if (query.from || query.to) {
      const s = await this.lab.settings();
      range = zonedPeriod(query.from ?? '2000-01-01', query.to ?? labPeriods(new Date(), s.timezone).isoDate, s.timezone);
    }
    const [rows, total] = await this.repo.listOperations(query, range);
    return toPage(await this.operationDtos(rows), total, query);
  }

  private async operationDtos(rows: CashOperationRow[]): Promise<CashOperationDto[]> {
    const names = await this.lab.userNames(rows.flatMap((o) => [o.performedById, o.cancelledById]));
    return rows.map((o) => toCashOperationDto(o, names));
  }

  async operationReceipt(id: string): Promise<CashOperationReceiptDto> {
    const o = await this.repo.findOperation(id);
    if (!o) throw new NotFoundError('Opération de caisse', id);
    const [s, entry, [dto]] = await Promise.all([this.lab.settings(), this.repo.entryForSource('CASH_OPERATION', id), this.operationDtos([o])]);
    return { lab: { name: s.name, address: s.address, city: s.city, phone: s.phone, currency: s.currency }, operation: dto, entryNumber: entry?.number ?? null };
  }

  /**
   * Dépense, recette diverse ou mouvement de fonds. En espèces : session de caisse ouverte obligatoire,
   * et une sortie ne peut dépasser les espèces disponibles. L'écriture comptable est passée dans la même transaction.
   */
  async createOperation(input: CreateCashOperationInput, actor: RequestUser): Promise<CashOperationDto> {
    try {
      const op = await this.prisma.$transaction(async (tx) => {
        const existing = await this.repo.findOperationByKey(input.requestKey, tx);
        if (existing) return existing; // double envoi : l'opération déjà enregistrée

        const category = await this.repo.findCategory(input.categoryId, tx);
        if (!category || !category.isActive) throw new BusinessRuleError('CATEGORY_INACTIVE', 'Rubrique inconnue ou désactivée.');
        if (category.direction !== input.direction) {
          throw new BusinessRuleError('CATEGORY_DIRECTION', `La rubrique « ${category.label} » est une ${CASH_FLOW_DIRECTION_LABELS[category.direction].toLowerCase()}.`);
        }
        if (!category.account.isActive) throw new BusinessRuleError('ACCOUNT_INACTIVE', `Le compte ${category.account.number} de la rubrique est désactivé.`);

        const settings = await this.lab.settings(tx);
        const base = settings.currency;
        const secondary = secondaryCurrencyFor(base, settings.secondaryCurrencyEnabled);
        const currency = input.currency ?? base;
        if (currency !== base && currency !== secondary) {
          throw new BusinessRuleError('CURRENCY_NOT_ACCEPTED', `Devise ${currency} non acceptée (acceptées : ${[base, secondary].filter(Boolean).join(', ')}).`);
        }
        const treasury = treasuryFor(input.method, currency, base);
        if (treasury.account === category.account.number) {
          throw new BusinessRuleError(
            'SAME_ACCOUNT',
            `« ${category.label} » se règle par un autre moyen que ${PAYMENT_METHOD_LABELS[input.method].toLowerCase()} (même compte ${treasury.account} des deux côtés).`,
          );
        }
        const rate = currency === base ? null : await this.rates.today(tx);
        if (currency !== base && !rate) {
          throw new BusinessRuleError('RATE_NOT_SET', 'Le taux de change du jour n’a pas été saisi : opération en devise impossible.');
        }
        const tenderedCents = toCents(input.amount);
        const appliedCents = convertCents(tenderedCents, currency, base, rate ? rate.cdfPerUsd.toFixed(4) : '1');

        let sessionId: string | null = null;
        if (input.method === 'CASH') {
          const session = await this.billing.findOpenSession(actor.id, tx);
          if (!session) throw new BusinessRuleError('NO_OPEN_CASH_SESSION', 'Ouvrez votre session de caisse avant une opération en espèces.');
          await this.billing.lock('cash_sessions', session.id, tx);
          if (currency !== session.baseCurrency && currency !== session.secondaryCurrency) {
            throw new BusinessRuleError('CURRENCY_NOT_ACCEPTED', `La session ${session.number} n’accepte pas la devise ${currency}.`);
          }
          if (input.direction === 'OUT') {
            const expected = expectedCash(session, await this.billing.sessionTotals(session.id, tx));
            const available = currency === session.baseCurrency ? expected.baseCents : (expected.secondaryCents ?? 0);
            if (tenderedCents > available) {
              throw new BusinessRuleError(
                'INSUFFICIENT_CASH',
                `Espèces insuffisantes : ${fromCents(available)} ${currency} disponibles pour ${fromCents(tenderedCents)} ${currency} à sortir.`,
              );
            }
          }
          sessionId = session.id;
        }

        const created = await this.repo.createOperation(
          {
            number: await this.numbering.cashOperationNumber(tx, settings.timezone),
            requestKey: input.requestKey,
            direction: input.direction,
            categoryId: category.id,
            amount: fromCents(appliedCents),
            currency,
            tenderedAmount: fromCents(tenderedCents),
            exchangeRate: rate ? rate.cdfPerUsd : null,
            method: input.method,
            reference: input.reference ?? null,
            counterparty: input.counterparty,
            description: input.description,
            documentRef: input.documentRef ?? null,
            cashSessionId: sessionId,
            performedById: actor.id,
          },
          tx,
        );
        await this.ledger.postCashOperation(tx, created.id);
        await this.audit.record(tx, {
          action: 'CREATE',
          entity: 'CashOperation',
          entityId: created.id,
          after: cashOperationAuditView(created),
          reason: `${CASH_FLOW_DIRECTION_LABELS[input.direction]} ${category.label} : ${fromCents(tenderedCents)} ${currency} (${PAYMENT_METHOD_LABELS[input.method]})`,
        });
        return created;
      });
      return (await this.operationDtos([op]))[0];
    } catch (err) {
      if (isUniqueViolation(err)) {
        const again = await this.prisma.cashOperation.findUnique({ where: { requestKey: input.requestKey } });
        if (again) return (await this.operationDtos([(await this.repo.findOperation(again.id))!]))[0];
      }
      throw err;
    }
  }

  async cancelOperation(id: string, input: CancelCashOperationInput, actor: RequestUser): Promise<CashOperationDto> {
    const op = await this.prisma.$transaction(async (tx) => {
      await this.repo.lockOperation(id, tx);
      const current = await this.repo.findOperation(id, tx);
      if (!current) throw new NotFoundError('Opération de caisse', id);
      if (current.status === 'CANCELLED') throw new BusinessRuleError('OPERATION_ALREADY_CANCELLED', 'Cette opération est déjà annulée.');
      if (current.cashSessionId) {
        await this.billing.lock('cash_sessions', current.cashSessionId, tx);
        const session = await this.billing.findSession(current.cashSessionId, tx);
        if (session?.status !== 'OPEN') {
          throw new BusinessRuleError('CASH_SESSION_CLOSED', 'La session de caisse de cette opération est clôturée : passez une opération inverse.');
        }
      }
      const updated = await this.repo.cancelOperation(id, actor.id, input.reason, tx);
      await this.ledger.cancelCashOperation(tx, id);
      await this.audit.record(tx, {
        action: 'DELETE',
        entity: 'CashOperation',
        entityId: id,
        before: cashOperationAuditView(current),
        after: cashOperationAuditView(updated),
        reason: input.reason,
      });
      return updated;
    });
    return (await this.operationDtos([op]))[0];
  }

  // --- Écritures ------------------------------------------------------------------------------

  async listEntries(query: ListEntriesQuery): Promise<Paginated<JournalEntryDto>> {
    const [rows, total] = await this.repo.listEntries(query);
    const names = await this.lab.userNames(rows.map((e) => e.createdById));
    return toPage(
      rows.map((e) => toEntryDto(e, names)),
      total,
      query,
    );
  }

  async getEntry(id: string): Promise<JournalEntryDto> {
    const e = await this.repo.findEntry(id);
    if (!e) throw new NotFoundError('Écriture', id);
    return toEntryDto(e, await this.lab.userNames([e.createdById]));
  }

  /** Écriture manuelle (opérations diverses, à-nouveaux, banque…) : équilibrée, datée d'un mois ouvert, jamais dans le futur. */
  async createManualEntry(input: ManualEntryInput, actor: RequestUser): Promise<JournalEntryDto> {
    const id = await this.prisma.$transaction(async (tx) => {
      const settings = await this.lab.settings(tx);
      const today = labPeriods(new Date(), settings.timezone).isoDate;
      if (input.entryDate > today) throw new BusinessRuleError('ENTRY_IN_FUTURE', 'La date de l’écriture ne peut pas être dans le futur.');
      if (await this.repo.findPeriod(input.entryDate.slice(0, 7), tx)) {
        throw new BusinessRuleError('PERIOD_CLOSED', `La période ${input.entryDate.slice(0, 7)} est clôturée.`);
      }
      const accounts = await tx.account.findMany({ where: { id: { in: input.lines.map((l) => l.accountId) } } });
      const byId = new Map(accounts.map((a) => [a.id, a]));
      for (const l of input.lines) {
        const a = byId.get(l.accountId);
        if (!a) throw new NotFoundError('Compte', l.accountId);
        if (!a.isActive) throw new BusinessRuleError('ACCOUNT_INACTIVE', `Le compte ${a.number} est désactivé.`);
      }
      // Date comptable = jour saisi : l'instant de référence est midi local de ce jour.
      const at = new Date(zonedPeriod(input.entryDate, input.entryDate, settings.timezone).start.getTime() + 12 * 3600_000);
      const entry = await this.ledger.createEntry(tx, {
        journal: input.journalCode,
        at,
        label: input.label,
        reference: input.reference ?? null,
        createdById: actor.id,
        lines: input.lines.map((l) => ({
          account: byId.get(l.accountId)!.number,
          label: l.label ?? null,
          debit: toCents(l.debit),
          credit: toCents(l.credit),
        })),
      });
      if (!entry) throw new BusinessRuleError('EMPTY_ENTRY', 'Écriture vide.');
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'JournalEntry',
        entityId: entry.id,
        after: { number: entry.number, journal: input.journalCode, date: input.entryDate, label: input.label, lines: input.lines },
        reason: `Écriture manuelle ${entry.number}`,
      });
      return entry.id;
    });
    return this.getEntry(id);
  }

  /** Contre-passation d'une écriture manuelle (les écritures automatiques se corrigent en annulant le document d'origine). */
  async reverseEntry(id: string, input: ReverseEntryInput, actor: RequestUser): Promise<JournalEntryDto> {
    const newId = await this.prisma.$transaction(async (tx) => {
      const e = await this.repo.findEntry(id, tx);
      if (!e) throw new NotFoundError('Écriture', id);
      if (e.sourceType) {
        throw new BusinessRuleError(
          'AUTOMATIC_ENTRY',
          'Écriture automatique : annulez le document d’origine (paiement, versement, opération de caisse) pour la contre-passer.',
        );
      }
      if (e.reversedBy) throw new BusinessRuleError('ALREADY_REVERSED', `Écriture déjà contre-passée par ${e.reversedBy.number}.`);
      const reversal = await this.ledger.reverse(tx, e, { type: 'MANUAL_REVERSAL', id: e.id }, new Date(), input.reason, actor.id);
      if (!reversal) throw new NotFoundError('Écriture', id);
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'JournalEntry',
        entityId: reversal.id,
        after: { number: reversal.number, reversalOf: e.number },
        reason: `Contre-passation de ${e.number} : ${input.reason}`,
      });
      return reversal.id;
    });
    return this.getEntry(newId);
  }

  // --- Périodes et état ---------------------------------------------------------------------------

  async status(): Promise<AccountingStatusDto> {
    const [unposted, periods, last] = await Promise.all([this.ledger.unposted(), this.periods(), this.repo.lastEntryDate()]);
    return { unposted, closedPeriods: periods, lastEntryDate: last ? last.toISOString().slice(0, 10) : null };
  }

  async periods(): Promise<AccountingPeriodDto[]> {
    const rows = await this.repo.listPeriods();
    const names = await this.lab.userNames(rows.map((p) => p.closedById));
    return rows.map((p) => ({ period: p.period, closedAt: p.closedAt.toISOString(), closedBy: names.get(p.closedById) ?? null, note: p.note }));
  }

  async closePeriod(period: string, input: ClosePeriodInput, actor: RequestUser): Promise<AccountingPeriodDto[]> {
    await this.prisma.$transaction(async (tx) => {
      const settings = await this.lab.settings(tx);
      const currentMonth = labPeriods(new Date(), settings.timezone).isoDate.slice(0, 7);
      if (period >= currentMonth) throw new BusinessRuleError('PERIOD_NOT_ENDED', 'Seul un mois terminé peut être clôturé.');
      if (await this.repo.findPeriod(period, tx)) throw new BusinessRuleError('PERIOD_ALREADY_CLOSED', `La période ${period} est déjà clôturée.`);
      const pending = await this.ledger.unposted(tx);
      const total = pending.payments + pending.payouts + pending.cashSessions + pending.cashOperations;
      if (total > 0) {
        throw new BusinessRuleError('UNPOSTED_DOCUMENTS', `${total} document(s) de caisse ne sont pas encore comptabilisés : lancez la reprise avant de clôturer.`);
      }
      await this.repo.createPeriod({ period, closedById: actor.id, note: input.note ?? null }, tx);
      await this.audit.record(tx, { action: 'CREATE', entity: 'AccountingPeriod', entityId: period, reason: `Clôture de la période ${period}${input.note ? ` : ${input.note}` : ''}` });
    });
    return this.periods();
  }

  async reopenPeriod(period: string, input: ReopenPeriodInput, actor: RequestUser): Promise<AccountingPeriodDto[]> {
    if (!actor.roles.includes('ADMIN')) throw new DomainException(HttpStatus.FORBIDDEN, ERROR_CODES.ACCESS_DENIED, 'Réouverture réservée à l’administrateur.');
    await this.prisma.$transaction(async (tx) => {
      const p = await this.repo.findPeriod(period, tx);
      if (!p) throw new BusinessRuleError('PERIOD_NOT_CLOSED', `La période ${period} n’est pas clôturée.`);
      await this.repo.deletePeriod(period, tx);
      await this.audit.record(tx, { action: 'DELETE', entity: 'AccountingPeriod', entityId: period, reason: `Réouverture de la période ${period} : ${input.reason}` });
    });
    return this.periods();
  }

  backfill() {
    return this.ledger.backfill();
  }
}
