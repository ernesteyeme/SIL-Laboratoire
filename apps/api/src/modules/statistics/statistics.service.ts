import { Injectable } from '@nestjs/common';
import {
  computeAge,
  formatPatientName,
  type Paginated,
  type SectionRegisterQuery,
  type SectionRegisterRowDto,
  type SectionStatsDto,
  type SectionStatsQuery,
  type StatsSectionDto,
} from '@lims/shared';
import { AuditService } from '../../core/audit/audit.service';
import { LabContextService } from '../../core/common/lab-context.service';
import { toPage } from '../../core/common/pagination';
import { zonedPeriod } from '../../core/common/time';
import { dateToIso, decimalToNumber } from '../../core/common/values';
import type { RequestUser } from '../../core/context/request-context';
import { NotFoundError } from '../../core/errors/domain.exception';
import { loadLabHeader } from '../../core/pdf/lab-pdf';
import { labPeriods } from '../../core/numbering/numbering.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { SectionAccessService, SectionNotAuthorizedError } from '../../core/security/section-access.service';
import { IndicatorsRepository } from '../quality/indicators.repository';
import { referenceText } from '../results/report-pdf';
import { displayValueOf } from '../results/results.mapper';
import { buildSectionStatsPdf } from './statistics-pdf';
import { StatisticsRepository, type SectionPeriod } from './statistics.repository';
import { buildSectionStatsWorkbook } from './statistics-xlsx';

const round = (v: number | null, dp = 1): number | null => (v === null ? null : Math.round(v * 10 ** dp) / 10 ** dp);
/** Au-delà, l'activité est regroupée par mois. */
const DAILY_MAX_DAYS = 62;
/** Lignes du registre dans les exports (Excel, PDF). */
export const REGISTER_EXPORT_LIMIT = 20_000;
export const REGISTER_PDF_LIMIT = 1_500;

/**
 * Rapports et statistiques par service. Un technicien ou un biologiste n'accède qu'aux services où il est habilité ;
 * l'administration et la qualité accèdent à tous les services.
 */
