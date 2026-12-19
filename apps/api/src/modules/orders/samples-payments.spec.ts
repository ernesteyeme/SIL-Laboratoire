import type { ResultsService } from '../results/results.service';
import type { AuditService } from '../../core/audit/audit.service';
import type { LabContextService } from '../../core/common/lab-context.service';
import type { RequestUser } from '../../core/context/request-context';
import { DomainException } from '../../core/errors/domain.exception';
import type { NumberingService } from '../../core/numbering/numbering.service';
import type { PrismaService } from '../../core/prisma/prisma.service';
import type { BillingRepository } from '../billing/billing.repository';
import type { InvoicesService } from '../billing/invoices.service';
import type { ExchangeRatesService } from '../billing/exchange-rates.service';
import { PaymentsService } from '../billing/payments.service';
import type { OrdersRepository } from './orders.repository';
import type { OrdersService } from './orders.service';
import { SamplesService } from './samples.service';
import type { LedgerService } from '../ledger/ledger.service';
import type { SectionAccessService } from '../../core/security/section-access.service';
import type { NotificationsService } from '../notifications/notifications.service';

const tx = {
  tx: true,
  invoice: { findUnique: jest.fn() },
};
const prisma = { $transaction: jest.fn((fn: (t: unknown) => unknown) => fn(tx)) } as unknown as PrismaService;
const audit = { record: jest.fn() } as unknown as AuditService;
const numbering = { sampleNumber: jest.fn().mockResolvedValue('2611220099'), receiptNumber: jest.fn().mockResolvedValue('REC-2026-000001') } as unknown as NumberingService;
const decimal = (v: number) => ({ toFixed: (dp: number) => v.toFixed(dp) });

const user = (roles: RequestUser['roles']): RequestUser => ({ id: 'u1', username: 'x', fullName: 'X', roles, mustChangePassword: false });

async function expectRule(p: Promise<unknown>, rule: string) {
  await expect(p).rejects.toBeInstanceOf(DomainException);
  await p.catch((e: DomainException) => expect((e.getResponse() as { details: { rule: string } }).details.rule).toBe(rule));
}

const patient = {
  id: 'p1', code: 'PAT-000001', lastName: 'Kabila', middleName: null, firstName: 'Marie',
  sex: 'FEMALE', birthDate: null, birthDateEstimated: false, phone: null,
};
const baseOrder = { id: 'o1', number: 'DEM-2026-000001', priority: 'ROUTINE', status: 'REGISTERED', createdAt: new Date(), clinicalInfo: null, patient };

function sample(overrides: Record<string, unknown> = {}) {
  return {
    sampleType: { id: 't1', code: 'ST-EDTA', name: 'Sang total EDTA', container: null, instructions: null },
    collectedAt: null,
    collectedById: null,
    hasReservation: false,
    replaces: null,
    id: 's1',
    number: '2611220001',
    orderId: 'o1',
    sampleTypeId: 't1',
    status: 'PENDING_COLLECTION',
    receivedAt: null,
    receivedById: null,
    replacedBy: null,
    items: [{ examCode: 'NFS', exam: { sectionId: 'sec-hemato' } }],
    nonConformities: [],
    order: baseOrder,
    ...overrides,
  };
}

