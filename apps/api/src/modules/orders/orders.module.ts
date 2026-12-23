import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { QualityModule } from '../quality/quality.module';
import { OrdersController, SamplesController } from './orders.controller';
import { OrdersRepository } from './orders.repository';
import { OrdersService } from './orders.service';
import { SamplesService } from './samples.service';
import { ReportsController, ResultsController } from '../results/results.controller';
import { ComplementaryFormsController } from '../results/complementary-forms.controller';
import { ComplementaryFormsService } from '../results/complementary-forms.service';
import { ResultsRepository } from '../results/results.repository';
import { ReportsService } from '../results/reports.service';
import { ResultsService } from '../results/results.service';
import { TransmissionListService } from '../results/transmission-list.service';

@Module({
  imports: [BillingModule, QualityModule],
  controllers: [OrdersController, SamplesController, ComplementaryFormsController, ResultsController, ReportsController],
  providers: [OrdersRepository, OrdersService, SamplesService, ResultsRepository, ResultsService, ReportsService, ComplementaryFormsService, TransmissionListService],
  exports: [OrdersRepository, ResultsService],
})
export class OrdersModule {}
