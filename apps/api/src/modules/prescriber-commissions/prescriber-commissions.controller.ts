import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import {
  cancelPayoutSchema,
  commissionPeriodQuerySchema,
  commissionSummaryQuerySchema,
  createPayoutSchema,
  defaultCommissionRateSchema,
  listPayoutsQuerySchema,
  prescriberCommissionRateSchema,
  type CancelPayoutInput,
  type CommissionPeriodQuery,
  type CommissionStatementDto,
  type CommissionSummaryDto,
  type CommissionSummaryQuery,
  type CreatePayoutInput,
  type DefaultCommissionRateInput,
  type ListPayoutsQuery,
  type Paginated,
  type PayoutReceiptDto,
  type PrescriberCommissionRateInput,
  type PrescriberPayoutDto,
} from '@lims/shared';
import type { RequestUser } from '../../core/context/request-context';
import { CurrentUser, Roles, RequireModule } from '../../core/security/decorators';
import { ROLE_GROUPS, rolesOf } from '../../core/security/role-groups';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { PrescriberCommissionsService } from './prescriber-commissions.service';

const uuidPipe = new ParseUUIDPipe({ version: '4' });
const READ = rolesOf(ROLE_GROUPS.COMMISSION_READ);
const PAYOUT = rolesOf(ROLE_GROUPS.COMMISSION_PAYOUT);
const RATE = rolesOf(ROLE_GROUPS.COMMISSION_RATE_WRITE);

/** Caisse > Collaboration médecin : rétrocessions aux prescripteurs. */
@RequireModule('caisse')
@Controller('prescriber-commissions')
export class PrescriberCommissionsController {
  constructor(private readonly service: PrescriberCommissionsService) {}

  /** Récapitulatif par prescripteur sur une période (KPI + tableau). */
  @Get('summary')
  @Roles(...READ)
  summary(@Query(new ZodValidationPipe(commissionSummaryQuerySchema)) query: CommissionSummaryQuery): Promise<CommissionSummaryDto> {
    return this.service.summary(query);
  }

  /** Relevé détaillé d'un prescripteur (encaissements + versements de la période). */
  @Get('prescribers/:id/statement')
  @Roles(...READ)
  statement(
    @Param('id', uuidPipe) id: string,
    @Query(new ZodValidationPipe(commissionPeriodQuerySchema)) query: CommissionPeriodQuery,
  ): Promise<CommissionStatementDto> {
    return this.service.statement(id, query);
  }

  @Put('prescribers/:id/rate')
  @Roles(...RATE)
  setPrescriberRate(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(prescriberCommissionRateSchema)) body: PrescriberCommissionRateInput,
  ): Promise<{ enabled: boolean; percent: string | null }> {
    return this.service.setPrescriberRate(id, body);
  }

  @Put('default-rate')
  @Roles(...RATE)
  setDefaultRate(
    @Body(new ZodValidationPipe(defaultCommissionRateSchema)) body: DefaultCommissionRateInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<{ percent: string }> {
    return this.service.setDefaultRate(body, actor);
  }

  @Get('payouts')
  @Roles(...READ)
  listPayouts(@Query(new ZodValidationPipe(listPayoutsQuerySchema)) query: ListPayoutsQuery): Promise<Paginated<PrescriberPayoutDto>> {
    return this.service.listPayouts(query);
  }

  @Post('payouts')
  @Roles(...PAYOUT)
  createPayout(@Body(new ZodValidationPipe(createPayoutSchema)) body: CreatePayoutInput, @CurrentUser() actor: RequestUser): Promise<PrescriberPayoutDto> {
    return this.service.createPayout(body, actor);
  }

  /** Reçu de rétrocession (à faire signer par le médecin). */
  @Get('payouts/:id/receipt')
  @Roles(...READ)
  receipt(@Param('id', uuidPipe) id: string): Promise<PayoutReceiptDto> {
    return this.service.receipt(id);
  }

  @Post('payouts/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @Roles('ADMIN')
  cancel(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(cancelPayoutSchema)) body: CancelPayoutInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<PrescriberPayoutDto> {
    return this.service.cancelPayout(id, body, actor);
  }
}
