import type { RequestUser } from '../../core/context/request-context';
import type { Db, PrismaService } from '../../core/prisma/prisma.service';
import type { SectionAccessService } from '../../core/security/section-access.service';
import { NotificationsService } from './notifications.service';

const createMany = jest.fn();
const tx = { sectionNotification: { createMany } } as unknown as Db;
const notifFindMany = jest.fn();
const sampleFindMany = jest.fn();
const prisma = {
  sectionNotification: { findMany: notifFindMany, count: jest.fn().mockResolvedValue(1) },
  sample: { findMany: sampleFindMany },
} as unknown as PrismaService;
const sections = {
  allowedSections: jest.fn((a: RequestUser) => Promise.resolve(a.roles.includes('TECHNICIEN') ? new Set(['sec-bioch']) : null)),
} as unknown as SectionAccessService;
const service = new NotificationsService(prisma, sections);

const input = (priority: string) => ({
  sample: {
    id: 's1',
    number: '2612180001',
    orderId: 'o1',
    sampleType: { name: 'Sérum' },
    items: [
      { examName: 'Glycémie', exam: { sectionId: 'sec-bioch' } },
      { examName: 'Créatinine', exam: { sectionId: 'sec-bioch' } },
      { examName: 'Test rapide VIH', exam: { sectionId: 'sec-sero' } },
    ],
  },
  order: { number: 'DEM-2026-000010', priority, patient: { code: 'PAT-000001', lastName: 'KAYEYE', firstName: 'DARIUS' } },
  actorId: 'u-recep',
});

describe('Notifications des services', () => {
  beforeEach(() => createMany.mockClear());

  it('un échantillon prélevé notifie chaque service concerné, une fois, avec ses examens', async () => {
    await service.sampleSent(tx, input('ROUTINE'));
    const data = createMany.mock.calls[0][0].data as { sectionId: string; body: string; urgent: boolean; link: string }[];
    expect(data.map((d) => d.sectionId).sort()).toEqual(['sec-bioch', 'sec-sero']);
    expect(data.find((d) => d.sectionId === 'sec-bioch')!.body).toContain('Glycémie, Créatinine');
    expect(data.find((d) => d.sectionId === 'sec-bioch')!.body).not.toContain('Test rapide VIH');
    expect(data[0].link).toBe('/echantillons?numero=2612180001');
    expect(data.every((d) => !d.urgent)).toBe(true);
  });

  it('marque l’urgence dans le titre', async () => {
    await service.sampleSent(tx, input('URGENT'));
    const data = createMany.mock.calls[0][0].data as { title: string; urgent: boolean }[];
    expect(data.every((d) => d.urgent && d.title.startsWith('URGENT'))).toBe(true);
  });

  it('les rôles sans service (réception, administration) n’ont pas de notifications', async () => {
    await expect(service.list({ id: 'a', roles: ['ADMIN'] } as unknown as RequestUser)).resolves.toEqual({ items: [], unread: 0, awaitingReception: 0, awaitingUrgent: 0 });
  });

  it('signale les échantillons encore à réceptionner (le bip continue) et plus ceux déjà réceptionnés', async () => {
    const row = (id: string, sampleId: string, urgent: boolean) => ({
      id, sampleId, urgent, kind: 'SAMPLE_SENT', title: 't', body: null, link: null, createdAt: new Date(),
      section: { id: 'sec-bioch', name: 'Biochimie' }, reads: [],
    });
    notifFindMany.mockImplementation((args: { select?: unknown }) =>
      Promise.resolve(
        args.select
          ? [{ sampleId: 's1', urgent: false }, { sampleId: 's2', urgent: true }]
          : [row('n1', 's1', false), row('n2', 's2', true)],
      ),
    );
    // s2 (urgent) a été réceptionné : seul s1 est encore « Prélevé ».
    sampleFindMany.mockResolvedValue([{ id: 's1' }]);
    const tech = { id: 't', roles: ['TECHNICIEN'] } as unknown as RequestUser;
    const dto = await service.list(tech);
    expect(dto.awaitingReception).toBe(1);
    expect(dto.awaitingUrgent).toBe(0);
    expect(dto.items.find((n) => n.id === 'n1')!.awaitingReception).toBe(true);
    expect(dto.items.find((n) => n.id === 'n2')!.awaitingReception).toBe(false);
    expect(sampleFindMany.mock.calls[0][0].where).toMatchObject({ status: 'COLLECTED', order: { status: { not: 'CANCELLED' } } });
  });
});
