import { Module } from '@nestjs/common';
import { WellnessController, WellnessDeviceController } from './wellness.controller.js';
import { WellnessService } from './wellness.service.js';

@Module({
  controllers: [WellnessController, WellnessDeviceController],
  providers: [WellnessService],
  exports: [WellnessService],
})
export class WellnessModule {}
