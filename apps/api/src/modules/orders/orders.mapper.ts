import {
  formatPrescriberName,
  fromCents,
  toCents,
  type AnalysisStatus,
  type OrderDetailDto,
  type OrderListItemDto,
  type OrderStatus,
  type SampleContextDto,
  type SampleDto,
  type SampleStatus,
} from '@lims/shared';
import { computeOrderStatus } from './order-status';
import { toPatientSummary } from '../billing/billing.mapper';
import type { OrderDetailRow, OrderListRow, SampleContextRow, SampleRow } from './orders.repository';

const money = (d: { toFixed(dp: number): string }) => d.toFixed(2);

/**
 * Services visibles par l'utilisateur (null : tous). Un technicien ou un biologiste ne voit pas les examens
 * des services où il n'est pas habilité (ex. la biochimie pour la biologie moléculaire).
 */
export type VisibleSections = Set<string> | null;

const visible = (sections: VisibleSections) => (i: { exam: { sectionId: string } }) => !sections || sections.has(i.exam.sectionId);

export function toSampleDto(s: SampleRow, names: Map<string, string>, sections: VisibleSections = null): SampleDto {
  return {
    id: s.id,
    number: s.number,
    status: s.status,
    sampleType: s.sampleType,
    examCodes: s.items.filter(visible(sections)).map((i) => i.examCode),
    examNames: s.items.filter(visible(sections)).map((i) => i.examName),
    collectedAt: s.collectedAt?.toISOString() ?? null,
    collectedBy: s.collectedById ? (names.get(s.collectedById) ?? null) : null,
    receivedAt: s.receivedAt?.toISOString() ?? null,
    receivedBy: s.receivedById ? (names.get(s.receivedById) ?? null) : null,
    hasReservation: s.hasReservation,
    replacesNumber: s.replaces?.number ?? null,
    replacedByNumber: s.replacedBy?.number ?? null,
    nonConformities: s.nonConformities.map((n) => ({
      id: n.id,
      type: n.type,
      decision: n.decision,
      comment: n.comment,
      recordedAt: n.recordedAt.toISOString(),
      recordedBy: names.get(n.recordedById) ?? null,
    })),
  };
}

/** Identifiants d'utilisateurs à résoudre pour l'affichage d'échantillons. */
export function sampleUserIds(samples: SampleRow[]): (string | null)[] {
  return samples.flatMap((s) => [s.collectedById, s.receivedById, ...s.nonConformities.map((n) => n.recordedById)]);
}

/**
 * Statut vu par un service : calculé sur ses seuls examens et échantillons, pour qu'un examen d'un autre
 * service (non prélevé, non validé…) ne change pas ce que voit le technicien. Sans restriction : statut enregistré.
 */
function sectionStatus(
  o: {
    status: OrderStatus;
    items: { analysisStatus: AnalysisStatus; exam: { sectionId: string } }[];
    samples: { status: SampleStatus; items: { exam: { sectionId: string } }[] }[];
  },
  sections: VisibleSections,
): OrderStatus {
  if (!sections || o.status === 'CANCELLED') return o.status;
  return computeOrderStatus(
    o.samples.map((s) => ({ status: s.status, itemCount: s.items.filter(visible(sections)).length })),
    false,
    o.items.filter(visible(sections)).map((i) => i.analysisStatus),
  );
}

export function toOrderListItem(o: OrderListRow, sections: VisibleSections = null, prices = true): OrderListItemDto {
  return {
    id: o.id,
    number: o.number,
    priority: o.priority,
    patient: toPatientSummary(o.patient),
    prescriberName: o.prescriber ? formatPrescriberName(o.prescriber) : null,
    examCodes: o.items.filter(visible(sections)).map((i) => i.examCode),
    examNames: o.items.filter(visible(sections)).map((i) => i.examName),
    createdAt: o.createdAt.toISOString(),
    invoiceStatus: prices ? (o.invoice?.status ?? null) : null,
    status: sectionStatus(o, sections),
  };
}

export function toOrderDetail(
  o: OrderDetailRow,
  names: Map<string, string>,
  paymentRequiredBeforeCollection: boolean,
  sections: VisibleSections = null,
  prices = true,
): OrderDetailDto {
  const items = o.items.filter(visible(sections));
  return {
    id: o.id,
    number: o.number,
    priority: o.priority,
    patient: toPatientSummary(o.patient),
    prescriberName: o.prescriber ? formatPrescriberName(o.prescriber) : null,
    examCodes: items.map((i) => i.examCode),
    examNames: items.map((i) => i.examName),
    createdAt: o.createdAt.toISOString(),
    invoiceStatus: prices ? (o.invoice?.status ?? null) : null,
    clinicalInfo: o.clinicalInfo,
    facilityName: o.facilityName,
    createdBy: names.get(o.createdById) ?? null,
    cancelledAt: o.cancelledAt?.toISOString() ?? null,
    cancellationReason: o.cancellationReason,
    items: items.map((i) => ({
      id: i.id,
      examId: i.examId,
      examCode: i.examCode,
      examName: i.examName,
      unitPrice: prices ? money(i.unitPrice) : null,
      panelName: i.panelName,
      sampleNumber: i.sample.number,
      turnaroundHours: i.exam.turnaroundHours,
      patientInstructions: i.exam.patientInstructions,
      complementaryForm: i.exam.complementaryForm as OrderDetailDto['items'][number]['complementaryForm'],
    })),
    // Un technicien ne voit que les échantillons destinés à ses services.
    samples: o.samples.filter((s) => !sections || s.items.some(visible(sections))).map((s) => toSampleDto(s, names, sections)),
    // Les examens des autres services ne sont ni montrés ni comptés.
    hiddenItems: sections ? 0 : o.items.length - items.length,
    status: sectionStatus(o, sections),
    invoice: prices && o.invoice
      ? {
          id: o.invoice.id,
          number: o.invoice.number,
          status: o.invoice.status,
          patientAmount: money(o.invoice.patientAmount),
          paidAmount: money(o.invoice.paidAmount),
          balance: fromCents(
            o.invoice.status === 'CANCELLED' ? 0 : toCents(money(o.invoice.patientAmount)) - toCents(money(o.invoice.paidAmount)),
          ),
        }
      : null,
    paymentRequiredBeforeCollection,
  };
}

export function toSampleContext(s: SampleContextRow, names: Map<string, string>, sections: VisibleSections = null): SampleContextDto {
  return {
    ...toSampleDto(s, names, sections),
    order: {
      id: s.order.id,
      number: s.order.number,
      priority: s.order.priority,
      status: s.order.status,
      createdAt: s.order.createdAt.toISOString(),
      clinicalInfo: s.order.clinicalInfo,
    },
    patient: toPatientSummary(s.order.patient),
  };
}
