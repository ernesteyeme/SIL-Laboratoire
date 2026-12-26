import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  acknowledgeAlertSchema,
  saveAntibiogramSchema,
  resultReasonSchema,
  saveResultsSchema,
  transmissionListQuerySchema,
  worklistQuerySchema,
  type AcknowledgeAlertInput,
  type AnalysisItemDto,
  type OrderResultsDto,
  type Paginated,
  type ReportDto,
  type ResultReasonInput,
  type SaveAntibiogramInput,
  type SaveResultsInput,
  type TransmissionListQuery,
  type WorklistItemDto,
  type ValidationInput,
  type WorklistQuery,
  validationSchema,
} from '@lims/shared';
import type { RequestUser } from '../../core/context/request-context';
import { CurrentUser, Roles, RequireModule } from '../../core/security/decorators';
import { ROLE_GROUPS, rolesOf } from '../../core/security/role-groups';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { ReportsService } from './reports.service';
import { ResultsService } from './results.service';
import { TransmissionListService } from './transmission-list.service';

const uuidPipe = new ParseUUIDPipe({ version: '4' });
const ANALYSTS = rolesOf(ROLE_GROUPS.ANALYSIS);
const READ = rolesOf(ROLE_GROUPS.PATIENT_READ);
/** Impression : personnel du service qui a réalisé l'examen et réception. */
const PRINT = rolesOf(ROLE_GROUPS.RESULTS_PRINT);

@Controller('results')
export class ResultsController {
  constructor(
    private readonly results: ResultsService,
    private readonly transmission: TransmissionListService,
  ) {}

  /** Liste de travail (paillasse) par section et par étape. */
  @Get('worklist')
  @RequireModule('paillasses')
  @Roles(...ANALYSTS)
  worklist(@Query(new ZodValidationPipe(worklistQuerySchema)) query: WorklistQuery, @CurrentUser() actor: RequestUser): Promise<Paginated<WorklistItemDto>> {
    return this.results.worklist(query, actor);
  }

  /** Liste de transmission des échantillons d'une période (PDF), dans les services de la personne. */
  @Get('transmission-list.pdf')
  @RequireModule('paillasses')
  @Roles(...ANALYSTS)
  async transmissionList(
    @Query(new ZodValidationPipe(transmissionListQuerySchema)) query: TransmissionListQuery,
    @CurrentUser() actor: RequestUser,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.transmission.pdf(query, actor);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(file.content);
  }

  /** Résultats d'une demande : un technicien ou un biologiste ne voit que les examens de ses services. */
  @Get('orders/:orderId')
  @Roles(...READ)
  orderResults(@Param('orderId', uuidPipe) orderId: string, @CurrentUser() actor: RequestUser): Promise<OrderResultsDto> {
    return this.results.getOrderResults(orderId, actor);
  }

  @Put('items/:id')
  @RequireModule('paillasses')
  @Roles(...ANALYSTS)
  save(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(saveResultsSchema)) body: SaveResultsInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<AnalysisItemDto> {
    return this.results.save(id, body, actor);
  }

  /** Antibiogramme : remplace les germes et antibiotiques saisis (liste vide : le retire). */
  @Put('items/:id/antibiogram')
  @RequireModule('paillasses')
  @Roles(...ANALYSTS)
  saveAntibiogram(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(saveAntibiogramSchema)) body: SaveAntibiogramInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<AnalysisItemDto> {
    return this.results.saveAntibiogram(id, body, actor);
  }

  /** Validation des résultats (étape unique : la validation biologique a été supprimée). */
  @Post('items/:id/validation')
  @HttpCode(HttpStatus.OK)
  @RequireModule('paillasses')
  @Roles(...ANALYSTS)
  validate(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(validationSchema)) body: ValidationInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<AnalysisItemDto> {
    return this.results.validate(id, body, actor);
  }

  @Post('items/:id/return')
  @HttpCode(HttpStatus.OK)
  @RequireModule('paillasses')
  @Roles(...ANALYSTS)
  returnToEntry(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(resultReasonSchema)) body: ResultReasonInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<AnalysisItemDto> {
    return this.results.returnToEntry(id, body, actor);
  }

  @Post('items/:id/amend')
  @HttpCode(HttpStatus.OK)
  @RequireModule('paillasses')
  @Roles(...ANALYSTS)
  amend(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(resultReasonSchema)) body: ResultReasonInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<AnalysisItemDto> {
    return this.results.amend(id, body, actor);
  }

  @Post('alerts/:id/acknowledge')
  @HttpCode(HttpStatus.OK)
  @RequireModule('paillasses')
  @Roles(...ANALYSTS)
  acknowledge(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(acknowledgeAlertSchema)) body: AcknowledgeAlertInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<AnalysisItemDto> {
    return this.results.acknowledgeAlert(id, body, actor);
  }
}

@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('orders/:orderId')
  @Roles(...READ)
  list(@Param('orderId', uuidPipe) orderId: string, @CurrentUser() actor: RequestUser): Promise<ReportDto[]> {
    return this.reports.list(orderId, actor);
  }

  /** « Imprimer les résultats » : examens validés visibles par l'utilisateur (PDF non archivé). */
  @Get('orders/:orderId/print')
  @Roles(...PRINT)
  async print(@Param('orderId', uuidPipe) orderId: string, @CurrentUser() actor: RequestUser, @Res() res: Response): Promise<void> {
    const doc = await this.reports.printResults(orderId, actor);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${doc.filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(doc.pdf);
  }

  @Post('orders/:orderId/partial')
  @Roles(...ANALYSTS)
  partial(@Param('orderId', uuidPipe) orderId: string, @CurrentUser() actor: RequestUser): Promise<ReportDto> {
    return this.reports.issuePartial(orderId, actor);
  }

  /** PDF archivé, servi à l'identique (l'empreinte SHA-256 est renvoyée en en-tête pour vérification). */
  @Get(':id/pdf')
  @Roles(...PRINT)
  async pdf(@Param('id', uuidPipe) id: string, @CurrentUser() actor: RequestUser, @Res() res: Response): Promise<void> {
    const report = await this.reports.pdf(id, actor);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${report.number}.pdf"`);
    res.setHeader('X-Content-SHA256', report.sha256);
    res.setHeader('Access-Control-Expose-Headers', 'X-Content-SHA256, X-Request-Id');
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(report.pdf);
  }
}