describe('SamplesService – règles', () => {
  const repo = {
    lock: jest.fn(),
    findSampleContext: jest.fn(),
    findSamplesByNumber: jest.fn(),
    updateSample: jest.fn((_id: string, d: object) => Promise.resolve({ ...sample(), ...d })),
    createNonConformity: jest.fn().mockResolvedValue({ id: 'nc1', type: 'HEMOLYZED', decision: 'REJECTED', comment: null }),
  } as unknown as jest.Mocked<OrdersRepository>;
  const orders = { refreshStatus: jest.fn() } as unknown as OrdersService;
  const lab = { settings: jest.fn(), userNames: jest.fn().mockResolvedValue(new Map()) } as unknown as jest.Mocked<LabContextService>;
  const results = { initializeForSample: jest.fn(), resetForSample: jest.fn() } as unknown as ResultsService;
  const sections = { allowedSections: jest.fn().mockResolvedValue(null) } as unknown as SectionAccessService;
  const notifications = { sampleSent: jest.fn() } as unknown as NotificationsService;
  const service = new SamplesService(prisma, repo, orders, numbering, lab, audit, results, sections, notifications);

  beforeEach(() => jest.clearAllMocks());

  it('un technicien ne lit ni ne réceptionne un échantillon destiné à un autre service (403)', async () => {
    (sections.allowedSections as jest.Mock).mockResolvedValue(new Set(['sec-bioch']));
    repo.findSampleContext.mockResolvedValue(sample({ status: 'COLLECTED' }) as never);
    repo.findSamplesByNumber.mockResolvedValue([sample({ status: 'COLLECTED' })] as never);
    await expect(service.getByNumber('2611220001', user(['TECHNICIEN']))).rejects.toMatchObject({ status: 403 });
    await expect(service.receive('s1', user(['TECHNICIEN']))).rejects.toMatchObject({ status: 403 });
    expect(results.initializeForSample).not.toHaveBeenCalled();
    (sections.allowedSections as jest.Mock).mockResolvedValue(new Set(['sec-hemato']));
    await expect(service.getByNumber('2611220001', user(['TECHNICIEN']))).resolves.toMatchObject([{ number: expect.any(String) }]);
    (sections.allowedSections as jest.Mock).mockResolvedValue(null);
  });

  it('code-barres commun à la demande : chaque service ne voit que son tube ; la réception voit tous les tubes', async () => {
    const serum = sample({ id: 's2', sampleTypeId: 't2', sampleType: { id: 't2', code: 'SERUM', name: 'Sérum', container: null, instructions: null }, items: [{ examCode: 'CREA', exam: { sectionId: 'sec-bioch' } }] });
    repo.findSamplesByNumber.mockResolvedValue([sample(), serum] as never);
    (sections.allowedSections as jest.Mock).mockResolvedValue(new Set(['sec-bioch']));
    const bioch = await service.getByNumber('2611220001', user(['TECHNICIEN']));
    expect(bioch.map((x) => x.sampleType.code)).toEqual(['SERUM']);
    (sections.allowedSections as jest.Mock).mockResolvedValue(null);
    const all = await service.getByNumber('2611220001', user(['RECEPTION']));
    expect(all.map((x) => x.sampleType.code)).toEqual(['ST-EDTA', 'SERUM']);
  });

  it('un tube remplacé (nouveau prélèvement) n’est plus proposé à la lecture du code-barres', async () => {
    const old = sample({ status: 'REJECTED', replacedBy: { number: '2611220009' } });
    const other = sample({ id: 's3', sampleTypeId: 't3', sampleType: { id: 't3', code: 'URINE', name: 'Urines', container: null, instructions: null } });
    repo.findSamplesByNumber.mockResolvedValue([old, other] as never);
    const found = await service.getByNumber('2611220001', user(['RECEPTION']));
    expect(found.map((x) => x.sampleType.code)).toEqual(['URINE']);
  });

  it('bloque le prélèvement d’une demande non payée si le paramètre l’exige', async () => {
    repo.findSampleContext.mockResolvedValue(sample() as never);
    lab.settings.mockResolvedValue({ requirePaymentBeforeCollection: true } as never);
    tx.invoice.findUnique.mockResolvedValue({ status: 'UNPAID' });
    await expectRule(service.collect('s1', {}, user(['RECEPTION'])), 'PAYMENT_REQUIRED');
  });

  it('dispense les demandes urgentes du paiement préalable', async () => {
    repo.findSampleContext.mockResolvedValue(sample({ order: { ...baseOrder, priority: 'URGENT' } }) as never);
    lab.settings.mockResolvedValue({ requirePaymentBeforeCollection: true } as never);
    tx.invoice.findUnique.mockResolvedValue({ status: 'UNPAID' });
    await service.collect('s1', {}, user(['RECEPTION']));
    expect(repo.updateSample).toHaveBeenCalledWith('s1', expect.objectContaining({ status: 'COLLECTED' }), tx);
    expect(orders.refreshStatus).toHaveBeenCalledWith(tx, 'o1');
  });

  it('réserve la dérogation aux biologistes', async () => {
    await expectRule(
      service.recordNonConformity('s1', { type: 'HEMOLYZED', decision: 'ACCEPTED_WITH_RESERVATION', comment: 'Légère hémolyse' }, user(['TECHNICIEN'])),
      'DEROGATION_BIOLOGIST_ONLY',
    );
  });

  it('un refus passe l’échantillon au statut REFUSÉ', async () => {
    repo.findSampleContext.mockResolvedValue(sample({ status: 'COLLECTED' }) as never);
    await service.recordNonConformity('s1', { type: 'HEMOLYZED', decision: 'REJECTED', comment: null }, user(['TECHNICIEN']));
    expect(repo.updateSample).toHaveBeenCalledWith('s1', expect.objectContaining({ status: 'REJECTED' }), tx);
  });

  it('refuse de réceptionner un échantillon non prélevé', async () => {
    repo.findSampleContext.mockResolvedValue(sample() as never);
    await expectRule(service.receive('s1', user(['TECHNICIEN'])), 'SAMPLE_NOT_COLLECTED');
  });

  it('refuse toute opération sur une demande annulée', async () => {
    repo.findSampleContext.mockResolvedValue(sample({ order: { ...baseOrder, status: 'CANCELLED' } }) as never);
    await expectRule(service.collect('s1', {}, user(['RECEPTION'])), 'ORDER_CANCELLED');
  });
});

