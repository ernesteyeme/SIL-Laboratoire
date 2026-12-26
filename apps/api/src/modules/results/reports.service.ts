import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  COMPLEMENTARY_FORM_KINDS,
  computeAge,
  formatPatientName,
  formatPrescriberName,
  NON_CONFORMITY_TYPE_LABELS,
  type AntibiogramInterpretation,
  type AntibiogramStandard,
  type ReportDto,
  type ReportKind,
  hasViralLoadLog,
  viralLoadLog,
  VIRAL_LOAD_LOG_UNIT,
} from '@lims/shared';
import { AuditService } from '../../core/audit/audit.service';
import { LabContextService } from '../../core/common/lab-context.service';
import { dateToIso, decimalToNumber } from '../../core/common/values';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError, NotFoundError } from '../../core/errors/domain.exception';
import { labPeriods, NumberingService } from '../../core/numbering/numbering.service';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';
import { SectionAccessService, SectionNotAuthorizedError } from '../../core/security/section-access.service';
import { buildReportPdf, lastAnalysisDate, referenceText, type ReportContent } from './report-pdf';
import { displayUnitOf, displayValueOf, toReportDto, type PreviousMap } from './results.mapper';
import { isolatesInclude, ResultsRepository } from './results.repository';

/** Bon de charge virale ou de PCR-DNA : provenance du patient et partenaire d'appui ; null pour les autres examens. */
export function molecularInfo(
  items: { exam: { complementaryForm: string | null }; complementaryForm: { data: unknown } | null }[],
  patient: { province: string | null; healthZone: string | null },
): ReportContent['molecular'] {
  const forms = items.filter((i) => (COMPLEMENTARY_FORM_KINDS as readonly string[]).includes(i.exam.complementaryForm ?? ''));
  if (forms.length === 0) return null;
  const partners = forms
    .map((i) => (i.complementaryForm?.data as { partenaire?: unknown } | null | undefined)?.partenaire)
    .filter((p): p is string => typeof p === 'string' && p.trim() !== '')
    .map((p) => p.trim());
  return { partner: [...new Set(partners)].join(', ') || null, province: patient.province, healthZone: patient.healthZone };
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: ResultsRepository,
    private readonly numbering: NumberingService,
    private readonly lab: LabContextService,
    private readonly audit: AuditService,
    private readonly sections: SectionAccessService,
  ) {}

  async list(orderId: string, actor: RequestUser): Promise<ReportDto[]> {
    const allowed = await this.sections.allowedSections(actor);
    if (allowed) {
      const items = await this.prisma.orderItem.findMany({ where: { orderId }, select: { exam: { select: { sectionId: true } } } });
      if (items.some((i) => !allowed.has(i.exam.sectionId))) return [];
    }
    const rows = await this.repo.listReports(orderId);
    const names = await this.lab.userNames(rows.map((r) => r.issuedById));
    return rows.map((r) => toReportDto(r, names));
  }

  async pdf(reportId: string, actor: RequestUser): Promise<{ number: string; pdf: Buffer; sha256: string }> {
    const report = await this.repo.findReportPdf(reportId);
    if (!report) throw new NotFoundError('Compte rendu', reportId);
    await this.assertCanSeeWholeOrder(report.orderId, actor);
    return { number: report.number, pdf: Buffer.from(report.pdf), sha256: report.sha256 };
  }

  /**
   * « Imprimer les résultats » : PDF des examens validés de la demande, limité aux services que l'utilisateur
   * est habilité à voir (techniciens, biologistes). Document non archivé ; l'impression est tracée.
   */
  async printResults(orderId: string, actor: RequestUser): Promise<{ filename: string; pdf: Buffer }> {
    const visibleSections = await this.sections.allowedSections(actor);
    const { order, validated, content } = await this.compose(this.prisma, orderId, {
      kind: 'FINAL',
      printout: true,
      visibleSections,
      number: async () => '',
    });
    content.number = content.order.sampleNumber;
    const pdf = await buildReportPdf(content);
    await this.audit.record(this.prisma, {
      action: 'CREATE',
      entity: 'Report',
      entityId: orderId,
      after: { order: order.number, exams: validated.map((i) => i.examCode) },
      reason: `Impression des résultats de la demande ${order.number}`,
    });
    return { filename: `resultats-${content.order.sampleNumber.replace(/[^0-9A-Za-z-]+/g, '_')}.pdf`, pdf };
  }

  /** Un compte rendu archivé couvre toute la demande : réservé à qui est habilité à tous les services concernés. */
  async assertCanSeeWholeOrder(orderId: string, actor: RequestUser): Promise<void> {
    const allowed = await this.sections.allowedSections(actor);
    if (!allowed) return;
    const items = await this.prisma.orderItem.findMany({ where: { orderId }, select: { exam: { select: { section: { select: { id: true, name: true } } } } } });
    const hidden = items.find((i) => !allowed.has(i.exam.section.id));
    if (hidden) throw new SectionNotAuthorizedError(hidden.exam.section.name, 'consultation du compte rendu complet (utilisez « Imprimer les résultats »)');
  }

  /** Compte rendu partiel archivé (une partie seulement des examens est validée). */
  async issuePartial(orderId: string, actor: RequestUser): Promise<ReportDto> {
    await this.assertCanSeeWholeOrder(orderId, actor);
    const id = await this.prisma.$transaction(
      async (tx) => {
        const items = await tx.orderItem.findMany({ where: { orderId }, select: { analysisStatus: true } });
        if (items.length === 0) throw new NotFoundError('Demande', orderId);
        const validated = items.filter((i) => i.analysisStatus === 'VALIDATED').length;
        if (validated === 0) throw new BusinessRuleError('NOTHING_VALIDATED', 'Aucun examen validé : rien à éditer.');
        if (validated === items.length) {
          throw new BusinessRuleError('ALL_VALIDATED', 'Tous les examens sont validés : le compte rendu définitif a été émis automatiquement.');
        }
        return this.issue(tx, orderId, 'PARTIAL', actor);
      },
      { timeout: 30_000 },
    );
    return (await this.list(orderId, actor)).find((r) => r.id === id)!;
  }

  /**
   * Émission d'un compte rendu : contenu figé à partir des examens validés, PDF généré, empreinte SHA-256,
   * archivage immuable (trigger en base). Le précédent compte rendu est référencé (« remplace … »).
   */
  /**
   * Contenu figé d'un document de résultats.
   * @param visibleSections services visibles (null : tous) — les examens des autres services sont exclus du document
   */
  private async compose(
    tx: Db,
    orderId: string,
    opts: { kind: ReportKind; printout: boolean; visibleSections: Set<string> | null; number: (tz: string, now: Date) => Promise<string> },
  ) {
    const { kind } = opts;
    const order = await tx.labOrder.findUnique({
      where: { id: orderId },
      include: {
        patient: true,
        prescriber: true,
        items: {
          include: {
            exam: { select: { complementaryForm: true, section: { select: { id: true, name: true, displayOrder: true } } } },
            complementaryForm: { select: { data: true } },
            sample: {
              select: {
                number: true,
                collectedAt: true,
                receivedAt: true,
                hasReservation: true,
                sampleType: { select: { name: true } },
                nonConformities: { where: { decision: 'ACCEPTED_WITH_RESERVATION' } },
              },
            },
            results: { orderBy: [{ displayOrder: 'asc' }, { parameterCode: 'asc' }] },
            isolates: isolatesInclude,
            amendments: { orderBy: { amendedAt: 'desc' }, take: 1 },
          },
          orderBy: { examCode: 'asc' },
        },
      },
    });
    if (!order) throw new NotFoundError('Demande', orderId);
    const visibleItems = order.items.filter((i) => !opts.visibleSections || opts.visibleSections.has(i.exam.section.id));
    const validated = visibleItems.filter((i) => i.analysisStatus === 'VALIDATED');
    if (validated.length === 0) throw new BusinessRuleError('NOTHING_VALIDATED', 'Aucun examen validé : rien à éditer.');

    const [settings, logo] = await Promise.all([this.lab.settings(tx), tx.labLogo.findUnique({ where: { id: 1 }, select: { data: true } })]);
    const tz = settings.timezone;
    const fmt = (d: Date | null | undefined) =>
      d ? new Intl.DateTimeFormat('fr-FR', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }).format(d) : null;
    const previous = opts.printout ? null : await this.repo.latestReport(orderId, tx);
    const prevResults = (await this.repo.previousResults(
      order.patientId,
      validated.flatMap((i) => i.results.map((r) => r.parameterId)),
      order.items.map((i) => i.id),
      tx,
    )) as PreviousMap;
    const names = await this.lab.userNames(validated.map((i) => i.validatedById));

    const firstCollected = validated.map((i) => i.sample.collectedAt).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0];
    const firstReceived = validated.map((i) => i.sample.receivedAt).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0];
    const birth = dateToIso(order.patient.birthDate);
    const now = new Date();

    const bySection = new Map<string, { name: string; order: number; exams: ReportContent['sections'][number]['exams'] }>();
    for (const item of validated) {
      const key = item.exam.section.name;
      if (!bySection.has(key)) bySection.set(key, { name: key, order: item.exam.section.displayOrder, exams: [] });
      bySection.get(key)!.exams.push({
        name: item.examName,
        code: item.examCode,
        panel: item.panelName,
        sampleType: item.sample.sampleType.name,
        results: item.results.flatMap((r) => {
          const prev = prevResults.get(r.parameterId);
          const day = (d: Date) => new Intl.DateTimeFormat('fr-FR', { timeZone: tz, dateStyle: 'short' }).format(d);
          const row = {
            name: r.parameterName,
            value: displayValueOf(r),
            unit: displayUnitOf(r),
            flag: r.flag,
            reference: referenceText({
              hasReference: r.hasReference,
              resultType: r.resultType,
              low: decimalToNumber(r.refLow),
              high: decimalToNumber(r.refHigh),
              normalText: r.refNormalText,
              label: r.refLabel,
            }),
            previous: prev ? `${displayValueOf(prev)} (${day(prev.validatedAt)})` : null,
            comment: [r.comment, r.refComment].filter(Boolean).join(' — ') || null,
          };
          // Charge virale en copies/mL : une ligne de plus avec le log, calculé depuis la valeur.
          const log = hasViralLoadLog(r.unit, item.results) ? viralLoadLog(row.value) : '';
          if (!log) return [row];
          const previousLog = prev ? viralLoadLog(displayValueOf(prev)) : '';
          return [
            row,
            {
              name: `${r.parameterName} (log)`,
              value: log,
              unit: VIRAL_LOAD_LOG_UNIT,
              flag: null,
              reference: '—',
              previous: prev && previousLog ? `${previousLog} (${day(prev.validatedAt)})` : null,
              comment: null,
            },
          ];
        }),
        antibiogram: item.isolates.map((i) => ({
          germ: i.germ,
          count: i.count,
          standard: i.standard as AntibiogramStandard,
          comment: i.comment,
          lines: i.lines.map((l) => ({ name: l.antibioticName, interpretation: l.interpretation as AntibiogramInterpretation, diameter: l.diameter, mic: l.mic })),
        })),
        reservation: item.sample.hasReservation
          ? item.sample.nonConformities.map((n) => `${NON_CONFORMITY_TYPE_LABELS[n.type]}${n.comment ? ` — ${n.comment}` : ''}`).join(' ; ') ||
            'Échantillon accepté sous réserve'
          : null,
        biologistComment: item.biologistComment,
        technique: item.technique ? [item.equipmentName, item.technique].filter(Boolean).join(' — ') : null,
      });
    }

    // Examens d'un même bilan regroupés (à la place du premier d'entre eux), sous le nom du bilan.
    for (const section of bySection.values()) {
      const grouped: typeof section.exams = [];
      for (const exam of section.exams) {
        if (grouped.includes(exam)) continue;
        grouped.push(exam, ...(exam.panel ? section.exams.filter((e) => e !== exam && e.panel === exam.panel) : []));
      }
      section.exams = grouped;
    }

    const molecular = molecularInfo(validated, order.patient);
    const content: ReportContent = {
      lab: {
        name: settings.name,
        shortName: settings.shortName,
        parentOrganization: settings.parentOrganization,
        logo: logo ? Buffer.from(logo.data) : null,
        address: settings.address,
        city: settings.city,
        country: settings.country,
        phone: settings.phone,
        email: settings.email,
        accreditation: settings.accreditationNumber
          ? `Accréditation ${settings.accreditationNumber}${settings.accreditationBody ? ` (${settings.accreditationBody})` : ''}`
          : null,
        directorName: settings.directorName,
        footer: settings.reportFooter,
      },
      number: await opts.number(tz, now),
      printout: opts.printout,
      version: (previous?.version ?? 0) + 1,
      kind,
      supersedes: previous ? { number: previous.number, issuedAt: fmt(previous.issuedAt) ?? '' } : null,
      amendmentReasons: kind === 'AMENDED' ? validated.flatMap((i) => (i.version > 1 && i.amendments[0] ? [`${i.examName} : ${i.amendments[0].reason}`] : [])) : [],
      pendingExams: visibleItems.filter((i) => i.analysisStatus !== 'VALIDATED').map((i) => i.examName),
      patient: {
        // Confidentialité : le nom n'est jamais transmis au document d'une charge virale ou d'une PCR-DNA.
        fullName: molecular ? null : formatPatientName(order.patient),
        code: order.patient.code,
        sex: order.patient.sex,
        age: birth ? computeAge(birth, labPeriods(firstCollected ?? now, tz).isoDate).label + (order.patient.birthDateEstimated ? ' (estimé)' : '') : null,
        birthDate: birth ? new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', dateStyle: 'short' }).format(order.patient.birthDate!) : null,
        externalId: order.patient.externalId,
      },
      order: {
        number: order.number,
        // Code-barres des tubes imprimés (commun à la demande ; plusieurs si un tube a été prélevé à nouveau).
        sampleNumber: [...new Set(validated.map((i) => i.sample.number))].join(', ') || order.number,
        requestedAt: fmt(order.createdAt),
        facility: order.facilityName,
        prescriber: order.prescriber ? formatPrescriberName(order.prescriber) : null,
        collectedAt: fmt(firstCollected),
        receivedAt: fmt(firstReceived),
        analyzedAt: lastAnalysisDate(validated.flatMap((i) => i.results), tz),
        clinicalInfo: order.clinicalInfo,
      },
      // Charge virale et PCR-DNA (EID) : informations du bon LNRS, dont une seule vient de la fiche complémentaire.
      molecular,
      issuedAt: fmt(now) ?? '',
      sections: [...bySection.values()].sort((a, b) => a.order - b.order).map(({ name, exams }) => ({ name, exams })),
      validators: [...new Set(validated.map((i) => names.get(i.validatedById ?? '') ?? '—'))],
    };
    return { order, validated, previous, content };
  }

  async issue(tx: Db, orderId: string, kind: ReportKind, actor: RequestUser): Promise<string> {
    const { order, validated, previous, content } = await this.compose(tx, orderId, {
      kind,
      printout: false,
      visibleSections: null,
      number: (tz, now) => this.numbering.reportNumber(tx, tz, now),
    });
    const pdf = await buildReportPdf(content);
    const sha256 = createHash('sha256').update(pdf).digest('hex');
    const report = await tx.report.create({
      data: {
        number: content.number,
        orderId,
        version: content.version,
        kind,
        sha256,
        pdf: new Uint8Array(pdf),
        orderItemIds: validated.map((i) => i.id),
        examCodes: validated.map((i) => i.examCode),
        issuedById: actor.id,
        supersedesId: previous?.id ?? null,
      },
      select: { id: true },
    });
    await this.audit.record(tx, {
      action: 'CREATE',
      entity: 'Report',
      entityId: report.id,
      after: { number: content.number, order: order.number, version: content.version, kind, sha256, exams: validated.map((i) => i.examCode), supersedes: previous?.number ?? null },
      reason: `Émission du ${kind === 'PARTIAL' ? 'compte rendu partiel' : kind === 'AMENDED' ? 'compte rendu rectificatif' : 'compte rendu définitif'} ${content.number}`,
    });
    return report.id;
  }
}
