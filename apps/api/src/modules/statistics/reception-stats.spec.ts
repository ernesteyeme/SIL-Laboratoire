import type { AuditService } from '../../core/audit/audit.service';
import type { LabContextService } from '../../core/common/lab-context.service';
import type { PrismaService } from '../../core/prisma/prisma.service';
import { hours } from './reception-stats-pdf';
import type { ReceptionStatsRepository } from './reception-stats.repository';
import { ReceptionStatsService } from './reception-stats.service';

const empty = jest.fn().mockResolvedValue([]);
const repo = {
  totals: jest.fn().mockResolvedValue({
    orders: 8, urgent: 1, cancelled: 2, patients: 3, new_patients: 1, exams: 16, expected: 16, collected: 13, received: 12, rejected: 1,
    pending_collection: 3, awaiting_reception: 1, collect_to_receive: 0.256,
  }),
  byPeriod: empty,
  bySection: jest.fn().mockResolvedValue([{ label: 'Biochimie', orders: 7, exams: 11, patients: 2 }]),
  byExam: empty,
  bySampleType: empty,
  byFacility: jest.fn().mockResolvedValue([{ label: null, orders: 6, exams: 12, patients: 2 }, { label: 'HGR Mama Yemo', orders: 2, exams: 4, patients: 1 }]),
  byPrescriber: empty,
  byPatientCategory: empty,
  bySamplingPlace: empty,
  bySex: jest.fn().mockResolvedValue([{ label: 'FEMALE', orders: 3, exams: 5, patients: 1 }]),
  byStatus: empty,
} as unknown as ReceptionStatsRepository;
const lab = { settings: jest.fn().mockResolvedValue({ timezone: 'Africa/Kinshasa' }) } as unknown as LabContextService;
const service = new ReceptionStatsService({} as PrismaService, repo, lab, {} as AuditService);

describe('Activité de la réception', () => {
  it('assemble les totaux et les répartitions (sans valeur de résultat ni montant)', async () => {
    const s = await service.stats({ from: '2026-12-01', to: '2026-12-31' });
    expect(s.totals).toMatchObject({ orders: 8, ordersUrgent: 1, ordersCancelled: 2, examsRequested: 16, samplesCollected: 13, samplesAwaitingReceptionNow: 1 });
    expect(s.totals.collectToReceiveMedianHours).toBe(0.26);
    expect(s.granularity).toBe('day');
    expect(s.byFacility.map((r) => r.label)).toEqual(['Non renseigné', 'HGR Mama Yemo']);
    expect(s.bySex[0].label).toBe('Féminin');
    expect(JSON.stringify(s)).not.toMatch(/price|amount|value/i);
  });

  it('regroupe par mois au-delà de 62 jours', async () => {
    const s = await service.stats({ from: '2026-01-01', to: '2026-12-31' });
    expect(s.granularity).toBe('month');
  });

  it('registre : n° d’échantillon sans doublon ni tube remplacé', async () => {
    const order = {
      number: 'DEM-2026-000001', priority: 'ROUTINE', status: 'COLLECTED', createdAt: new Date('2026-12-23T09:00:00Z'), createdById: null, facilityName: null, prescriber: null,
      patient: { code: 'PAT-1', lastName: 'TEST', middleName: null, firstName: null, birthDate: null, sex: 'MALE', category: null },
      items: [{ examCode: 'GLY', examName: 'Glycémie à jeun' }],
    };
    const tube = (number: string, replacedBy: { id: string } | null = null) => ({ number, status: 'COLLECTED', replacesId: null, replacedBy });
    const register = jest.fn().mockResolvedValue([
      [{ ...order, samples: [tube('2612230001'), tube('2612230001')] }, { ...order, samples: [tube('2612230002', { id: 'x' }), tube('2612230009')] }],
      2,
    ]);
    const withRegister = new ReceptionStatsService(
      {} as PrismaService,
      { register } as unknown as ReceptionStatsRepository,
      { ...lab, userNames: jest.fn().mockResolvedValue(new Map()) } as unknown as LabContextService,
      {} as AuditService,
    );
    const page = await withRegister.register({ from: '2026-12-23', to: '2026-12-23', page: 1, pageSize: 50, cancelled: 'EXCLUDE' });
    expect(page.items[0].examNames).toEqual(['Glycémie à jeun']);
    expect(page.items.map((r) => r.sampleNumbers)).toEqual([['2612230001'], ['2612230009']]);
  });

  it('affiche un délai court en minutes', () => {
    expect(hours(0.26)).toBe('16 min');
    expect(hours(2.5)).toBe('2,5 h');
    expect(hours(null)).toBe('—');
  });
});
