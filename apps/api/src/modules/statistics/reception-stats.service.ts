import { Injectable } from '@nestjs/common';
import {
  computeAge,
  formatPatientName,
  SEX_LABELS,
  type Paginated,
  type ReceptionBreakdownRow,
  type ReceptionRegisterQuery,
  type ReceptionRegisterRowDto,
  type ReceptionStatsDto,
  type ReceptionStatsQuery,
  type Sex,
} from '@lims/shared';
import { AuditService } from '../../core/audit/audit.service';
import { LabContextService } from '../../core/common/lab-context.service';
import { toPage } from '../../core/common/pagination';
import { zonedPeriod } from '../../core/common/time';
import { dateToIso } from '../../core/common/values';
import type { RequestUser } from '../../core/context/request-context';
import { loadLabHeader } from '../../core/pdf/lab-pdf';
import { labPeriods } from '../../core/numbering/numbering.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { buildReceptionStatsPdf } from './reception-stats-pdf';
import { buildReceptionStatsWorkbook } from './reception-stats-xlsx';
import { ReceptionStatsRepository, type ReceptionPeriod } from './reception-stats.repository';

const DAILY_MAX_DAYS = 62;
export const RECEPTION_REGISTER_EXPORT_LIMIT = 20_000;
export const RECEPTION_REGISTER_PDF_LIMIT = 1_500;
const NOT_SET = 'Non renseigné';

const rows = (list: { label: string | null; orders: number; exams: number; patients: number }[], labelOf: (l: string) => string = (l) => l): ReceptionBreakdownRow[] =>
  list.map((r) => ({ label: r.label === null ? NOT_SET : labelOf(r.label), orders: r.orders, exams: r.exams, patients: r.patients }));

/**
 * Activité de la réception : demandes enregistrées, échantillons, examens demandés, tous services confondus.
 * Aucune valeur de résultat ni montant. Réservé à la réception, la qualité et l'administration.
 */
