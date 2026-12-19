import { Module } from '@nestjs/common';
import { PayrollController } from './payroll.controller';
import { PayrollPeriodsService } from './payroll-periods.service';
import { PayrollRepository } from './payroll.repository';
import { PayrollSettingsService } from './payroll-settings.service';

/** Paie et primes des agents : barèmes historisés, brouillon mensuel, clôture verrouillée, bulletins. */
@Module({
  controllers: [PayrollController],
  providers: [PayrollRepository, PayrollPeriodsService, PayrollSettingsService],
})
export class PayrollModule {}
