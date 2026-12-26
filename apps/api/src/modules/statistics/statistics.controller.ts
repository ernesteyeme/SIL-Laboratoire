import { Controller, Get, Param, ParseUUIDPipe, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  receptionRegisterQuerySchema,
  receptionStatsQuerySchema,
  resistanceQuerySchema,
  sectionRegisterQuerySchema,
  sectionStatsQuerySchema,
  type Paginated,
  type ReceptionRegisterQuery,
  type ReceptionRegisterRowDto,
  type ReceptionStatsDto,
  type ReceptionStatsQuery,
  type ResistanceQuery,
  type ResistanceReportDto,
  type SectionRegisterQuery,
  type SectionRegisterRowDto,
  type SectionStatsDto,
  type SectionStatsQuery,
  type StatsSectionDto,
} from '@lims/shared';
import type { RequestUser } from '../../core/context/request-context';
import { CurrentUser, Roles, RequireModule } from '../../core/security/decorators';
import { ROLE_GROUPS, rolesOf } from '../../core/security/role-groups';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { ReceptionStatsService } from './reception-stats.service';
import { ResistanceService } from './resistance.service';
import { StatisticsService } from './statistics.service';

const uuidPipe = new ParseUUIDPipe({ version: '4' });
const READ = rolesOf(ROLE_GROUPS.STATISTICS);
const RECEPTION = rolesOf(ROLE_GROUPS.RECEPTION_STATISTICS);

/** Rapports et statistiques par service (techniciens et biologistes : leurs services seulement). */
@RequireModule('statistiques')
@Controller('statistics')
export class StatisticsController {
  constructor(
    private readonly statistics: StatisticsService,
    private readonly reception: ReceptionStatsService,
    private readonly resistance: ResistanceService,
  ) {}

  // ---------------------------------------------------------------- Activité de la réception (tous services)

  @Get('reception')
  @Roles(...RECEPTION)
  receptionStats(@Query(new ZodValidationPipe(receptionStatsQuerySchema)) q: ReceptionStatsQuery): Promise<ReceptionStatsDto> {
    return this.reception.stats(q);
  }

  @Get('reception/register')
  @Roles(...RECEPTION)
  receptionRegister(@Query(new ZodValidationPipe(receptionRegisterQuerySchema)) q: ReceptionRegisterQuery): Promise<Paginated<ReceptionRegisterRowDto>> {
    return this.reception.register(q);
  }

  @Get('reception/export.xlsx')
  @Roles(...RECEPTION)
  async receptionXlsx(@Query(new ZodValidationPipe(receptionStatsQuerySchema)) q: ReceptionStatsQuery, @Res() res: Response): Promise<void> {
    const file = await this.reception.exportXlsx(q);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Request-Id');
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(file.content);
  }

  @Get('reception/report.pdf')
  @Roles(...RECEPTION)
  async receptionPdf(
    @Query(new ZodValidationPipe(receptionStatsQuerySchema)) q: ReceptionStatsQuery,
    @CurrentUser() actor: RequestUser,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.reception.exportPdf(q, actor);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Request-Id');
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(file.content);
  }

  // ---------------------------------------------------------------- Résistances aux antibiotiques

  @Get('resistance')
  @Roles(...READ)
  resistances(@Query(new ZodValidationPipe(resistanceQuerySchema)) q: ResistanceQuery, @CurrentUser() actor: RequestUser): Promise<ResistanceReportDto> {
    return this.resistance.report(q, actor);
  }

  @Get('resistance/export.xlsx')
  @Roles(...READ)
  async resistanceXlsx(@Query(new ZodValidationPipe(resistanceQuerySchema)) q: ResistanceQuery, @CurrentUser() actor: RequestUser, @Res() res: Response): Promise<void> {
    const file = await this.resistance.xlsx(q, actor);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Request-Id');
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(file.content);
  }

  @Get('resistance/report.pdf')
  @Roles(...READ)
  async resistancePdf(@Query(new ZodValidationPipe(resistanceQuerySchema)) q: ResistanceQuery, @CurrentUser() actor: RequestUser, @Res() res: Response): Promise<void> {
    const file = await this.resistance.pdf(q, actor);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(file.content);
  }

  // ---------------------------------------------------------------- Par service

  @Get('sections')
  @Roles(...READ)
  sections(@CurrentUser() actor: RequestUser): Promise<StatsSectionDto[]> {
    return this.statistics.availableSections(actor);
  }

  @Get('sections/:id')
  @Roles(...READ)
  stats(
    @Param('id', uuidPipe) id: string,
    @Query(new ZodValidationPipe(sectionStatsQuerySchema)) q: SectionStatsQuery,
    @CurrentUser() actor: RequestUser,
  ): Promise<SectionStatsDto> {
    return this.statistics.stats(id, q, actor);
  }

  @Get('sections/:id/register')
  @Roles(...READ)
  register(
    @Param('id', uuidPipe) id: string,
    @Query(new ZodValidationPipe(sectionRegisterQuerySchema)) q: SectionRegisterQuery,
    @CurrentUser() actor: RequestUser,
  ): Promise<Paginated<SectionRegisterRowDto>> {
    return this.statistics.register(id, q, actor);
  }

  @Get('sections/:id/export.xlsx')
  @Roles(...READ)
  async xlsx(
    @Param('id', uuidPipe) id: string,
    @Query(new ZodValidationPipe(sectionStatsQuerySchema)) q: SectionStatsQuery,
    @CurrentUser() actor: RequestUser,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.statistics.exportXlsx(id, q, actor);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Request-Id');
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(file.content);
  }

  @Get('sections/:id/report.pdf')
  @Roles(...READ)
  async pdf(
    @Param('id', uuidPipe) id: string,
    @Query(new ZodValidationPipe(sectionStatsQuerySchema)) q: SectionStatsQuery,
    @CurrentUser() actor: RequestUser,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.statistics.exportPdf(id, q, actor);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(file.content);
  }
}
