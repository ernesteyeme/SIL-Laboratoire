import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { PrescriberCommissionsController } from './prescriber-commissions.controller';
import { PrescriberCommissionsRepository } from './prescriber-commissions.repository';
import { PrescriberCommissionsService } from './prescriber-commissions.service';

@Module({
  imports: [BillingModule],
  controllers: [PrescriberCommissionsController],
  providers: [PrescriberCommissionsRepository, PrescriberCommissionsService],
})
export class PrescriberCommissionsModule {}
