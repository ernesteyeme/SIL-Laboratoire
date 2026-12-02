import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { LedgerModule } from '../ledger/ledger.module';
import { AccountingService } from './accounting.service';
import { FinanceController } from './finance.controller';
import { FinanceRepository } from './finance.repository';
import { ReportsService } from './reports.service';

/** Finance et comptabilité : opérations de caisse, plan comptable, écritures, périodes, rapports. */
@Module({
  imports: [BillingModule, LedgerModule],
  controllers: [FinanceController],
  providers: [FinanceRepository, AccountingService, ReportsService],
})
export class FinanceModule {}
