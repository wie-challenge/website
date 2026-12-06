import { Module } from '@nestjs/common';
import { FoundationModule } from '../foundation/foundation.module.js';
import { MarketModule } from '../market/market.module.js';
import { AssistantMcpController } from './assistant-mcp.controller.js';
import { AssistantMcpService } from './assistant-mcp.service.js';
import { AssistantController } from './assistant.controller.js';
import { AssistantService } from './assistant.service.js';

@Module({
  imports: [FoundationModule, MarketModule],
  controllers: [AssistantController, AssistantMcpController],
  providers: [AssistantService, AssistantMcpService],
})
export class AssistantModule {}
