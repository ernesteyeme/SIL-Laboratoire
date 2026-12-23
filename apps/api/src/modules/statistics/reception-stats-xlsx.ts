import ExcelJS from 'exceljs';
import { ORDER_PRIORITY_LABELS, ORDER_STATUS_LABELS, SEX_LABELS, type OrderPriority, type OrderStatus, type ReceptionBreakdownRow, type ReceptionRegisterRowDto, type ReceptionStatsDto } from '@lims/shared';
import { sheet } from './statistics-xlsx';

const BRAND = 'FF0F766E';

interface Input {
  stats: ReceptionStatsDto;
  register: ReceptionRegisterRowDto[];
  registerTotal: number;
  labName: string;
  formatDateTime: (iso: string) => string;
}

const breakdown = (wb: ExcelJS.Workbook, name: string, title: string, first: string, list: ReceptionBreakdownRow[]) =>
  sheet(
    wb,
    name,
    title,
    [
      { label: first, width: 40 },
      { label: 'Demandes', width: 12 },
      { label: 'Examens', width: 12 },
      { label: 'Patients', width: 12 },
    ],
    list.map((r) => [r.label, r.orders, r.exams, r.patients]),
  );

/** Classeur de l'activité de la réception : synthèse, répartitions et registre des demandes. */
export async function buildReceptionStatsWorkbook({ stats: s, register, registerTotal, labName, formatDateTime }: Input): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = labName;
  wb.created = new Date();
  const label = `du ${s.period.from} au ${s.period.to}`;

  const syn = wb.addWorksheet('Synthèse');
  syn.getColumn(1).width = 52;
  syn.getColumn(2).width = 16;
  syn.getCell('A1').value = labName;
  syn.getCell('A1').font = { bold: true, size: 14, color: { argb: BRAND } };
  syn.getCell('A2').value = "Rapport d'activité de la réception";
  syn.getCell('A2').font = { bold: true, size: 12 };
  syn.getCell('A3').value = `Période ${label} · édité le ${formatDateTime(s.generatedAt)}`;
  const t = s.totals;
  const kpis: [string, number | null][] = [
    ['Demandes enregistrées', t.orders],
    ['dont urgentes', t.ordersUrgent],
    ['Demandes annulées', t.ordersCancelled],
    ['Patients (distincts)', t.patients],
    ['Nouveaux dossiers patients', t.newPatients],
    ['Examens demandés', t.examsRequested],
    ['Échantillons prévus', t.samplesExpected],
    ['Échantillons prélevés', t.samplesCollected],
    ['Échantillons réceptionnés par les services', t.samplesReceived],
    ['Échantillons rejetés', t.samplesRejected],
    ['À prélever (à l’instant)', t.samplesPendingCollectionNow],
    ['Prélevés, en attente de réception (à l’instant)', t.samplesAwaitingReceptionNow],
    ['Délai médian prélèvement → réception (h)', t.collectToReceiveMedianHours],
  ];
  kpis.forEach(([k, v], i) => {
    const row = syn.getRow(5 + i);
    row.getCell(1).value = k;
    row.getCell(2).value = v ?? '—';
    row.getCell(2).font = { bold: true };
  });

  sheet(
    wb,
    s.granularity === 'day' ? 'Par jour' : 'Par mois',
    `Activité ${s.granularity === 'day' ? 'quotidienne' : 'mensuelle'} — ${label}`,
    [
      { label: s.granularity === 'day' ? 'Jour' : 'Mois', width: 14 },
      { label: 'Demandes', width: 12 },
      { label: 'Examens', width: 12 },
      { label: 'Échantillons prélevés', width: 20 },
      { label: 'Échantillons réceptionnés', width: 22 },
    ],
    s.byPeriod.map((r) => [r.bucket, r.orders, r.exams, r.samplesCollected, r.samplesReceived]),
  );
  breakdown(wb, 'Par service', `Demandes et examens par service — ${label}`, 'Service', s.bySection);
  sheet(
    wb,
    'Examens demandés',
    `Examens demandés — ${label}`,
    [
      { label: 'Code', width: 12 },
      { label: 'Examen', width: 40 },
      { label: 'Service', width: 24 },
      { label: 'Demandés', width: 12 },
    ],
    s.byExam.map((r) => [r.examCode, r.examName, r.section, r.requested]),
  );
  sheet(
    wb,
    'Échantillons',
    `Échantillons par type — ${label}`,
    [
      { label: 'Type d’échantillon', width: 30 },
      { label: 'Prévus', width: 12 },
      { label: 'Prélevés', width: 12 },
      { label: 'Réceptionnés', width: 14 },
      { label: 'Rejetés', width: 12 },
    ],
    s.bySampleType.map((r) => [r.sampleType, r.expected, r.collected, r.received, r.rejected]),
  );
  breakdown(wb, 'Par ESS', `Demandes par ESS — ${label}`, 'ESS', s.byFacility);
  breakdown(wb, 'Par prescripteur', `Demandes par prescripteur — ${label}`, 'Prescripteur', s.byPrescriber);
  breakdown(wb, 'Par catégorie', `Demandes par catégorie de patient — ${label}`, 'Catégorie de patient', s.byPatientCategory);
  breakdown(wb, 'Par lieu de prélèvement', `Demandes par lieu de prélèvement — ${label}`, 'Lieu de prélèvement', s.bySamplingPlace);
  breakdown(wb, 'Par sexe', `Demandes par sexe — ${label}`, 'Sexe', s.bySex);

  const reg = sheet(
    wb,
    'Registre des demandes',
    `Registre des demandes — ${label}${register.length < registerTotal ? ` (${register.length} premières sur ${registerTotal})` : ''}`,
    [
      { label: 'Enregistrée le', width: 17 },
      { label: 'N° échantillon', width: 17 },
      { label: 'Priorité', width: 10 },
      { label: 'Statut', width: 22 },
      { label: 'Code patient', width: 14 },
      { label: 'Patient', width: 28 },
      { label: 'Sexe', width: 11 },
      { label: 'Âge', width: 10 },
      { label: 'Catégorie', width: 22 },
      { label: 'ESS', width: 24 },
      { label: 'Prescripteur', width: 24 },
      { label: 'Examens', width: 50 },
      { label: 'Échantillons', width: 12 },
      { label: 'Prélevés', width: 10 },
      { label: 'Enregistrée par', width: 20 },
    ],
    register.map((r) => [
      formatDateTime(r.createdAt),
      r.sampleNumbers.join(', '),
      ORDER_PRIORITY_LABELS[r.priority as OrderPriority] ?? r.priority,
      ORDER_STATUS_LABELS[r.status as OrderStatus] ?? r.status,
      r.patientCode,
      r.patientName,
      SEX_LABELS[r.sex],
      r.age,
      r.category,
      r.facilityName,
      r.prescriber,
      r.examNames.join(', '),
      r.samples,
      r.samplesCollected,
      r.createdBy,
    ]),
  );
  reg.getColumn(12).alignment = { wrapText: true };

  return Buffer.from(await wb.xlsx.writeBuffer());
}
