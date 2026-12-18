import { formatPatientName, formatPrescriberName, type MaritalStatus, type PatientDto } from '@lims/shared';
import type { Patient } from '../../generated/prisma/client';
import { dateToIso } from '../../core/common/values';

type PrescriberRef = { id: string; title: string | null; lastName: string; firstName: string | null; facility: string | null } | null;

/** `prescriber` est lu avec la fiche (PATIENT_INCLUDE) ; absent, seul l'identifiant est connu. */
export function toPatientDto(p: Patient & { prescriber?: PrescriberRef }): PatientDto {
  return {
    id: p.id,
    code: p.code,
    lastName: p.lastName,
    middleName: p.middleName,
    firstName: p.firstName,
    fullName: formatPatientName(p),
    sex: p.sex,
    birthDate: dateToIso(p.birthDate),
    birthDateEstimated: p.birthDateEstimated,
    phone: p.phone,
    email: p.email,
    address: p.address,
    city: p.city,
    externalId: p.externalId,
    maritalStatus: (p.maritalStatus as MaritalStatus | null) ?? null,
    profession: p.profession,
    samplingPlace: p.samplingPlace,
    category: p.category,
    province: p.province,
    healthZone: p.healthZone,
    facilityName: p.facilityName,
    prescriber: p.prescriber
      ? { id: p.prescriber.id, displayName: formatPrescriberName(p.prescriber), facility: p.prescriber.facility }
      : p.prescriberId
        ? { id: p.prescriberId, displayName: '—', facility: null }
        : null,
    notes: p.notes,
    isActive: p.isActive,
    deactivationReason: p.deactivationReason,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

/** Vue d'audit : données d'identification, sans champs techniques. */
export function toPatientAuditView(p: Patient) {
  const { searchName: _s, phoneKey: _p, createdAt: _c, updatedAt: _u, updatedById: _ub, ...rest } = p;
  return { ...rest, birthDate: dateToIso(p.birthDate) };
}
