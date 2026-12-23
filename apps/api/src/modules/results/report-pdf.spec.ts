import PDFDocument from 'pdfkit';
import { buildReportPdf, lastAnalysisDate, type ReportContent } from './report-pdf';
import { molecularInfo } from './reports.service';

const at = (iso: string | null) => ({ enteredAt: iso ? new Date(iso) : null });

describe('Date d’analyse du bon de résultats', () => {
  it('jours différents : date de la dernière analyse', () => {
    expect(lastAnalysisDate([at('2026-12-22T08:00:00Z'), at(null), at('2026-12-20T08:00:00Z')], 'Africa/Kinshasa')).toBe('22/12/2026');
  });

  it('jour du laboratoire (23 h 30 UTC = lendemain à Kinshasa), rien si aucune date', () => {
    expect(lastAnalysisDate([at('2026-12-21T23:30:00Z')], 'Africa/Kinshasa')).toBe('22/12/2026');
    expect(lastAnalysisDate([at(null)], 'Africa/Kinshasa')).toBeNull();
  });
});

describe('Bon de charge virale et de PCR-DNA', () => {
  const patient = { province: 'Kinshasa', healthZone: 'Gombe' };
  it('partenaire de la fiche, province et zone de santé du patient', () => {
    const vl = { exam: { complementaryForm: 'VL' }, complementaryForm: { data: { partenaire: ' PATH ', motif: 'ROUTINE' } } };
    expect(molecularInfo([vl], patient)).toEqual({ partner: 'PATH', province: 'Kinshasa', healthZone: 'Gombe' });
  });
  it('fiche non remplie : partenaire vide ; autres examens : bon habituel', () => {
    expect(molecularInfo([{ exam: { complementaryForm: 'EID' }, complementaryForm: null }], patient)?.partner).toBeNull();
    expect(molecularInfo([{ exam: { complementaryForm: null }, complementaryForm: null }], patient)).toBeNull();
  });
});

describe('Confidentialité du bon', () => {
  const content = (fullName: string | null): ReportContent => ({
    lab: { name: 'Labo', shortName: null, parentOrganization: null, logo: null, address: null, city: null, country: null, phone: null, email: null, accreditation: null, directorName: null, footer: null },
    number: '1', version: 1, kind: 'FINAL', printout: true, supersedes: null, amendmentReasons: [], pendingExams: [],
    patient: { fullName, code: 'PAT-000001', sex: 'FEMALE', age: '36 ans', birthDate: '01/07/1990', externalId: null },
    order: { number: 'D1', sampleNumber: '2612230001', requestedAt: null, facility: null, prescriber: null, collectedAt: null, receivedAt: null, analyzedAt: null, clinicalInfo: null },
    molecular: fullName ? null : { partner: null, province: null, healthZone: null },
    issuedAt: '', validators: [],
    // Assez d'examens pour plusieurs pages : le rappel en haut de page est aussi contrôlé.
    sections: [{ name: 'Biologie moléculaire', exams: Array.from({ length: 30 }, (_, i) => ({
      name: `Examen ${i}`, code: `E${i}`, sampleType: 'Plasma', reservation: null, biologistComment: null,
      results: [{ name: 'ARN', value: '40', unit: null, flag: null, reference: '—', previous: null, comment: null }],
    })) }],
  });
  const printed = async (fullName: string | null) => {
    const texts: string[] = [];
    const spy = jest.spyOn(PDFDocument.prototype, 'text').mockImplementation(function (this: unknown, ...args: unknown[]) {
      texts.push(String(args[0]));
      return original.apply(this, args);
    });
    await buildReportPdf(content(fullName));
    spy.mockRestore();
    return texts;
  };
  const original = PDFDocument.prototype.text as unknown as (...args: unknown[]) => PDFKit.PDFDocument;

  it('charge virale : code du patient, aucun nom, sur toutes les pages', async () => {
    const texts = await printed(null);
    expect(texts.some((t) => /nom du patient|null/i.test(t))).toBe(false);
    expect(texts).toEqual(expect.arrayContaining(['Code patient : ', 'PAT-000001', 'PAT-000001 · échantillon 2612230001 · 1']));
  });
  it('autres examens : nom du patient', async () => {
    expect(await printed('MBUYI Test')).toEqual(expect.arrayContaining(['MBUYI Test', 'MBUYI Test · PAT-000001 · échantillon 2612230001 · 1']));
  });
});
