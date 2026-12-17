import { sectionStatsQuerySchema } from '@lims/shared';
import type { AuditService } from '../../core/audit/audit.service';
import type { LabContextService } from '../../core/common/lab-context.service';
import type { RequestUser } from '../../core/context/request-context';
import type { PrismaService } from '../../core/prisma/prisma.service';
import type { SectionAccessService } from '../../core/security/section-access.service';
import type { IndicatorsRepository } from '../quality/indicators.repository';
import type { StatisticsRepository } from './statistics.repository';
import { StatisticsService } from './statistics.service';

const bioch = { id: 'sec-bioch', name: 'Biochimie' };
const biomol = { id: 'sec-biomol', name: 'Biologie moléculaire' };
const prisma = {
  labSection: {
    findUnique: jest.fn(({ where }: { where: { id: string } }) => Promise.resolve([bioch, biomol].find((s) => s.id === where.id) ?? null)),
    findMany: jest.fn(({ where }: { where: { id?: { in: string[] } } }) => Promise.resolve([bioch, biomol].filter((s) => !where.id || where.id.in.includes(s.id)))),
  },
} as unknown as PrismaService;
const sections = {
  allowedSections: jest.fn((a: RequestUser) => Promise.resolve(a.roles.includes('TECHNICIEN') ? new Set(['sec-bioch']) : null)),
} as unknown as SectionAccessService;
const lab = { settings: jest.fn().mockResolvedValue({ timezone: 'Africa/Kinshasa' }) } as unknown as LabContextService;
const service = new StatisticsService(prisma, {} as StatisticsRepository, {} as IndicatorsRepository, lab, sections, {} as AuditService);
const tech = { id: 't', roles: ['TECHNICIEN'] } as unknown as RequestUser;
const quality = { id: 'q', roles: ['QUALITE'] } as unknown as RequestUser;

describe('Rapports et statistiques par service', () => {
  it('un technicien ne voit que ses services ; la qualité voit tous les services', async () => {
    await expect(service.availableSections(tech)).resolves.toEqual([bioch]);
    await expect(service.availableSections(quality)).resolves.toEqual([bioch, biomol]);
  });

  it('refuse (403) les statistiques d’un service non attribué', async () => {
    await expect(service.stats('sec-biomol', { from: '2026-12-01', to: '2026-12-31' }, tech)).rejects.toMatchObject({ status: 403 });
    await expect(service.register('sec-biomol', { from: '2026-12-01', to: '2026-12-31', page: 1, pageSize: 50, flag: 'ALL' }, tech)).rejects.toMatchObject({ status: 403 });
  });

  it('valide la période (ordre des dates, 366 jours au plus)', () => {
    expect(sectionStatsQuerySchema.safeParse({ from: '2026-12-01', to: '2026-12-31' }).success).toBe(true);
    expect(sectionStatsQuerySchema.safeParse({ from: '2026-12-31', to: '2026-12-01' }).success).toBe(false);
    expect(sectionStatsQuerySchema.safeParse({ from: '2024-01-01', to: '2026-12-31' }).success).toBe(false);
  });
});
