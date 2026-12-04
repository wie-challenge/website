import { Body, Controller, Get, Header, Inject, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, type Actor } from '../../common/identity.js';
import { WellnessService } from './wellness.service.js';

@Controller('wellness/me')
export class WellnessController {
  constructor(@Inject(WellnessService) private readonly wellness: WellnessService) {}

  @Get('daily')
  @Header('Cache-Control', 'private, no-store')
  daily(
    @CurrentUser() actor: Actor,
    @Query('date') date = '2026-11-30',
    @Query('timezone') timezone?: string,
  ) {
    return this.wellness.getDailySummary(actor, date, timezone);
  }

  @Get('weekly')
  @Header('Cache-Control', 'private, no-store')
  weekly(
    @CurrentUser() actor: Actor,
    @Query('startDate') startDate = '2026-11-30',
    @Query('timezone') timezone?: string,
  ) {
    return this.wellness.getWeeklySummary(actor, startDate, timezone);
  }

  @Get('device')
  @Header('Cache-Control', 'private, no-store')
  device(@CurrentUser() actor: Actor) {
    return this.wellness.getDeviceStatus(actor);
  }

  @Get('settings')
  @Header('Cache-Control', 'private, no-store')
  settings(@CurrentUser() actor: Actor) {
    return this.wellness.getSettings(actor);
  }

  @Patch('settings')
  @Header('Cache-Control', 'private, no-store')
  updateSettings(
    @CurrentUser() actor: Actor,
    @Body()
    body: {
      reminderIntervalMs?: number;
      restResetMs?: number;
      cooldownMs?: number;
      collectionEnabled?: boolean;
      syncEnabled?: boolean;
      researchOptIn?: boolean;
    },
  ) {
    return this.wellness.updateSettings(actor, body);
  }

  @Post('telemetry')
  @Header('Cache-Control', 'private, no-store')
  telemetry() {
    return this.wellness.ingestPhysicalTelemetry();
  }
}
