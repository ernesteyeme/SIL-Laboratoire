import { Controller, Get, Query } from '@nestjs/common';
import {
  hasModule,
  listAuditQuerySchema,
  type AuditLogDto,
  type AuditVerifyResult,
  type ListAuditQuery,
  type Paginated,
} from '@lims/shared';
import type { RequestUser } from '../context/request-context';
import { CurrentUser, Roles, RequireModule } from '../security/decorators';
import { ZodValidationPipe } from '../validation/zod-validation.pipe';
import { AuditService } from './audit.service';

@RequireModule('audit')
@Controller('audit')
@Roles('ADMIN', 'QUALITE')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  list(
    @Query(new ZodValidationPipe(listAuditQuerySchema)) query: ListAuditQuery,
    @CurrentUser() actor: RequestUser,
  ): Promise<Paginated<AuditLogDto>> {
    // Les traces de la paie contiennent des salaires : réservées aux comptes qui ont le module Paie.
    return this.audit.list(query, hasModule(actor.roles, actor.modules, 'paie') ? 'all' : 'without-payroll');
  }

  @Get('verify')
  verify(): Promise<AuditVerifyResult> {
    return this.audit.verify();
  }
}
