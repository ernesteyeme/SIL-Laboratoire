import ExcelJS from 'exceljs';
import { NON_CONFORMITY_TYPE_LABELS, RESULT_FLAG_LABELS, SEX_LABELS, type NonConformityType, type SectionRegisterRowDto, type SectionStatsDto } from '@lims/shared';

const BRAND = 'FF0F766E';

interface Input {
  stats: SectionStatsDto;
  register: SectionRegisterRowDto[];
  registerTotal: number;
  labName: string;
  formatDateTime: (iso: string) => string;
}

/** Feuille avec un titre, une ligne d'en-têtes stylée, des lignes, des largeurs et un filtre automatique. */
export function sheet(wb: ExcelJS.Workbook, name: string, title: string, headers: { label: string; width: number; numFmt?: string }[], rows: (string | number | null)[][]) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 3 }] });
  ws.getCell('A1').value = title;
  ws.getCell('A1').font = { bold: true, size: 13, color: { argb: BRAND } };
  const head = ws.getRow(3);
  headers.forEach((h, i) => {
    const cell = head.getCell(i + 1);
    cell.value = h.label;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND } };
    cell.alignment = { vertical: 'middle', wrapText: true };
    ws.getColumn(i + 1).width = h.width;
    if (h.numFmt) ws.getColumn(i + 1).numFmt = h.numFmt;
  });
  rows.forEach((r) => ws.addRow(r));
  if (rows.length > 0) ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3 + rows.length, column: headers.length } };
  return ws;
}

