import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  closePayrollPeriodSchema,
  createPayrollAdvanceSchema,
  createPayrollAgentSchema,
  createPayrollPeriodSchema,
  payrollAuditQuerySchema,
  payrollGradeSchema,
  payrollPointValueSchema,
  payrollReasonSchema,
  payrollScaleSchema,
  periodParamSchema,
  updatePayrollAgentSchema,
  updatePayrollPeriodSchema,
  updatePayrollSlipSchema,
  type AuditLogDto,
  type ClosePayrollPeriodInput,
  type CreatePayrollAdvanceInput,
  type CreatePayrollAgentInput,
  type CreatePayrollPeriodInput,
  type Paginated,
  type PaginationQuery,
  type PayrollAdvanceDto,
  type PayrollAgentDto,
  type PayrollGradeDto,
  type PayrollGradeInput,
  type PayrollLinkableUserDto,
  type PayrollOverviewDto,
  type PayrollPeriodDto,
  type PayrollPointValueDto,
  type PayrollPointValueInput,
  type PayrollReasonInput,
  type PayrollScaleDto,
  type PayrollScaleInput,
  type UpdatePayrollAgentInput,
  type UpdatePayrollPeriodInput,
  type UpdatePayrollSlipInput,
} from '@lims/shared';
import { LabContextService } from '../../core/common/lab-context.service';
import type { RequestUser } from '../../core/context/request-context';
import { NotFoundError } from '../../core/errors/domain.exception';
import { loadLabHeader } from '../../core/pdf/lab-pdf';
import { PrismaService } from '../../core/prisma/prisma.service';
import { CurrentUser, RequireModule, Roles } from '../../core/security/decorators';
import { ROLE_GROUPS, rolesOf } from '../../core/security/role-groups';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { reportToXlsx } from '../finance/report-xlsx';
import { buildPayrollPdf, buildSlipsPdf, payrollReportDocument, type DocumentContext } from './payroll-documents';
import { PayrollPeriodsService } from './payroll-periods.service';
import { PayrollSettingsService } from './payroll-settings.service';

const uuidPipe = new ParseUUIDPipe({ version: '4' });
const periodPipe = new ZodValidationPipe(periodParamSchema);

