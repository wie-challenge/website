import { Module } from '@nestjs/common';
import { WellnessController, WellnessDeviceController } from './wellness.controller.js';
import { WellnessService } from './wellness.service.js';
import { KumoStatusService } from './kumo-status.service.js';

@Module({
  controllers: [WellnessController, WellnessDeviceController],
  providers: [WellnessService, KumoStatusService],
  exports: [WellnessService],
})
export class WellnessModule {}
