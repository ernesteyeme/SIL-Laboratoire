import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ActivityResetController } from './activity-reset.controller';
import { ActivityResetService } from './activity-reset.service';
import { SettingsController } from './settings.controller';
import { SettingsRepository } from './settings.repository';
import { SettingsService } from './settings.service';

@Module({
  imports: [AuthModule],
  controllers: [SettingsController, ActivityResetController],
  providers: [SettingsRepository, SettingsService, ActivityResetService],
})
export class SettingsModule {}
