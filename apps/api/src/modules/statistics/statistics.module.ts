import { Module } from '@nestjs/common';
import { IndicatorsRepository } from '../quality/indicators.repository';
import { ReceptionStatsRepository } from './reception-stats.repository';
import { ReceptionStatsService } from './reception-stats.service';
import { ResistanceService } from './resistance.service';
import { StatisticsController } from './statistics.controller';
import { StatisticsRepository } from './statistics.repository';
import { StatisticsService } from './statistics.service';

@Module({
  controllers: [StatisticsController],
  providers: [StatisticsRepository, StatisticsService, IndicatorsRepository, ReceptionStatsRepository, ReceptionStatsService, ResistanceService],
})
export class StatisticsModule {}