describe('PaymentsService – règles', () => {
  const repo = {
    findOpenSession: jest.fn(),
    lock: jest.fn(),
    sumActivePayments: jest.fn(),
    createPayment: jest.fn(),
  } as unknown as jest.Mocked<BillingRepository>;
  const invoices = {
    getOrThrow: jest.fn().mockResolvedValue({
      id: 'i1',
      number: 'FAC-2026-000001',
      status: 'UNPAID',
      lines: [{ amount: decimal(10000) }],
      discountAmount: decimal(0),
      coveragePercent: 0,
    }),
  } as unknown as InvoicesService;
  const lab = { settings: jest.fn().mockResolvedValue({ timezone: 'Africa/Kinshasa' }) } as unknown as LabContextService;
  const rates = { today: jest.fn().mockResolvedValue(null) } as unknown as ExchangeRatesService;
  const ledger = { postPayment: jest.fn(), cancelPayment: jest.fn() } as unknown as LedgerService;
  const service = new PaymentsService(prisma, repo, invoices, numbering, lab, audit, rates, ledger);

  beforeEach(() => jest.clearAllMocks());

  it('exige une session de caisse ouverte', async () => {
    repo.findOpenSession.mockResolvedValue(null);
    await expectRule(service.pay('i1', { amount: '100', method: 'CASH', reference: null }, user(['CAISSE'])), 'NO_OPEN_CASH_SESSION');
  });

  const session = { id: 'cs1', number: 'CS-2026-0001', baseCurrency: 'CDF', secondaryCurrency: 'USD' };

  it('refuse une devise non acceptée par la session', async () => {
    repo.findOpenSession.mockResolvedValue(session as never);
    await expectRule(service.pay('i1', { amount: '10', currency: 'EUR', method: 'CASH', reference: null }, user(['CAISSE'])), 'CURRENCY_NOT_ACCEPTED');
  });

  it('exige le taux du jour pour un paiement en devise secondaire', async () => {
    repo.findOpenSession.mockResolvedValue(session as never);
    repo.sumActivePayments.mockResolvedValue('0.00');
    await expectRule(service.pay('i1', { amount: '10', currency: 'USD', method: 'CASH', reference: null }, user(['CAISSE'])), 'RATE_NOT_SET');
  });

  it('refuse un trop-perçu par mobile money (pas de monnaie à rendre)', async () => {
    repo.findOpenSession.mockResolvedValue(session as never);
    repo.sumActivePayments.mockResolvedValue('6000.00');
    await expectRule(
      service.pay('i1', { amount: '4000.01', method: 'MOBILE_MONEY', reference: 'MP1' }, user(['CAISSE'])),
      'AMOUNT_EXCEEDS_BALANCE',
    );
  });

  it('refuse un paiement sur une facture soldée', async () => {
    repo.findOpenSession.mockResolvedValue(session as never);
    repo.sumActivePayments.mockResolvedValue('10000.00');
    await expectRule(service.pay('i1', { amount: '1', method: 'CASH', reference: null }, user(['CAISSE'])), 'ALREADY_PAID');
  });
});
