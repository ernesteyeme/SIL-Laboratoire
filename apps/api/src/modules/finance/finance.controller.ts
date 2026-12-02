import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  cancelCashOperationSchema,
  categorySchema,
  closePeriodSchema,
  createAccountSchema,
  createCashOperationSchema,
  ERROR_CODES,
  listCashOperationsQuerySchema,
  listEntriesQuerySchema,
  manualEntrySchema,
  periodParamSchema,
  REPORT_CODES,
  reopenPeriodSchema,
  reportQuerySchema,
  reverseEntrySchema,
  updateAccountSchema,
  type AccountDto,
  type AccountingPeriodDto,
  type AccountingStatusDto,
  type CancelCashOperationInput,
  type CashOperationCategoryDto,
  type CashOperationDto,
  type CashOperationReceiptDto,
  type CategoryInput,
  type ClosePeriodInput,
  type CreateAccountInput,
  type CreateCashOperationInput,
  type JournalEntryDto,
  type ListCashOperationsQuery,
  type ListEntriesQuery,
  type ManualEntryInput,
  type Paginated,
  type ReopenPeriodInput,
  type ReportCode,
  type ReportDocumentDto,
  type ReportQuery,
  type ReverseEntryInput,
  type UpdateAccountInput,
} from '@lims/shared';
import { z } from 'zod';
import type { RequestUser } from '../../core/context/request-context';
import { DomainException } from '../../core/errors/domain.exception';
import { CurrentUser, Roles, RequireModule } from '../../core/security/decorators';
import { ROLE_GROUPS, rolesOf } from '../../core/security/role-groups';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { AccountingService } from './accounting.service';
import { reportToXlsx } from './report-xlsx';
import { ReportsService } from './reports.service';

const uuidPipe = new ParseUUIDPipe({ version: '4' });
const CASH = rolesOf(ROLE_GROUPS.FINANCE_CASH);
const READ = rolesOf(ROLE_GROUPS.ACCOUNTING_READ);
const WRITE = rolesOf(ROLE_GROUPS.ACCOUNTING_WRITE);
const reportCodePipe = new ZodValidationPipe(z.enum(REPORT_CODES));
const periodPipe = new ZodValidationPipe(periodParamSchema);

/** Le journal de caisse est ouvert à la caisse ; les autres rapports à la comptabilité et à l'administration. */
function assertReportAccess(code: ReportCode, actor: RequestUser): void {
  const allowed: readonly string[] = code === 'cash-journal' ? ROLE_GROUPS.FINANCE_CASH : ROLE_GROUPS.ACCOUNTING_READ;
  if (!actor.roles.some((r) => allowed.includes(r))) {
    throw new DomainException(HttpStatus.FORBIDDEN, ERROR_CODES.ACCESS_DENIED, 'Ce rapport est réservé à la comptabilité et à l’administration.');
  }
}

@RequireModule('finance')
@Controller('finance')
export class FinanceController {
  constructor(
    private readonly accounting: AccountingService,
    private readonly reports: ReportsService,
  ) {}

  // --- Rapports ---------------------------------------------------------------------------

  @Get('reports/:code')
  @Roles(...CASH)
  report(
    @Param('code', reportCodePipe) code: ReportCode,
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQuery,
    @CurrentUser() actor: RequestUser,
  ): Promise<ReportDocumentDto> {
    assertReportAccess(code, actor);
    return this.reports.build(code, query);
  }

  @Get('reports/:code/xlsx')
  @Roles(...CASH)
  async reportXlsx(
    @Param('code', reportCodePipe) code: ReportCode,
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQuery,
    @CurrentUser() actor: RequestUser,
    @Res() res: Response,
  ): Promise<void> {
    assertReportAccess(code, actor);
    const doc = await this.reports.build(code, query);
    const buffer = await reportToXlsx(doc);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${code}_${query.from}_${query.to}.xlsx"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(buffer);
  }

  // --- Opérations de caisse ----------------------------------------------------------------

  @Get('cash-operations')
  @Roles(...CASH)
  listOperations(@Query(new ZodValidationPipe(listCashOperationsQuerySchema)) query: ListCashOperationsQuery): Promise<Paginated<CashOperationDto>> {
    return this.accounting.listOperations(query);
  }

  @Post('cash-operations')
  @Roles(...CASH)
  createOperation(@Body(new ZodValidationPipe(createCashOperationSchema)) body: CreateCashOperationInput, @CurrentUser() actor: RequestUser): Promise<CashOperationDto> {
    return this.accounting.createOperation(body, actor);
  }