@Injectable()
export class StatisticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: StatisticsRepository,
    private readonly indicators: IndicatorsRepository,
    private readonly lab: LabContextService,
    private readonly sections: SectionAccessService,
    private readonly audit: AuditService,
  ) {}

  /** Services consultables par l'utilisateur. */
  async availableSections(actor: RequestUser): Promise<StatsSectionDto[]> {
    const allowed = await this.sections.allowedSections(actor);
    return this.prisma.labSection.findMany({
      where: { isActive: true, ...(allowed ? { id: { in: [...allowed] } } : {}) },
      select: { id: true, name: true },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    });
  }

  private async resolve(sectionId: string, query: { from: string; to: string }, actor: RequestUser): Promise<{ section: StatsSectionDto; period: SectionPeriod }> {
    const section = await this.prisma.labSection.findUnique({ where: { id: sectionId }, select: { id: true, name: true } });
    if (!section) throw new NotFoundError('Service', sectionId);
    const allowed = await this.sections.allowedSections(actor);
    if (allowed && !allowed.has(section.id)) throw new SectionNotAuthorizedError(section.name, 'consultation des rapports et statistiques');
    const { timezone } = await this.lab.settings();
    const { start, end } = zonedPeriod(query.from, query.to, timezone);
    return { section, period: { sectionId: section.id, start, end, timezone } };
  }

  async stats(sectionId: string, query: SectionStatsQuery, actor: RequestUser): Promise<SectionStatsDto> {
    const { section, period } = await this.resolve(sectionId, query, actor);
    const days = Math.round((period.end.getTime() - period.start.getTime()) / 86_400_000);
    const granularity = days <= DAILY_MAX_DAYS ? 'day' : 'month';
    const ip = { start: period.start, end: period.end, sectionId: period.sectionId };

    const [totals, byExam, byPeriod, params, texts, critical, rejections, tatByExam, tatOverall, overdueNow] = await Promise.all([
      this.repo.activityTotals(period),
      this.repo.activityByExam(period),
      this.repo.activityByPeriod(period, granularity),
      this.repo.resultsByParameter(period),
      this.repo.topTextValues(period),
      this.repo.criticalAlerts(period),
      this.repo.rejectionsByType(period),
      this.indicators.tatByExam(ip),
      this.indicators.tatOverall(ip),
      this.indicators.overdueNow(period.sectionId),
    ]);

    const topOf = new Map<string, { value: string; count: number }[]>();
    for (const t of texts) {
      const key = `${t.exam_code}|${t.parameter_code}`;
      topOf.set(key, [...(topOf.get(key) ?? []), { value: t.value, count: t.count }]);
    }

    return {
      section,
      period: { from: query.from, to: query.to },
      generatedAt: new Date().toISOString(),
      activity: {
        orders: totals.orders,
        patients: totals.patients,
        examsRequested: totals.requested,
        examsValidated: totals.validated,
        examsPendingNow: totals.pending,
        samplesReceived: totals.received,
        samplesRejected: totals.rejected,
        byExam: byExam.map((r) => ({ examCode: r.exam_code, examName: r.exam_name, requested: r.requested, validated: r.validated, pendingNow: r.pending })),
        byPeriod: byPeriod.map((r) => ({ bucket: r.bucket, requested: r.requested, validated: r.validated })),
        granularity,
      },
      results: {
        byParameter: params.map((r) => ({
          examCode: r.exam_code,
          parameterCode: r.parameter_code,
          parameterName: r.parameter_name,
          unit: r.unit,
          resultType: r.result_type as SectionStatsDto['results']['byParameter'][number]['resultType'],
          total: r.total,
          normal: r.normal,
          low: r.low,
          high: r.high,
          criticalLow: r.critical_low,
          criticalHigh: r.critical_high,
          abnormal: r.abnormal,
          notInterpreted: r.not_interpreted,
          min: round(r.min, 3),
          max: round(r.max, 3),
          mean: round(r.mean, 3),
          median: round(r.median, 3),
          topValues: topOf.get(`${r.exam_code}|${r.parameter_code}`) ?? [],
        })),
        criticalAlerts: critical,
      },
      delays: {
        overall: { count: tatOverall.count, medianHours: round(tatOverall.median), p90Hours: round(tatOverall.p90), withinTargetPercent: round(tatOverall.within) },
        byExam: tatByExam.map((r) => ({
          examCode: r.exam_code,
          examName: r.exam_name,
          targetHours: r.target,
          count: r.count,
          medianHours: round(r.median),
          p90Hours: round(r.p90),
          withinTargetPercent: round(r.within),
        })),
        overdueNow,
        rejectionsByType: rejections,
      },
    };
  }

  async register(sectionId: string, query: SectionRegisterQuery, actor: RequestUser): Promise<Paginated<SectionRegisterRowDto>> {
    const { period } = await this.resolve(sectionId, query, actor);
    const [rows, total] = await this.repo.register(period, { q: query.q, flag: query.flag, skip: (query.page - 1) * query.pageSize, take: query.pageSize });
    return toPage(await this.toRegisterRows(rows, period.timezone), total, query);
  }

  private async toRegisterRows(rows: Awaited<ReturnType<StatisticsRepository['register']>>[0], timezone: string): Promise<SectionRegisterRowDto[]> {
    const names = await this.lab.userNames(rows.map((r) => r.orderItem.validatedById));
    return rows.map((r) => {
      const p = r.orderItem.order.patient;
      const birth = dateToIso(p.birthDate);
      return {
        validatedAt: r.orderItem.validatedAt!.toISOString(),
        orderNumber: r.orderItem.order.number,
        patientCode: p.code,
        patientName: formatPatientName(p),
        sex: p.sex,
        age: birth ? computeAge(birth, labPeriods(r.orderItem.order.createdAt, timezone).isoDate).label : null,
        examCode: r.orderItem.examCode,
        examName: r.orderItem.examName,
        parameterCode: r.parameterCode,
        parameterName: r.parameterName,
        value: displayValueOf(r),
        unit: r.unit,
        flag: r.flag,
        reference: r.hasReference
          ? referenceText({
              hasReference: r.hasReference,
              resultType: r.resultType,
              low: decimalToNumber(r.refLow),
              high: decimalToNumber(r.refHigh),
              normalText: r.refNormalText,
              label: r.refLabel,
            })
          : null,
        validatedBy: r.orderItem.validatedById ? (names.get(r.orderItem.validatedById) ?? null) : null,
      };
    });
  }

  /** Statistiques complètes + registre (limité) pour les exports. */
  private async exportData(sectionId: string, query: SectionStatsQuery, actor: RequestUser, limit: number) {
    const stats = await this.stats(sectionId, query, actor);
    const { period } = await this.resolve(sectionId, query, actor);
    const [rows, total] = await this.repo.register(period, { flag: 'ALL', take: limit });
    const register = await this.toRegisterRows(rows, period.timezone);
    const settings = await this.lab.settings();
    const fmt = (d: Date) => new Intl.DateTimeFormat('fr-FR', { timeZone: settings.timezone, dateStyle: 'short', timeStyle: 'short' }).format(d);
    return { stats, register, registerTotal: total, settings, fmt };
  }

  async exportXlsx(sectionId: string, query: SectionStatsQuery, actor: RequestUser): Promise<{ filename: string; content: Buffer }> {
    const { stats, register, registerTotal, settings, fmt } = await this.exportData(sectionId, query, actor, REGISTER_EXPORT_LIMIT);
    const content = await buildSectionStatsWorkbook({ stats, register, registerTotal, labName: settings.name, formatDateTime: (iso) => fmt(new Date(iso)) });
    await this.traceExport(stats, 'Excel');
    return { filename: `statistiques-${slug(stats.section.name)}-${query.from}_${query.to}.xlsx`, content };
  }

  async exportPdf(sectionId: string, query: SectionStatsQuery, actor: RequestUser): Promise<{ filename: string; content: Buffer }> {
    const { stats, register, registerTotal, settings, fmt } = await this.exportData(sectionId, query, actor, REGISTER_PDF_LIMIT);
    const lab = await loadLabHeader(this.prisma, settings);
    const content = await buildSectionStatsPdf({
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
    return { filename: `rapport-${slug(stats.section.name)}-${query.from}_${query.to}.pdf`, content };
  }

  private async traceExport(stats: SectionStatsDto, format: string): Promise<void> {
    await this.audit.record(this.prisma, {
      action: 'CREATE',
      entity: 'Report',
      entityId: stats.section.id,
      after: { section: stats.section.name, from: stats.period.from, to: stats.period.to, format },
      reason: `Export ${format} des statistiques du service ${stats.section.name} (${stats.period.from} → ${stats.period.to})`,
    });
  }
}

function slug(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}
