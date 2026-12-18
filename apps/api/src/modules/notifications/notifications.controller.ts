import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { z } from 'zod';
import type { NotificationsDto } from '@lims/shared';
import type { RequestUser } from '../../core/context/request-context';
import { AnyRole, CurrentUser } from '../../core/security/decorators';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { NotificationsService } from './notifications.service';

const markReadSchema = z.object({ ids: z.array(z.string().uuid()).max(200).optional() }).strict();

/** Notifications du personnel des services (vide pour les rôles sans restriction de service). */
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @AnyRole()
  list(@CurrentUser() actor: RequestUser): Promise<NotificationsDto> {
    return this.notifications.list(actor);
  }

  @Post('read')
  @HttpCode(HttpStatus.OK)
  @AnyRole()
  read(@Body(new ZodValidationPipe(markReadSchema)) body: { ids?: string[] }, @CurrentUser() actor: RequestUser): Promise<NotificationsDto> {
    return this.notifications.markRead(actor, body.ids);
  }
}