  @Get('cash-operations/:id/receipt')
  @Roles(...CASH)
  operationReceipt(@Param('id', uuidPipe) id: string): Promise<CashOperationReceiptDto> {
    return this.accounting.operationReceipt(id);
  }

  @Post('cash-operations/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @Roles('ADMIN')
  cancelOperation(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(cancelCashOperationSchema)) body: CancelCashOperationInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<CashOperationDto> {
    return this.accounting.cancelOperation(id, body, actor);
  }

  @Get('categories')
  @Roles(...CASH)
  categories(): Promise<CashOperationCategoryDto[]> {
    return this.accounting.categories();
  }

  @Post('categories')
  @Roles(...WRITE)
  createCategory(@Body(new ZodValidationPipe(categorySchema)) body: CategoryInput): Promise<CashOperationCategoryDto> {
    return this.accounting.createCategory(body);
  }

  @Put('categories/:id')
  @Roles(...WRITE)
  updateCategory(@Param('id', uuidPipe) id: string, @Body(new ZodValidationPipe(categorySchema)) body: CategoryInput): Promise<CashOperationCategoryDto> {
    return this.accounting.updateCategory(id, body);
  }

  // --- Plan comptable -------------------------------------------------------------------------

  @Get('accounts')
  @Roles(...CASH)
  accounts(): Promise<AccountDto[]> {
    return this.accounting.accounts();
  }

  @Post('accounts')
  @Roles(...WRITE)
  createAccount(@Body(new ZodValidationPipe(createAccountSchema)) body: CreateAccountInput): Promise<AccountDto> {
    return this.accounting.createAccount(body);
  }

  @Patch('accounts/:id')
  @Roles(...WRITE)
  updateAccount(@Param('id', uuidPipe) id: string, @Body(new ZodValidationPipe(updateAccountSchema)) body: UpdateAccountInput): Promise<AccountDto> {
    return this.accounting.updateAccount(id, body);
  }

  // --- Écritures ---------------------------------------------------------------------------------

  @Get('entries')
  @Roles(...READ)
  entries(@Query(new ZodValidationPipe(listEntriesQuerySchema)) query: ListEntriesQuery): Promise<Paginated<JournalEntryDto>> {
    return this.accounting.listEntries(query);
  }

  @Get('entries/:id')
  @Roles(...READ)
  entry(@Param('id', uuidPipe) id: string): Promise<JournalEntryDto> {
    return this.accounting.getEntry(id);
  }

  @Post('entries')
  @Roles(...WRITE)
  createEntry(@Body(new ZodValidationPipe(manualEntrySchema)) body: ManualEntryInput, @CurrentUser() actor: RequestUser): Promise<JournalEntryDto> {
    return this.accounting.createManualEntry(body, actor);
  }

  @Post('entries/:id/reverse')
  @Roles(...WRITE)
  reverse(@Param('id', uuidPipe) id: string, @Body(new ZodValidationPipe(reverseEntrySchema)) body: ReverseEntryInput, @CurrentUser() actor: RequestUser): Promise<JournalEntryDto> {
    return this.accounting.reverseEntry(id, body, actor);
  }

  // --- Périodes et reprise --------------------------------------------------------------------------

  @Get('status')
  @Roles(...READ)
  status(): Promise<AccountingStatusDto> {
    return this.accounting.status();
  }

  @Post('periods/:period/close')
  @Roles(...WRITE)
  closePeriod(@Param('period', periodPipe) period: string, @Body(new ZodValidationPipe(closePeriodSchema)) body: ClosePeriodInput, @CurrentUser() actor: RequestUser): Promise<AccountingPeriodDto[]> {
    return this.accounting.closePeriod(period, body, actor);
  }

  @Post('periods/:period/reopen')
  @Roles('ADMIN')
  reopenPeriod(@Param('period', periodPipe) period: string, @Body(new ZodValidationPipe(reopenPeriodSchema)) body: ReopenPeriodInput, @CurrentUser() actor: RequestUser): Promise<AccountingPeriodDto[]> {
    return this.accounting.reopenPeriod(period, body, actor);
  }

  /** Comptabilise les documents de caisse antérieurs qui n'ont pas encore d'écriture (lancée aussi au démarrage). */
  @Post('backfill')
  @HttpCode(HttpStatus.OK)
  @Roles(...WRITE)
  backfill(): Promise<{ posted: number; failed: number; skipped: boolean }> {
    return this.accounting.backfill();
  }
}
