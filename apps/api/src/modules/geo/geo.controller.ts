import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import {
  geoFacilitiesQuerySchema,
  geoImportSchema,
  geoZonesQuerySchema,
  type GeoImportInput,
  type GeoImportReportDto,
  type GeoSummaryDto,
} from '@lims/shared';
import { AnyRole, RequireModule, Roles } from '../../core/security/decorators';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { GeoService } from './geo.service';

/** Référentiel géographique : listes des zones de santé et ESS (tout utilisateur connecté), import (administrateur). */
@Controller('geo')
export class GeoController {
  constructor(private readonly geo: GeoService) {}

  @Get('zones')
  @AnyRole()
  zones(@Query(new ZodValidationPipe(geoZonesQuerySchema)) q: { province: string }): Promise<string[]> {
    return this.geo.zones(q.province);
  }

  @Get('facilities')
  @AnyRole()
  facilities(@Query(new ZodValidationPipe(geoFacilitiesQuerySchema)) q: { province: string; zone: string }): Promise<string[]> {
    return this.geo.facilities(q.province, q.zone);
  }

  @Get('summary')
  @RequireModule('parametres')
  @Roles('ADMIN')
  summary(): Promise<GeoSummaryDto> {
    return this.geo.summary();
  }

  @Post('import/preview')
  @HttpCode(HttpStatus.OK)
  @RequireModule('parametres')
  @Roles('ADMIN')
  preview(@Body(new ZodValidationPipe(geoImportSchema)) body: GeoImportInput): Promise<GeoImportReportDto> {
    return this.geo.preview(body);
  }

  @Post('import/apply')
  @HttpCode(HttpStatus.OK)
  @RequireModule('parametres')
  @Roles('ADMIN')
  apply(@Body(new ZodValidationPipe(geoImportSchema)) body: GeoImportInput): Promise<GeoImportReportDto> {
    return this.geo.apply(body);
  }
}
