import { groupTransmission, type TransmissionItem } from './transmission-list.service';

const item = (over: { code: string; number?: string; orderId?: string; status?: string; section?: string; type?: string; hours?: number[]; createdAt?: string; sample?: string; molecular?: boolean; externalId?: string }) =>
  ({
    orderId: over.orderId ?? 'o1',
    examCode: over.code,
    examName: over.code,
    analysisStatus: over.status ?? 'TO_ENTER',
    exam: { section: { id: over.section ?? 'BC', name: over.section ?? 'BC', exams: over.molecular ? [{ id: 'cv' }] : [] } },
    sample: { number: over.number ?? '261223002', status: over.sample ?? 'RECEIVED', sampleType: { name: over.type ?? 'Sang' } },
    order: {
      createdAt: new Date(over.createdAt ?? '2026-12-23T09:00:00Z'),
      priority: 'ROUTINE',
      facilityName: null,
      patient: { code: 'PAT-000001', externalId: over.externalId ?? null, lastName: 'TEST', middleName: null, firstName: 'Patient', birthDate: new Date('1972-04-20T00:00:00Z'), sex: 'MALE' },
      prescriber: null,
      items: (over.hours ?? [24]).map((turnaroundHours) => ({ exam: { turnaroundHours } })),
    },
  }) as unknown as TransmissionItem;

const TZ = 'Africa/Kinshasa';

describe('Liste de transmission des échantillons', () => {
  it('un groupe par n° d’échantillon, même avec plusieurs tubes, et une partie par service', () => {
    const list = groupTransmission(
      [item({ code: 'UREE' }), item({ code: 'ECBU', type: 'Urine' }), item({ code: 'TSH', orderId: 'o2', number: '261223003' }), item({ code: 'NFS', section: 'HE' })],
      TZ,
    );
    expect(list.map((s) => [s.name, s.groups.map((g) => g.rows.length)])).toEqual([['BC', [2, 1]], ['HE', [1]]]);
    expect(list[0].groups[0].rows.map((r) => r.sampleType)).toEqual(['Sang', 'Urine']);
    expect(list[0].groups[0].patient).toMatch(/ - 20\/04\/1972 - M$/);
  });

  it('biologie moléculaire : code du patient, jamais son nom, pour tous les examens du service', () => {
    const list = groupTransmission(
      [
        item({ code: 'CV', section: 'Labo VIH', molecular: true }),
        item({ code: 'HPV', section: 'Labo VIH', molecular: true, orderId: 'o2', externalId: 'EXT-9' }),
        item({ code: 'X', section: 'Biologie Moléculaire' }),
        item({ code: 'UREE' }),
      ],
      TZ,
    );
    expect(list.map((s) => s.groups.map((g) => g.patient))).toEqual([
      ['Code patient : PAT-000001 - 20/04/1972 - M', 'Code patient : EXT-9 - 20/04/1972 - M'],
      ['Code patient : PAT-000001 - 20/04/1972 - M'],
      [expect.stringContaining('TEST')],
    ]);
  });

  it('T seulement une fois validé', () => {
    const [s] = groupTransmission(['AWAITING_SAMPLE', 'TO_ENTER', 'ENTERED', 'TECHNICAL_VALIDATED', 'VALIDATED'].map((status) => item({ code: status, status })), TZ);
    expect(s.groups[0].rows.map((r) => r.state)).toEqual(['NT', 'NT', 'NT', 'NT', 'T']);
  });

  it('RDV selon le délai le plus long de la demande, dates du fuseau du laboratoire', () => {
    const [s] = groupTransmission([item({ code: 'A', hours: [4, 48], createdAt: '2026-12-22T23:30:00Z' })], TZ);
    expect(s.groups[0].rows[0]).toMatchObject({ requestedOn: '23/12/2026', appointmentOn: '25/12/2026' });
  });

  it('échantillon refusé signalé en observation', () => {
    const [s] = groupTransmission([item({ code: 'A', sample: 'REJECTED' })], TZ);
    expect(s.groups[0].rows[0].observation).toBe('Échantillon refusé');
  });
});
