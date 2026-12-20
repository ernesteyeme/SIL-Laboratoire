import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { activityResetSchema, type ActivityCountsDto, type ActivityResetDto, type ActivityResetInput } from '@lims/shared';
import type { RequestUser } from '../../core/context/request-context';
import { CurrentUser, RequireModule, Roles } from '../../core/security/decorators';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { ActivityResetService } from './activity-reset.service';

@Controller('settings/activity-data')
@RequireModule('parametres')
@Roles('ADMIN')
export class ActivityResetController {
  constructor(private readonly service: ActivityResetService) {}

  @Get()
  counts(): Promise<ActivityCountsDto> {
    return this.service.counts();
  }

  @Post('reset')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  reset(@Body(new ZodValidationPipe(activityResetSchema)) body: ActivityResetInput, @CurrentUser() actor: RequestUser): Promise<ActivityResetDto> {
    return this.service.reset(body, actor);
  }
}
