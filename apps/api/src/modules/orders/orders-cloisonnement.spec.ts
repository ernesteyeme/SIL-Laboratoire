import { toOrderListItem } from './orders.mapper';
import type { OrderListRow } from './orders.repository';

const BIOCH = 'sec-bioch';
const BIOMOL = 'sec-biomol';

/** Demande portant un examen de biochimie (validé) et un examen de biologie moléculaire (non prélevé). */
function order(): OrderListRow {
  return {
    id: 'o1',
    number: 'DEM2026-000001',
    status: 'PARTIALLY_VALIDATED',
    priority: 'ROUTINE',
    createdAt: new Date('2026-12-18T09:00:00Z'),
    patient: { id: 'p1', code: 'PAT-000001', lastName: 'TEST', middleName: null, firstName: 'A', sex: 'FEMALE', birthDate: null, birthDateEstimated: false, phone: null },
    prescriber: null,
    invoice: { status: 'PAID' },
    items: [
      { examCode: 'CREA', examName: 'Créatinine', analysisStatus: 'VALIDATED', exam: { sectionId: BIOCH } },
      { examCode: 'CV', examName: 'Charge virale VIH', analysisStatus: 'AWAITING_SAMPLE', exam: { sectionId: BIOMOL } },
    ],
    samples: [
      { status: 'RECEIVED', items: [{ exam: { sectionId: BIOCH } }] },
      { status: 'REGISTERED', items: [{ exam: { sectionId: BIOMOL } }] },
    ],
  } as unknown as OrderListRow;
}

describe('Cloisonnement des demandes par service', () => {
  it('sans restriction : tous les examens et le statut enregistré', () => {
    const dto = toOrderListItem(order(), null);
    expect(dto.examCodes).toEqual(['CREA', 'CV']);
    expect(dto.examNames).toEqual(['Créatinine', 'Charge virale VIH']);
    expect(dto.status).toBe('PARTIALLY_VALIDATED');
  });

  it('biochimie : ses seuls examens, statut calculé sur eux (validée)', () => {
    const dto = toOrderListItem(order(), new Set([BIOCH]), false);
    expect(dto.examCodes).toEqual(['CREA']);
    expect(dto.examNames).toEqual(['Créatinine']);
    expect(dto.status).toBe('VALIDATED');
    expect(dto.invoiceStatus).toBeNull();
  });

  it('biologie moléculaire : ses seuls examens, statut calculé sur eux (enregistrée)', () => {
    const dto = toOrderListItem(order(), new Set([BIOMOL]), false);
    expect(dto.examCodes).toEqual(['CV']);
    expect(dto.examNames).toEqual(['Charge virale VIH']);
    expect(dto.status).toBe('REGISTERED');
  });
});
