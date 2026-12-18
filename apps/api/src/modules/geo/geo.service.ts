import { Injectable } from '@nestjs/common';
import { DRC_PROVINCES, type GeoImportInput, type GeoImportReportDto, type GeoSummaryDto } from '@lims/shared';
import { AuditService } from '../../core/audit/audit.service';
import { BusinessRuleError } from '../../core/errors/domain.exception';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';
import { cleanGeoRows, readGeoFile, type CleanGeoRow } from './geo-file';

const REJECTED_SHOWN = 50;
const CHUNK = 5_000;

/** Référentiel géographique : zones de santé et ESS par province ; import depuis un export DHIS2. */
@Injectable()
export class GeoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async zones(province: string): Promise<string[]> {
    const rows = await this.prisma.healthZone.findMany({ where: { province }, select: { name: true }, orderBy: { name: 'asc' } });
    return rows.map((r) => r.name);
  }

  async facilities(province: string, zone: string): Promise<string[]> {
    const rows = await this.prisma.healthFacility.findMany({
      where: { healthZone: { province, name: zone } },
      select: { name: true },
      orderBy: { name: 'asc' },
    });
    return rows.map((r) => r.name);
  }

  /** La zone existe-t-elle dans la province ? */
  async zoneExists(province: string, zone: string, db: Db = this.prisma): Promise<boolean> {
    return (await db.healthZone.count({ where: { province, name: zone } })) > 0;
  }

  async summary(): Promise<GeoSummaryDto> {
    const rows = await this.prisma.$queryRaw<{ province: string; zones: number; facilities: number }[]>`
      SELECT z."province", count(DISTINCT z."id")::int AS zones, count(f."id")::int AS facilities
      FROM "health_zones" z LEFT JOIN "health_facilities" f ON f."health_zone_id" = z."id"
      GROUP BY z."province"`;
    const by = new Map(rows.map((r) => [r.province, r]));
    const provinces = DRC_PROVINCES.map((p) => ({ province: p, zones: by.get(p)?.zones ?? 0, facilities: by.get(p)?.facilities ?? 0 }));
    return { provinces, zones: provinces.reduce((a, p) => a + p.zones, 0), facilities: provinces.reduce((a, p) => a + p.facilities, 0) };
  }

  private async read(input: GeoImportInput) {
    const buffer = Buffer.from(input.contentBase64, 'base64');
    let raw;
    try {
      raw = await readGeoFile(input.filename, buffer);
    } catch {
      throw new BusinessRuleError('INVALID_FILE', 'Fichier illisible : enregistrez-le au format « Classeur Excel (.xlsx) » ou CSV et réessayez.');
    }
    if (raw.length === 0) throw new BusinessRuleError('INVALID_FILE', 'Le fichier ne contient aucune ligne (colonnes attendues : Province, Zone de santé, ESS).');
    return { raw, ...cleanGeoRows(raw) };
  }

  /** Ce que l'import ajouterait (ou supprimerait en mode « remplacer »). */
  private async plan(valid: CleanGeoRow[], mode: GeoImportInput['mode'], db: Db) {
    const existingZones = await db.healthZone.findMany({ select: { id: true, province: true, name: true } });
    const zoneKey = (p: string, z: string) => `${p}|${z.toLowerCase()}`;
    const zoneByKey = new Map(existingZones.map((z) => [zoneKey(z.province, z.name), z]));
    const existingFacilities = await db.healthFacility.findMany({ select: { healthZoneId: true, name: true } });
    const facilityKeys = new Set(existingFacilities.map((f) => `${f.healthZoneId}|${f.name.toLowerCase()}`));

    const fileZones = new Map<string, { province: string; name: string }>();
    for (const r of valid) if (!fileZones.has(zoneKey(r.province, r.zone))) fileZones.set(zoneKey(r.province, r.zone), { province: r.province, name: r.zone });

    if (mode === 'replace') {
      return {
        zonesAdded: fileZones.size,
        facilitiesAdded: valid.length,
        zonesRemoved: existingZones.length,
        facilitiesRemoved: existingFacilities.length,
        newZones: [...fileZones.values()],
        newFacilities: valid,
      };
    }
    const newZones = [...fileZones.entries()].filter(([k]) => !zoneByKey.has(k)).map(([, z]) => z);
    const newFacilities = valid.filter((r) => {
      const z = zoneByKey.get(zoneKey(r.province, r.zone));
      return !z || !facilityKeys.has(`${z.id}|${r.facility.toLowerCase()}`);
    });
    return { zonesAdded: newZones.length, facilitiesAdded: newFacilities.length, zonesRemoved: 0, facilitiesRemoved: 0, newZones, newFacilities };
  }

  private report(parsed: Awaited<ReturnType<GeoService['read']>>, plan: Awaited<ReturnType<GeoService['plan']>>, applied: boolean): GeoImportReportDto {
    const per = new Map<string, { zones: Set<string>; facilities: number }>();
    for (const r of parsed.valid) {
      const p = per.get(r.province) ?? { zones: new Set<string>(), facilities: 0 };
      p.zones.add(r.zone.toLowerCase());
      p.facilities++;
      per.set(r.province, p);
    }
    return {
      rows: parsed.raw.length,
      valid: parsed.valid.length,
      duplicates: parsed.duplicates,
      rejected: parsed.rejected.slice(0, REJECTED_SHOWN),
      rejectedCount: parsed.rejected.length,
      provinces: DRC_PROVINCES.filter((p) => per.has(p)).map((p) => ({ province: p, zones: per.get(p)!.zones.size, facilities: per.get(p)!.facilities })),
      zonesAdded: plan.zonesAdded,
      facilitiesAdded: plan.facilitiesAdded,
      zonesRemoved: plan.zonesRemoved,
      facilitiesRemoved: plan.facilitiesRemoved,
      applied,
    };
  }

  async preview(input: GeoImportInput): Promise<GeoImportReportDto> {
    const parsed = await this.read(input);
    return this.report(parsed, await this.plan(parsed.valid, input.mode, this.prisma), false);
  }

  async apply(input: GeoImportInput): Promise<GeoImportReportDto> {
    if (!input.reason) throw new BusinessRuleError('REASON_REQUIRED', 'Indiquez le motif de l’import (consigné dans la piste d’audit).');
    const parsed = await this.read(input);
    if (parsed.valid.length === 0) throw new BusinessRuleError('INVALID_FILE', 'Aucune ligne valide à importer.');
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('lims_geo_import'))`;
        const plan = await this.plan(parsed.valid, input.mode, tx);
        if (input.mode === 'replace') await tx.healthZone.deleteMany({});
        for (let i = 0; i < plan.newZones.length; i += CHUNK) {
          await tx.healthZone.createMany({ data: plan.newZones.slice(i, i + CHUNK), skipDuplicates: true });
        }
        const zones = await tx.healthZone.findMany({ select: { id: true, province: true, name: true } });
        const zoneId = new Map(zones.map((z) => [`${z.province}|${z.name.toLowerCase()}`, z.id]));
        const data = plan.newFacilities
          .map((r) => ({ healthZoneId: zoneId.get(`${r.province}|${r.zone.toLowerCase()}`)!, name: r.facility }))
          .filter((f) => !!f.healthZoneId);
        for (let i = 0; i < data.length; i += CHUNK) {
          await tx.healthFacility.createMany({ data: data.slice(i, i + CHUNK), skipDuplicates: true });
        }
        const report = this.report(parsed, plan, true);
        await this.audit.record(tx, {
          action: 'UPDATE',
          entity: 'LabSettings',
          entityId: 'referentiel-geo',
          after: { file: input.filename, mode: input.mode, rows: report.rows, valid: report.valid, zonesAdded: report.zonesAdded, facilitiesAdded: report.facilitiesAdded, zonesRemoved: report.zonesRemoved, facilitiesRemoved: report.facilitiesRemoved },
          reason: `Import du référentiel zones de santé / ESS « ${input.filename} » : ${input.reason}`,
        });
        return report;
      },
      { timeout: 300_000, maxWait: 20_000 },
    );
  }
}
