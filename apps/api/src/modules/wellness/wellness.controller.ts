import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser, Public, type Actor } from '../../common/identity.js';
import { WellnessService } from './wellness.service.js';
import { KumoStatusService } from './kumo-status.service.js';

@Controller('api/v1/wellness/me')
export class WellnessController {
  constructor(
    @Inject(WellnessService) private readonly wellness: WellnessService,
    @Inject(KumoStatusService) private readonly kumoStatus: KumoStatusService,
  ) {}

  @Get('kumo/status')
  @Header('Cache-Control', 'private, no-store')
  kumo() {
    return this.kumoStatus.getStatus();
  }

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

  @Get('reminders')
  @Header('Cache-Control', 'private, no-store')
  reminders(
    @CurrentUser() actor: Actor,
    @Query('date') date = '2026-11-30',
    @Query('timezone') timezone?: string,
  ) {
    return this.wellness.getReminderHistory(actor, date, timezone);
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
    body: unknown,
  ) {
    return this.wellness.updateSettings(actor, body);
  }

  @Post('telemetry')
  @Header('Cache-Control', 'private, no-store')
  telemetry(@CurrentUser() actor: Actor) {
    return this.wellness.ingestPhysicalTelemetry(actor);
  }

  @Post('devices/pairing-challenge')
  @Header('Cache-Control', 'private, no-store')
  pairingChallenge(@CurrentUser() actor: Actor) {
    return this.wellness.createPairingChallenge(actor);
  }

  @Get('devices')
  @Header('Cache-Control', 'private, no-store')
  devices(@CurrentUser() actor: Actor) {
    return this.wellness.listDevices(actor);
  }

  @Delete('devices/:deviceId')
  @Header('Cache-Control', 'private, no-store')
  unpair(@CurrentUser() actor: Actor, @Param('deviceId') deviceId: string) {
    return this.wellness.revokeDevice(actor, deviceId);
  }

  @Post('devices/:deviceId/rotate-credential')
  @Header('Cache-Control', 'private, no-store')
  rotateCredential(@CurrentUser() actor: Actor, @Param('deviceId') deviceId: string) {
    return this.wellness.rotateDeviceCredential(actor, deviceId);
  }

  @Post('devices/:deviceId/lost')
  @Header('Cache-Control', 'private, no-store')
  lost(@CurrentUser() actor: Actor, @Param('deviceId') deviceId: string) {
    return this.wellness.markDeviceLost(actor, deviceId);
  }

  @Get('export')
  @Header('Cache-Control', 'private, no-store')
  exportPersonalData(@CurrentUser() actor: Actor) {
    return this.wellness.exportPersonalData(actor);
  }

  @Post('data-deletion')
  @Header('Cache-Control', 'private, no-store')
  deletePersonalData(@CurrentUser() actor: Actor, @Body() body: { confirmation?: unknown }) {
    return this.wellness.deletePersonalData(actor, body?.confirmation);
  }
}

@Controller('api/v1/wellness/devices')
export class WellnessDeviceController {
  constructor(@Inject(WellnessService) private readonly wellness: WellnessService) {}

  // nosemgrep: nasj-public-route -- Pairing starts with an expiring one-time challenge created by the authenticated wearer route.
  @Public()
  @Post('pair')
  @Header('Cache-Control', 'no-store')
  pairSimulator(@Body() body: unknown) {
    return this.wellness.pairSimulatorDevice(body);
  }

  // nosemgrep: nasj-public-route -- Telemetry is authenticated in the service with the paired device's revocable bearer credential.
  @Public()
  @Post('telemetry')
  @Header('Cache-Control', 'no-store')
  telemetry(@Headers('authorization') authorization: string | undefined, @Body() body: unknown) {
    return this.wellness.ingestDeviceTelemetry(authorization, body);
  }
}
