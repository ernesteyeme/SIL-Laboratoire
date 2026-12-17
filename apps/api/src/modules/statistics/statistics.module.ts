import { Module } from '@nestjs/common';
import { IndicatorsRepository } from '../quality/indicators.repository';
import { StatisticsController } from './statistics.controller';
import { StatisticsRepository } from './statistics.repository';
import { StatisticsService } from './statistics.service';

@Module({
  controllers: [StatisticsController],
  providers: [StatisticsRepository, StatisticsService, IndicatorsRepository],
})
export class StatisticsModule {}