@Injectable()
export class ReceptionStatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: ReceptionStatsRepository,
    private readonly lab: LabContextService,
    private readonly audit: AuditService,
  ) {}

  private async period(query: { from: string; to: string }): Promise<ReceptionPeriod> {
    const { timezone } = await this.lab.settings();
    const { start, end } = zonedPeriod(query.from, query.to, timezone);
    return { start, end, timezone };
  }

  async stats(query: ReceptionStatsQuery): Promise<ReceptionStatsDto> {
    const p = await this.period(query);
    const days = Math.round((p.end.getTime() - p.start.getTime()) / 86_400_000);
    const granularity = days <= DAILY_MAX_DAYS ? 'day' : 'month';
    const [t, byPeriod, bySection, byExam, bySampleType, byFacility, byPrescriber, byCategory, byPlace, bySex, byStatus] = await Promise.all([
      this.repo.totals(p),
      this.repo.byPeriod(p, granularity),
      this.repo.bySection(p),
      this.repo.byExam(p),
      this.repo.bySampleType(p),
      this.repo.byFacility(p),
      this.repo.byPrescriber(p),
      this.repo.byPatientCategory(p),
      this.repo.bySamplingPlace(p),
      this.repo.bySex(p),
      this.repo.byStatus(p),
    ]);
    return {
      period: { from: query.from, to: query.to },
      generatedAt: new Date().toISOString(),
      totals: {
        orders: t.orders,
        ordersUrgent: t.urgent,
        ordersCancelled: t.cancelled,
        patients: t.patients,
        newPatients: t.new_patients,
        examsRequested: t.exams,
        samplesExpected: t.expected,
        samplesCollected: t.collected,
        samplesReceived: t.received,
        samplesRejected: t.rejected,
        samplesPendingCollectionNow: t.pending_collection,
        samplesAwaitingReceptionNow: t.awaiting_reception,
        collectToReceiveMedianHours: t.collect_to_receive === null ? null : Math.round(t.collect_to_receive * 100) / 100,
      },
      byPeriod: byPeriod.map((r) => ({ bucket: r.bucket, orders: r.orders, exams: r.exams, samplesCollected: r.collected, samplesReceived: r.received })),
      granularity,
      bySection: rows(bySection),
      byExam: byExam.map((r) => ({ examCode: r.exam_code, examName: r.exam_name, section: r.section, requested: r.requested })),
      bySampleType: bySampleType.map((r) => ({ sampleType: r.sample_type, expected: r.expected, collected: r.collected, received: r.received, rejected: r.rejected })),
      byFacility: rows(byFacility),
      byPrescriber: rows(byPrescriber),
      byPatientCategory: rows(byCategory),
      bySamplingPlace: rows(byPlace),
      bySex: rows(bySex, (l) => SEX_LABELS[l as Sex] ?? l),
      byStatus,
    };
  }

  async register(query: ReceptionRegisterQuery): Promise<Paginated<ReceptionRegisterRowDto>> {
    const p = await this.period(query);
    const [list, total] = await this.repo.register(p, { q: query.q, cancelled: query.cancelled, skip: (query.page - 1) * query.pageSize, take: query.pageSize });
    return toPage(await this.toRegisterRows(list, p.timezone), total, query);
  }

  private async toRegisterRows(list: Awaited<ReturnType<ReceptionStatsRepository['register']>>[0], timezone: string): Promise<ReceptionRegisterRowDto[]> {
    const names = await this.lab.userNames(list.map((o) => o.createdById));
    return list.map((o) => {
      const birth = dateToIso(o.patient.birthDate);
      return {
        createdAt: o.createdAt.toISOString(),
        orderNumber: o.number,
        // Tubes d'une même demande : même n°. Un tube refusé puis reprélevé laisse la place à son remplaçant.
        sampleNumbers: [...new Set(o.samples.filter((s) => !s.replacedBy).map((s) => s.number))],
        priority: o.priority,
        status: o.status,
        patientCode: o.patient.code,
        patientName: formatPatientName(o.patient),
        sex: o.patient.sex,
        age: birth ? computeAge(birth, labPeriods(o.createdAt, timezone).isoDate).label : null,
        category: o.patient.category,
        facilityName: o.facilityName,
        prescriber: o.prescriber ? [o.prescriber.title, o.prescriber.lastName, o.prescriber.firstName].filter(Boolean).join(' ') : null,
        examCodes: o.items.map((i) => i.examCode),
        examNames: o.items.map((i) => i.examName),
        samples: o.samples.filter((s) => !s.replacesId).length,
        samplesCollected: o.samples.filter((s) => s.status === 'COLLECTED' || s.status === 'RECEIVED').length,
        createdBy: o.createdById ? (names.get(o.createdById) ?? null) : null,
      };
    });
  }

  private async exportData(query: ReceptionStatsQuery, limit: number) {
    const stats = await this.stats(query);
    const p = await this.period(query);
    const [list, total] = await this.repo.register(p, { cancelled: 'EXCLUDE', take: limit });
    const register = await this.toRegisterRows(list, p.timezone);
    const settings = await this.lab.settings();
    const fmt = (d: Date) => new Intl.DateTimeFormat('fr-FR', { timeZone: settings.timezone, dateStyle: 'short', timeStyle: 'short' }).format(d);
    return { stats, register, registerTotal: total, settings, fmt };
  }

  async exportXlsx(query: ReceptionStatsQuery): Promise<{ filename: string; content: Buffer }> {
    const { stats, register, registerTotal, settings, fmt } = await this.exportData(query, RECEPTION_REGISTER_EXPORT_LIMIT);
    const content = await buildReceptionStatsWorkbook({ stats, register, registerTotal, labName: settings.name, formatDateTime: (iso) => fmt(new Date(iso)) });
    await this.traceExport(stats, 'Excel');
    return { filename: `statistiques-reception-${query.from}_${query.to}.xlsx`, content };
  }

  async exportPdf(query: ReceptionStatsQuery, actor: RequestUser): Promise<{ filename: string; content: Buffer }> {
    const { stats, register, registerTotal, settings, fmt } = await this.exportData(query, RECEPTION_REGISTER_PDF_LIMIT);
    const lab = await loadLabHeader(this.prisma, settings);
    const content = await buildReceptionStatsPdf({
      lab,
      footer: settings.reportFooter,
      stats,
      register,
      registerTotal,
      printedAt: fmt(new Date()),
      printedBy: actor.fullName,
      formatDateTime: (iso) => fmt(new Date(iso)),
    });
    await this.traceExport(stats, 'PDF');
    return { filename: `rapport-reception-${query.from}_${query.to}.pdf`, content };
  }

  private async traceExport(stats: ReceptionStatsDto, format: string): Promise<void> {
    await this.audit.record(this.prisma, {
      action: 'CREATE',
      entity: 'Report',
      entityId: 'reception',
      after: { report: 'reception', from: stats.period.from, to: stats.period.to, format },
      reason: `Export ${format} de l'activité de la réception (${stats.period.from} → ${stats.period.to})`,
    });
  }
}
