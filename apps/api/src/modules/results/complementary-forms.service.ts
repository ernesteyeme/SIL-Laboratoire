import { HttpStatus, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import {
  checkComplementaryForm,
  COMPLEMENTARY_FORM_KINDS,
  COMPLEMENTARY_FORM_LABELS,
  COMPLEMENTARY_FORM_STATUS_LABELS,
  complementaryFormFields,
  complementaryFormStatus,
  computeAge,
  ERROR_CODES,
  formatFormValue,
  formatPrescriberName,
  hasViralLoadLog,
  SEX_LABELS,
  viralLoadLog,
  type ComplementaryFormData,
  type ComplementaryFormDto,
  type ComplementaryFormKind,
  type ComplementaryFormStatus,
  type ExportComplementaryFormsQuery,
  type SaveComplementaryFormInput,
  type Sex,
} from '@lims/shared';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import { LabContextService } from '../../core/common/lab-context.service';
import { zonedPeriod } from '../../core/common/time';
import { dateToIso } from '../../core/common/values';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError, ConflictError, DomainException, NotFoundError } from '../../core/errors/domain.exception';
import { labPeriods } from '../../core/numbering/numbering.service';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';
import { SectionAccessService } from '../../core/security/section-access.service';
import { sheet } from '../statistics/statistics-xlsx';
import { lastAnalysisDate } from './report-pdf';
import { displayUnitOf, displayValueOf, isFilled } from './results.mapper';

const EXPORT_LIMIT = 20_000;

const formInclude = {
  exam: { select: { complementaryForm: true, section: { select: { id: true, name: true } } } },
  sample: { select: { number: true, collectedAt: true, receivedAt: true, sampleType: { select: { name: true } } } },
  results: { orderBy: [{ displayOrder: 'asc' }, { parameterCode: 'asc' }] },
  order: { include: { patient: true, prescriber: true } },
  complementaryForm: true,
} as const satisfies Prisma.OrderItemInclude;
type FormItemRow = Prisma.OrderItemGetPayload<{ include: typeof formInclude }>;

interface FormHolder {
  exam: { complementaryForm: string | null };
  complementaryForm: { kind: string; data: unknown } | null;
}

/** Une fiche déjà remplie garde son type, même si le catalogue change ensuite. */
const kindOf = (item: FormHolder) => (item.complementaryForm?.kind ?? item.exam.complementaryForm) as ComplementaryFormKind | null;
const dataOf = (item: FormHolder) => (item.complementaryForm?.data ?? {}) as ComplementaryFormData;

export function formStatusOf(item: FormHolder, sex: Sex): ComplementaryFormStatus | null {
  const kind = kindOf(item);
  return kind && complementaryFormStatus(kind, dataOf(item), sex);
}

/**
 * Fiches complémentaires (bons LNRS de charge virale et de PCR-DNA). Lecture et saisie réservées au personnel
 * habilité au service de l'examen : ni la réception, ni la caisse, ni l'administrateur. La piste d'audit, que
 * l'administrateur consulte, ne reçoit donc que le nom des champs modifiés.
 */
