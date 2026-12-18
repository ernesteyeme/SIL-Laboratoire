import { Injectable } from '@nestjs/common';
import {
  DRC_PROVINCES,
  type HealthZoneOptions,
  DEFAULT_PATIENT_CATEGORY_OPTIONS,
  DEFAULT_PROFESSION_OPTIONS,
  DEFAULT_SAMPLING_PLACE_OPTIONS,
  LAB_LOGO_MAX_BYTES, secondaryCurrencyFor, type LabLogoInput, type LabSettingsDto, type LabSettingsInput, type PatientCodeReset } from '@lims/shared';
import type { LabSettings } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import { changedFields } from '../../core/audit/audit-serializer';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError, NotFoundError } from '../../core/errors/domain.exception';
import { NumberingService } from '../../core/numbering/numbering.service';
import { PrismaService } from '../../core/prisma/prisma.service';
import { LAB_SETTINGS_ID, SettingsRepository } from './settings.repository';

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: SettingsRepository,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
  ) {}

  async get(): Promise<LabSettingsDto> {
    const settings = await this.repository.find();
    if (!settings) throw new NotFoundError('Paramètres du laboratoire');
    return this.toDto(settings);
  }

  async update(input: LabSettingsInput, actor: RequestUser): Promise<LabSettingsDto> {
    if (!isValidTimezone(input.timezone)) {
      throw new BusinessRuleError('INVALID_TIMEZONE', `Fuseau horaire inconnu : « ${input.timezone} ».`);
    }

    const saved = await this.prisma.$transaction(async (tx) => {
      await this.repository.lockForUpdate(tx);
      const current = await this.repository.find(tx);
      const next = await this.repository.upsert(
        {
          name: input.name,
          shortName: input.shortName ?? null,
          address: input.address ?? null,
          city: input.city ?? null,
          country: input.country ?? null,
          phone: input.phone ?? null,
          email: input.email ?? null,
          accreditationNumber: input.accreditationNumber ?? null,
          accreditationBody: input.accreditationBody ?? null,
          directorName: input.directorName ?? null,
          reportFooter: input.reportFooter ?? null,
          currency: input.currency,
          timezone: input.timezone,
          requirePaymentBeforeCollection: input.requirePaymentBeforeCollection,
          secondaryCurrencyEnabled: input.secondaryCurrencyEnabled,
          // Format du code patient : modifié seulement s'il est transmis
          ...(input.professionOptions !== undefined ? { professionOptions: input.professionOptions } : {}),
          ...(input.samplingPlaceOptions !== undefined ? { samplingPlaceOptions: input.samplingPlaceOptions } : {}),
          ...(input.patientCategoryOptions !== undefined ? { patientCategoryOptions: input.patientCategoryOptions } : {}),
          ...(input.healthZoneOptions !== undefined ? { healthZoneOptions: cleanHealthZones(input.healthZoneOptions) } : {}),
          ...(input.patientCodePattern !== undefined && input.patientCodeReset !== undefined
            ? { patientCodePattern: input.patientCodePattern, patientCodeReset: input.patientCodeReset }
            : {}),
          updatedById: actor.id,
        },
        tx,
      );

      const before = current ? auditView(current) : null;
      const after = auditView(next);
      const fields = changedFields(before, after);
      if (fields.length > 0) {
        await this.audit.record(tx, {
          action: current ? 'UPDATE' : 'CREATE',
          entity: 'LabSettings',
          entityId: String(LAB_SETTINGS_ID),
          before: before ?? undefined,
          after,
          reason: `Champs modifiés : ${fields.join(', ')}`,
        });
      }
      return next;
    });

    return this.toDto(saved);
  }

  private async toDto(s: LabSettings): Promise<LabSettingsDto> {
    const [nextPatientCode, logo] = await Promise.all([
      this.numbering.peekPatientCode(this.prisma, s),
      this.prisma.labLogo.findUnique({ where: { id: LAB_LOGO_ID }, select: { id: true } }),
    ]);
    return { ...toDto(s), nextPatientCode, hasLogo: !!logo };
  }

  // ---------------------------------------------------------------------------
  // Logo du laboratoire (en-tête des résultats imprimés)
  // ---------------------------------------------------------------------------

  async getLogo(): Promise<{ data: Buffer; mimeType: string; updatedAt: Date }> {
    const logo = await this.prisma.labLogo.findUnique({ where: { id: LAB_LOGO_ID } });
    if (!logo) throw new NotFoundError('Logo du laboratoire');
    return { data: Buffer.from(logo.data), mimeType: logo.mimeType, updatedAt: logo.updatedAt };
  }

  async setLogo(input: LabLogoInput, actor: RequestUser): Promise<LabSettingsDto> {
    const data = Buffer.from(input.contentBase64, 'base64');
    if (data.length === 0) throw new BusinessRuleError('LOGO_EMPTY', 'Le fichier du logo est vide.');
    if (data.length > LAB_LOGO_MAX_BYTES) throw new BusinessRuleError('LOGO_TOO_LARGE', 'Le logo ne doit pas dépasser 1 Mo.');
    const detected = detectImageType(data);
    if (!detected) throw new BusinessRuleError('LOGO_FORMAT', 'Le fichier n’est pas une image PNG ou JPEG valide.');
    if (detected !== input.mimeType) throw new BusinessRuleError('LOGO_FORMAT', 'Le type du fichier ne correspond pas à son contenu.');

    await this.prisma.$transaction(async (tx) => {
      const previous = await tx.labLogo.findUnique({ where: { id: LAB_LOGO_ID }, select: { mimeType: true, data: true } });
      await tx.labLogo.upsert({
        where: { id: LAB_LOGO_ID },
        create: { id: LAB_LOGO_ID, data: new Uint8Array(data), mimeType: detected, updatedById: actor.id },
        update: { data: new Uint8Array(data), mimeType: detected, updatedById: actor.id },
      });
      await this.audit.record(tx, {
        action: previous ? 'UPDATE' : 'CREATE',
        entity: 'LabSettings',
        entityId: 'logo',
        before: previous ? { logo: `${previous.mimeType}, ${previous.data.length} octets` } : undefined,
        after: { logo: `${detected}, ${data.length} octets` },
        reason: previous ? 'Remplacement du logo du laboratoire' : 'Ajout du logo du laboratoire',
      });
    });
    return this.get();
  }

  async deleteLogo(actor: RequestUser): Promise<LabSettingsDto> {
    await this.prisma.$transaction(async (tx) => {
      const previous = await tx.labLogo.findUnique({ where: { id: LAB_LOGO_ID }, select: { mimeType: true, data: true } });
      if (!previous) return;
      await tx.labLogo.delete({ where: { id: LAB_LOGO_ID } });
      await this.audit.record(tx, {
        action: 'DELETE',
        entity: 'LabSettings',
        entityId: 'logo',
        before: { logo: `${previous.mimeType}, ${previous.data.length} octets` },
        reason: `Suppression du logo du laboratoire (par ${actor.fullName})`,
      });
    });
    return this.get();
  }
}