export async function buildSectionStatsWorkbook({ stats, register, registerTotal, labName, formatDateTime }: Input): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = labName;
  wb.created = new Date();
  const s = stats;
  const label = `${s.section.name} — du ${s.period.from} au ${s.period.to}`;

  // Synthèse
  const syn = wb.addWorksheet('Synthèse');
  syn.getColumn(1).width = 48;
  syn.getColumn(2).width = 18;
  syn.getCell('A1').value = labName;
  syn.getCell('A1').font = { bold: true, size: 14, color: { argb: BRAND } };
  syn.getCell('A2').value = `Rapport d'activité du service ${s.section.name}`;
  syn.getCell('A2').font = { bold: true, size: 12 };
  syn.getCell('A3').value = `Période : du ${s.period.from} au ${s.period.to} · édité le ${formatDateTime(s.generatedAt)}`;
  const kpis: [string, number | string | null][] = [
    ['Demandes comportant un examen du service', s.activity.orders],
    ['Patients', s.activity.patients],
    ['Examens demandés', s.activity.examsRequested],
    ['Examens validés', s.activity.examsValidated],
    ['Examens en cours (à l’instant)', s.activity.examsPendingNow],
    ['Échantillons reçus', s.activity.samplesReceived],
    ['Échantillons refusés', s.activity.samplesRejected],
    ['Valeurs critiques détectées', s.results.criticalAlerts],
    ['Délai médian réception → validation (h)', s.delays.overall.medianHours],
    ['Délai 90e centile (h)', s.delays.overall.p90Hours],
    ['Examens rendus dans le délai cible (%)', s.delays.overall.withinTargetPercent],
    ['Examens en retard (à l’instant)', s.delays.overdueNow],
  ];
  kpis.forEach(([k, v], i) => {
    const row = syn.getRow(5 + i);
    row.getCell(1).value = k;
    row.getCell(2).value = v;
    row.getCell(2).font = { bold: true };
  });

  sheet(
    wb,
    'Activité par examen',
    `Activité par examen — ${label}`,
    [
      { label: 'Code', width: 12 },
      { label: 'Examen', width: 40 },
      { label: 'Demandés', width: 12 },
      { label: 'Validés', width: 12 },
      { label: 'En cours', width: 12 },
    ],
    s.activity.byExam.map((r) => [r.examCode, r.examName, r.requested, r.validated, r.pendingNow]),
  );

  sheet(
    wb,
    s.activity.granularity === 'day' ? 'Activité par jour' : 'Activité par mois',
    `Activité par ${s.activity.granularity === 'day' ? 'jour' : 'mois'} — ${label}`,
    [
      { label: s.activity.granularity === 'day' ? 'Jour' : 'Mois', width: 14 },
      { label: 'Examens demandés', width: 18 },
      { label: 'Examens validés', width: 18 },
    ],
    s.activity.byPeriod.map((r) => [r.bucket, r.requested, r.validated]),
  );

  sheet(
    wb,
    'Résultats par paramètre',
    `Répartition des résultats validés — ${label}`,
    [
      { label: 'Examen', width: 10 },
      { label: 'Paramètre', width: 30 },
      { label: 'Unité', width: 10 },
      { label: 'Résultats', width: 11 },
      { label: 'Normaux', width: 10 },
      { label: 'Bas', width: 8 },
      { label: 'Élevés', width: 8 },
      { label: 'Critiques bas', width: 12 },
      { label: 'Critiques hauts', width: 13 },
      { label: 'Anormaux (qualitatif)', width: 14 },
      { label: 'Sans interprétation', width: 14 },
      { label: 'Minimum', width: 11, numFmt: '0.###' },
      { label: 'Maximum', width: 11, numFmt: '0.###' },
      { label: 'Moyenne', width: 11, numFmt: '0.###' },
      { label: 'Médiane', width: 11, numFmt: '0.###' },
      { label: 'Valeurs les plus fréquentes', width: 40 },
    ],
    s.results.byParameter.map((r) => [
      r.examCode,
      r.parameterName,
      r.unit,
      r.total,
      r.normal,
      r.low,
      r.high,
      r.criticalLow,
      r.criticalHigh,
      r.abnormal,
      r.notInterpreted,
      r.min,
      r.max,
      r.mean,
      r.median,
      r.topValues.map((t) => `${t.value} (${t.count})`).join(' ; ') || null,
    ]),
  );

  const delays = sheet(
    wb,
    'Délais',
    `Délais réception → validation — ${label}`,
    [
      { label: 'Code', width: 12 },
      { label: 'Examen', width: 40 },
      { label: 'Délai cible (h)', width: 14 },
      { label: 'Examens validés', width: 15 },
      { label: 'Médiane (h)', width: 12 },
      { label: '90e centile (h)', width: 14 },
      { label: 'Dans le délai (%)', width: 15 },
    ],
    s.delays.byExam.map((r) => [r.examCode, r.examName, r.targetHours, r.count, r.medianHours, r.p90Hours, r.withinTargetPercent]),
  );
  const start = delays.rowCount + 2;
  delays.getCell(`A${start}`).value = 'Non-conformités des échantillons du service';
  delays.getCell(`A${start}`).font = { bold: true };
  s.delays.rejectionsByType.forEach((r, i) => {
    delays.getCell(`A${start + 1 + i}`).value = NON_CONFORMITY_TYPE_LABELS[r.type as NonConformityType] ?? r.type;
    delays.getCell(`B${start + 1 + i}`).value = r.count;
  });

  const reg = sheet(
    wb,
    'Registre',
    `Registre des résultats validés — ${label}${register.length < registerTotal ? ` (${register.length} premières lignes sur ${registerTotal})` : ''}`,
    [
      { label: 'Validé le', width: 16 },
      { label: 'Demande', width: 18 },
      { label: 'Code patient', width: 14 },
      { label: 'Patient', width: 30 },
      { label: 'Sexe', width: 10 },
      { label: 'Âge', width: 10 },
      { label: 'Examen', width: 10 },
      { label: 'Paramètre', width: 28 },
      { label: 'Résultat', width: 14 },
      { label: 'Unité', width: 10 },
      { label: 'Interprétation', width: 14 },
      { label: 'Référence', width: 16 },
      { label: 'Validé par', width: 22 },
    ],
    register.map((r) => [
      formatDateTime(r.validatedAt),
      r.orderNumber,
      r.patientCode,
      r.patientName,
      SEX_LABELS[r.sex],
      r.age,
      r.examCode,
      r.parameterName,
      r.value,
      r.unit,
      r.flag ? RESULT_FLAG_LABELS[r.flag] : null,
      r.reference,
      r.validatedBy,
    ]),
  );
  reg.eachRow((row, i) => {
    if (i <= 3) return;
    const flag = register[i - 4]?.flag;
    if (flag === 'CRITICAL_LOW' || flag === 'CRITICAL_HIGH') row.font = { bold: true, color: { argb: 'FFB91C1C' } };
    else if (flag && flag !== 'NORMAL') row.getCell(9).font = { bold: true };
  });

  return Buffer.from(await wb.xlsx.writeBuffer());
}