@Injectable()
export class ComplementaryFormsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sections: SectionAccessService,
    private readonly lab: LabContextService,
    private readonly audit: AuditService,
  ) {}

  /** Services où la personne est habilitée ; aucun si le rôle n'est pas rattaché à des services. */
  private async ownSections(actor: RequestUser): Promise<string[]> {
    return [...((await this.sections.allowedSections(actor)) ?? [])];
  }

  async kinds(actor: RequestUser): Promise<ComplementaryFormKind[]> {
    const rows = await this.prisma.exam.findMany({
      where: { sectionId: { in: await this.ownSections(actor) }, complementaryForm: { not: null } },
      select: { complementaryForm: true },
      distinct: ['complementaryForm'],
    });
    return COMPLEMENTARY_FORM_KINDS.filter((k) => rows.some((r) => r.complementaryForm === k));
  }

  async get(itemId: string, actor: RequestUser): Promise<ComplementaryFormDto> {
    const { item, kind } = await this.load(this.prisma, itemId, actor, 'consultation de la fiche complémentaire');
    return this.toDto(item, kind);
  }

  async save(itemId: string, input: SaveComplementaryFormInput, actor: RequestUser): Promise<ComplementaryFormDto> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "order_items" WHERE "id" = ${itemId}::uuid FOR UPDATE`;
      const { item, kind } = await this.load(tx, itemId, actor, 'saisie de la fiche complémentaire');
      if (item.order.status === 'CANCELLED') throw new BusinessRuleError('ORDER_CANCELLED', 'Cette demande est annulée : la fiche ne peut plus être modifiée.');
      const current = item.complementaryForm;
      if ((current?.revision ?? 0) !== input.revision) {
        throw new ConflictError('Cette fiche a été modifiée par une autre personne entre-temps. Rechargez-la avant de continuer.');
      }
      const now = new Date();
      const settings = await this.lab.settings(tx);
      const { data, errors } = checkComplementaryForm(kind, input.data, item.order.patient.sex, labPeriods(now, settings.timezone).isoDate);
      if (errors.length > 0) throw new DomainException(HttpStatus.BAD_REQUEST, ERROR_CODES.VALIDATION_ERROR, 'Certains champs de la fiche sont invalides.', errors);

      const before = dataOf(item);
      const changed = complementaryFormFields(kind).filter((f) => JSON.stringify(before[f.key]) !== JSON.stringify(data[f.key]));
      if (changed.length === 0) return;
      if (current) {
        const history = [...(current.history as Prisma.JsonArray), { revision: current.revision, at: current.updatedAt.toISOString(), by: current.updatedById, data: before }];
        await tx.complementaryForm.update({
          where: { orderItemId: itemId },
          data: { data, history, revision: { increment: 1 }, updatedById: actor.id, updatedAt: now },
        });
      } else {
        await tx.complementaryForm.create({ data: { orderItemId: itemId, kind, data, createdById: actor.id, updatedById: actor.id, updatedAt: now } });
      }
      await this.audit.record(tx, {
        action: current ? 'UPDATE' : 'CREATE',
        entity: 'ComplementaryForm',
        entityId: itemId,
        after: { form: COMPLEMENTARY_FORM_LABELS[kind], status: COMPLEMENTARY_FORM_STATUS_LABELS[complementaryFormStatus(kind, data, item.order.patient.sex)], fields: changed.map((f) => f.label) },
        reason: `Fiche complémentaire ${item.examName} (échantillon ${item.sample.number})`,
      });
    });
    return this.get(itemId, actor);
  }

  /**
   * Classeur des examens reçus au laboratoire sur la période, avec leur fiche (y compris les fiches non renseignées).
   * Le nom du patient n'y figure pas : le code suffit aux statistiques.
   */
  async exportXlsx(query: ExportComplementaryFormsQuery, actor: RequestUser): Promise<{ filename: string; content: Buffer }> {
    const settings = await this.lab.settings();
    const tz = settings.timezone;
    const { start, end } = zonedPeriod(query.from, query.to, tz);
    const items = await this.prisma.orderItem.findMany({
      where: {
        exam: { sectionId: { in: await this.ownSections(actor) } },
        OR: [{ complementaryForm: { kind: query.kind } }, { complementaryForm: null, exam: { complementaryForm: query.kind } }],
        order: { status: { not: 'CANCELLED' } },
        sample: { receivedAt: { gte: start, lt: end } },
      },
      include: formInclude,
      orderBy: [{ sample: { receivedAt: 'asc' } }, { sample: { number: 'asc' } }],
      take: EXPORT_LIMIT + 1,
    });
    if (items.length > EXPORT_LIMIT) throw new BusinessRuleError('EXPORT_TOO_LARGE', `Plus de ${EXPORT_LIMIT} examens sur la période : choisissez une période plus courte.`);

    const fields = complementaryFormFields(query.kind);
    const columns = (i: FormItemRow) => [...this.known(i, tz), ...this.outcome(i, tz)];
    const knownLabels = items[0] ? columns(items[0]).map((k) => k.label) : [];
    const wb = new ExcelJS.Workbook();
    wb.creator = settings.name;
    wb.created = new Date();
    sheet(
      wb,
      query.kind === 'VL' ? 'Charge virale' : 'PCR-DNA',
      `${COMPLEMENTARY_FORM_LABELS[query.kind]} — échantillons reçus du ${query.from} au ${query.to}`,
      [...knownLabels, 'Fiche', ...fields.map((f) => f.label)].map((label) => ({ label, width: Math.min(34, Math.max(14, label.length + 2)) })),
      items.map((i) => {
        const data = dataOf(i);
        return [...columns(i).map((k) => k.value), COMPLEMENTARY_FORM_STATUS_LABELS[formStatusOf(i, i.order.patient.sex)!], ...fields.map((f) => formatFormValue(f, data[f.key]))];
      }),
    );
    const content = Buffer.from(await wb.xlsx.writeBuffer());
    await this.audit.record(this.prisma, {
      action: 'CREATE',
      entity: 'Report',
      entityId: `fiches-${query.kind}`,
      after: { form: COMPLEMENTARY_FORM_LABELS[query.kind], from: query.from, to: query.to, rows: items.length, format: 'Excel' },
      reason: `Export Excel des fiches complémentaires ${COMPLEMENTARY_FORM_LABELS[query.kind]} (${query.from} → ${query.to})`,
    });
    return { filename: `fiches-${query.kind === 'VL' ? 'charge-virale' : 'pcr-dna'}-${query.from}_${query.to}.xlsx`, content };
  }

  private async load(db: Db, itemId: string, actor: RequestUser, action: string): Promise<{ item: FormItemRow; kind: ComplementaryFormKind }> {
    const item = await db.orderItem.findUnique({ where: { id: itemId }, include: formInclude });
    if (!item) throw new NotFoundError('Examen', itemId);
    await this.sections.assertCanAct(db, actor, item.exam.section, action);
    const kind = kindOf(item);
    if (!kind) throw new BusinessRuleError('NO_COMPLEMENTARY_FORM', 'Cet examen n’a pas de fiche complémentaire.');
    return { item, kind };
  }

  private async toDto(item: FormItemRow, kind: ComplementaryFormKind): Promise<ComplementaryFormDto> {
    const [settings, names] = await Promise.all([this.lab.settings(), this.lab.userNames([item.complementaryForm?.updatedById])]);
    return {
      kind,
      sex: item.order.patient.sex,
      data: dataOf(item),
      known: this.known(item, settings.timezone),
      revision: item.complementaryForm?.revision ?? 0,
      updatedBy: item.complementaryForm ? (names.get(item.complementaryForm.updatedById) ?? null) : null,
      updatedAt: item.complementaryForm?.updatedAt.toISOString() ?? null,
    };
  }

  /** Rubriques du bon que SmartLIS possède déjà : demande et échantillon. */
  private known(item: FormItemRow, tz: string): { label: string; value: string | null }[] {
    const { order, sample } = item;
    const { patient, prescriber } = order;
    const fmt = (d: Date | null) => (d ? new Intl.DateTimeFormat('fr-FR', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }).format(d) : null);
    const day = (d: Date | null, timeZone = tz) => (d ? new Intl.DateTimeFormat('fr-FR', { timeZone, dateStyle: 'short' }).format(d) : null);
    const birth = dateToIso(patient.birthDate);
    return [
      { label: 'N° d’échantillon (Lab ID)', value: sample.number },
      { label: 'N° de demande', value: order.number },
      { label: 'Code patient', value: patient.externalId || patient.code },
      { label: 'Sexe', value: SEX_LABELS[patient.sex] },
      { label: 'Date de naissance', value: day(patient.birthDate, 'UTC') },
      { label: 'Âge', value: birth ? computeAge(birth, labPeriods(sample.collectedAt ?? order.createdAt, tz).isoDate).label : null },
      { label: 'Téléphone du patient', value: patient.phone },
      { label: 'Province', value: patient.province },
      { label: 'Zone de santé', value: patient.healthZone },
      { label: 'Structure / ESS', value: order.facilityName },
      { label: 'Demandeur', value: prescriber ? formatPrescriberName(prescriber) : null },
      { label: 'Téléphone du demandeur', value: prescriber?.phone ?? null },
      { label: 'E-mail du demandeur', value: prescriber?.email ?? null },
      { label: 'Date de la demande', value: day(order.createdAt) },
      { label: 'Type d’échantillon', value: sample.sampleType.name },
      { label: 'Prélevé le', value: fmt(sample.collectedAt) },
      { label: 'Reçu au laboratoire le', value: fmt(sample.receivedAt) },
    ];
  }

  /** Réalisation et résultat (export seulement : l'écran les montre déjà au-dessus de la fiche). */
  private outcome(item: FormItemRow, tz: string): { label: string; value: string | null }[] {
    const filled = item.results.filter(isFilled);
    const main = filled[0];
    return [
      { label: 'Date d’analyse', value: lastAnalysisDate(item.results, tz) },
      { label: 'Appareil / technique', value: item.technique ? [item.equipmentName, item.technique].filter(Boolean).join(' — ') : null },
      { label: 'Résultat', value: filled.map((r) => `${displayValueOf(r)}${displayUnitOf(r) ? ` ${displayUnitOf(r)}` : ''}`).join(' ; ') || null },
      ...(kindOf(item) === 'VL' ? [{ label: 'Log', value: (main && hasViralLoadLog(main.unit, item.results) && viralLoadLog(displayValueOf(main))) || null }] : []),
      { label: 'Validé le', value: item.validatedAt ? new Intl.DateTimeFormat('fr-FR', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }).format(item.validatedAt) : null },
    ];
  }
}