const LAB_LOGO_ID = 1;

/** Type réel de l'image d'après sa signature (PNG ou JPEG), null sinon. */
export function detectImageType(data: Buffer): 'image/png' | 'image/jpeg' | null {
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  return null;
}

function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('fr-FR', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function auditView(s: LabSettings) {
  const { updatedAt: _updatedAt, updatedById: _updatedById, ...rest } = s;
  return rest;
}

/** Listes effectives de la fiche patient : celles du laboratoire, ou les listes de départ si aucune n'est enregistrée. */
export function patientOptionLists(s: Pick<LabSettings, 'professionOptions' | 'samplingPlaceOptions' | 'patientCategoryOptions'> | null) {
  return {
    professionOptions: s?.professionOptions.length ? s.professionOptions : DEFAULT_PROFESSION_OPTIONS,
    samplingPlaceOptions: s?.samplingPlaceOptions.length ? s.samplingPlaceOptions : DEFAULT_SAMPLING_PLACE_OPTIONS,
    patientCategoryOptions: s?.patientCategoryOptions.length ? s.patientCategoryOptions : DEFAULT_PATIENT_CATEGORY_OPTIONS,
  };
}

/** Zones de santé par province, lues depuis le JSON des paramètres (valeurs inattendues ignorées). */
export function healthZonesOf(s: Pick<LabSettings, 'healthZoneOptions'> | null): HealthZoneOptions {
  const raw = s?.healthZoneOptions;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: HealthZoneOptions = {};
  for (const p of DRC_PROVINCES) {
    const list = (raw as Record<string, unknown>)[p];
    if (Array.isArray(list)) {
      const zones = list.filter((z): z is string => typeof z === 'string' && z.trim() !== '');
      if (zones.length) out[p] = zones;
    }
  }
  return out;
}

/** N'enregistre que les provinces qui ont au moins une zone. */
function cleanHealthZones(input: Record<string, string[]>): Record<string, string[]> {
  return Object.fromEntries(Object.entries(input).filter(([, zones]) => zones.length > 0));
}

function toDto(s: LabSettings): Omit<LabSettingsDto, 'nextPatientCode' | 'hasLogo'> {
  return {
    name: s.name,
    shortName: s.shortName,
    address: s.address,
    city: s.city,
    country: s.country,
    phone: s.phone,
    email: s.email,
    accreditationNumber: s.accreditationNumber,
    accreditationBody: s.accreditationBody,
    directorName: s.directorName,
    reportFooter: s.reportFooter,
    currency: s.currency,
    timezone: s.timezone,
    requirePaymentBeforeCollection: s.requirePaymentBeforeCollection,
    secondaryCurrencyEnabled: s.secondaryCurrencyEnabled,
    secondaryCurrency: secondaryCurrencyFor(s.currency, s.secondaryCurrencyEnabled),
    patientCodePattern: s.patientCodePattern,
    patientCodeReset: s.patientCodeReset as PatientCodeReset,
    ...patientOptionLists(s),
    healthZoneOptions: healthZonesOf(s),
    updatedAt: s.updatedAt.toISOString(),
  };
}