function sendFile(res: Response, buffer: Buffer, type: 'pdf' | 'xlsx', name: string): void {
  res.setHeader('Content-Type', type === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `${type === 'pdf' ? 'inline' : 'attachment'}; filename="${name}.${type}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.end(buffer);
}

/** Toutes les routes : administrateur, comptable ou direction, avec le module Paie attribué au compte. */
@RequireModule('paie')
@Roles(...rolesOf(ROLE_GROUPS.PAYROLL))
@Controller('payroll')
export class PayrollController {
  constructor(
    private readonly settings: PayrollSettingsService,
    private readonly periods: PayrollPeriodsService,
    private readonly lab: LabContextService,
    private readonly prisma: PrismaService,
  ) {}

  // --- Agents ------------------------------------------------------------------------------

  @Get('agents')
  agents(): Promise<PayrollAgentDto[]> {
    return this.settings.agents();
  }

  @Get('linkable-users')
  linkableUsers(): Promise<PayrollLinkableUserDto[]> {
    return this.settings.linkableUsers();
  }

  @Post('agents')
  createAgent(@Body(new ZodValidationPipe(createPayrollAgentSchema)) body: CreatePayrollAgentInput, @CurrentUser() actor: RequestUser): Promise<PayrollAgentDto> {
    return this.settings.createAgent(body, actor);
  }

  @Put('agents/:id')
  updateAgent(@Param('id', uuidPipe) id: string, @Body(new ZodValidationPipe(updatePayrollAgentSchema)) body: UpdatePayrollAgentInput): Promise<PayrollAgentDto> {
    return this.settings.updateAgent(id, body);
  }

  @Get('agents/:id/scales')
  scaleHistory(@Param('id', uuidPipe) id: string): Promise<PayrollScaleDto[]> {
    return this.settings.scaleHistory(id);
  }

  @Post('agents/:id/scales')
  assignScale(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(payrollScaleSchema)) body: PayrollScaleInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<PayrollAgentDto> {
    return this.settings.assignScale(id, body, actor);
  }

  // --- Barèmes -----------------------------------------------------------------------------

  @Get('grades')
  grades(): Promise<PayrollGradeDto[]> {
    return this.settings.grades();
  }

  @Post('grades')
  createGrade(@Body(new ZodValidationPipe(payrollGradeSchema)) body: PayrollGradeInput): Promise<PayrollGradeDto> {
    return this.settings.saveGrade(null, body);
  }

  @Put('grades/:id')
  updateGrade(@Param('id', uuidPipe) id: string, @Body(new ZodValidationPipe(payrollGradeSchema)) body: PayrollGradeInput): Promise<PayrollGradeDto> {
    return this.settings.saveGrade(id, body);
  }

  @Get('point-values')
  pointValues(): Promise<PayrollPointValueDto[]> {
    return this.settings.pointValues();
  }

  @Post('point-values')
  setPointValue(@Body(new ZodValidationPipe(payrollPointValueSchema)) body: PayrollPointValueInput, @CurrentUser() actor: RequestUser): Promise<PayrollPointValueDto[]> {
    return this.settings.setPointValue(body, actor);
  }

  // --- Avances et prêts ----------------------------------------------------------------------

  @Get('advances')
  advances(): Promise<PayrollAdvanceDto[]> {
    return this.settings.advances();
  }

  @Post('advances')
  createAdvance(@Body(new ZodValidationPipe(createPayrollAdvanceSchema)) body: CreatePayrollAdvanceInput, @CurrentUser() actor: RequestUser): Promise<PayrollAdvanceDto> {
    return this.settings.createAdvance(body, actor);
  }

  @Post('advances/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancelAdvance(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(payrollReasonSchema)) body: PayrollReasonInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<PayrollAdvanceDto> {
    return this.settings.cancelAdvance(id, body.reason, actor);
  }

  @Get('audit')
  audit(@Query(new ZodValidationPipe(payrollAuditQuerySchema)) query: PaginationQuery): Promise<Paginated<AuditLogDto>> {
    return this.settings.auditLog(query);
  }

  // --- Paie mensuelle ----------------------------------------------------------------------------

  @Get('periods')
  overview(): Promise<PayrollOverviewDto> {
    return this.periods.overview();
  }

  @Post('periods')
  createPeriod(@Body(new ZodValidationPipe(createPayrollPeriodSchema)) body: CreatePayrollPeriodInput, @CurrentUser() actor: RequestUser): Promise<PayrollPeriodDto> {
    return this.periods.create(body, actor);
  }

  @Get('periods/:period')
  period(@Param('period', periodPipe) period: string): Promise<PayrollPeriodDto> {
    return this.periods.get(period);
  }

  @Put('periods/:period')
  updatePeriod(@Param('period', periodPipe) period: string, @Body(new ZodValidationPipe(updatePayrollPeriodSchema)) body: UpdatePayrollPeriodInput): Promise<PayrollPeriodDto> {
    return this.periods.update(period, body);
  }

  @Put('periods/:period/slips/:slipId')
  updateSlip(
    @Param('period', periodPipe) period: string,
    @Param('slipId', uuidPipe) slipId: string,
    @Body(new ZodValidationPipe(updatePayrollSlipSchema)) body: UpdatePayrollSlipInput,
  ): Promise<PayrollPeriodDto> {
    return this.periods.updateSlip(period, slipId, body);
  }

  @Post('periods/:period/discard')
  @HttpCode(HttpStatus.NO_CONTENT)
  discard(@Param('period', periodPipe) period: string, @Body(new ZodValidationPipe(payrollReasonSchema)) body: PayrollReasonInput): Promise<void> {
    return this.periods.discard(period, body.reason);
  }

  @Post('periods/:period/close')
  @HttpCode(HttpStatus.OK)
  close(
    @Param('period', periodPipe) period: string,
    @Body(new ZodValidationPipe(closePayrollPeriodSchema)) body: ClosePayrollPeriodInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<PayrollPeriodDto> {
    return this.periods.close(period, body, actor);
  }

  // --- Exports -------------------------------------------------------------------------------------

  private async context(): Promise<DocumentContext> {
    const s = await this.lab.settings();
    const printedAt = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeZone: s.timezone }).format(new Date());
    return { lab: await loadLabHeader(this.prisma, s), footer: null, printedAt };
  }

  @Get('periods/:period/report.pdf')
  async reportPdf(@Param('period', periodPipe) period: string, @Res() res: Response): Promise<void> {
    sendFile(res, await buildPayrollPdf(await this.periods.get(period), await this.context()), 'pdf', `etat-paie_${period}`);
  }

  @Get('periods/:period/report.xlsx')
  async reportXlsx(@Param('period', periodPipe) period: string, @Res() res: Response): Promise<void> {
    const [p, s] = await Promise.all([this.periods.get(period), this.lab.settings()]);
    const lab = { name: s.name, address: s.address, city: s.city, phone: s.phone, email: s.email, currency: s.currency };
    sendFile(res, await reportToXlsx(payrollReportDocument(p, lab, new Date().toISOString())), 'xlsx', `etat-paie_${period}`);
  }

  @Get('periods/:period/slips.pdf')
  async slipsPdf(@Param('period', periodPipe) period: string, @Res() res: Response): Promise<void> {
    const p = await this.periods.get(period);
    if (p.slips.length === 0) throw new NotFoundError('Bulletin');
    sendFile(res, await buildSlipsPdf(p, p.slips, await this.context()), 'pdf', `bulletins_${period}`);
  }

  @Get('periods/:period/slips/:slipId/pdf')
  async slipPdf(@Param('period', periodPipe) period: string, @Param('slipId', uuidPipe) slipId: string, @Res() res: Response): Promise<void> {
    const p = await this.periods.get(period);
    const slip = p.slips.find((s) => s.id === slipId);
    if (!slip) throw new NotFoundError('Bulletin', slipId);
    sendFile(res, await buildSlipsPdf(p, [slip], await this.context()), 'pdf', `bulletin_${period}_${slip.matricule}`);
  }
}
