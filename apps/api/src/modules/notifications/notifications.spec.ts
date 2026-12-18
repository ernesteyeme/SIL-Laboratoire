import type { RequestUser } from '../../core/context/request-context';
import type { Db, PrismaService } from '../../core/prisma/prisma.service';
import type { SectionAccessService } from '../../core/security/section-access.service';
import { NotificationsService } from './notifications.service';

const createMany = jest.fn();
const tx = { sectionNotification: { createMany } } as unknown as Db;
const prisma = { sectionNotification: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) } } as unknown as PrismaService;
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
      { examCode: 'GLY', exam: { sectionId: 'sec-bioch' } },
      { examCode: 'CREA', exam: { sectionId: 'sec-bioch' } },
      { examCode: 'TDR-VIH', exam: { sectionId: 'sec-sero' } },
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
    expect(data.find((d) => d.sectionId === 'sec-bioch')!.body).toContain('GLY, CREA');
    expect(data.find((d) => d.sectionId === 'sec-bioch')!.body).not.toContain('TDR-VIH');
    expect(data[0].link).toBe('/echantillons?numero=2612180001');
    expect(data.every((d) => !d.urgent)).toBe(true);
  });

  it('marque l’urgence dans le titre', async () => {
    await service.sampleSent(tx, input('URGENT'));
    const data = createMany.mock.calls[0][0].data as { title: string; urgent: boolean }[];
    expect(data.every((d) => d.urgent && d.title.startsWith('URGENT'))).toBe(true);
  });

  it('les rôles sans service (réception, administration) n’ont pas de notifications', async () => {
    await expect(service.list({ id: 'a', roles: ['ADMIN'] } as unknown as RequestUser)).resolves.toEqual({ items: [], unread: 0 });
  });
});
