import { Body, Controller, HttpCode, Inject, Post, Res } from '@nestjs/common';
import {
  assistantChatSchema,
  assistantTranscribeSchema,
  assistantUploadSchema,
  type AssistantChat,
  type AssistantTranscribeInput,
  type AssistantUploadInput,
} from '@nasj/contracts';
import type { Response } from 'express';
import { CurrentUser, type Actor } from '../../common/identity.js';
import { ZodValidationPipe } from '../../common/validation.pipe.js';
import { AssistantUploadService } from './assistant-upload.service.js';
import { AssistantVoiceService } from './assistant-voice.service.js';
import { AssistantService } from './assistant.service.js';

@Controller('api/v1/assistant')
export class AssistantController {
  constructor(
    @Inject(AssistantService) private readonly assistant: AssistantService,
    @Inject(AssistantUploadService) private readonly uploads: AssistantUploadService,
    @Inject(AssistantVoiceService) private readonly voice: AssistantVoiceService,
  ) {}
  @Post('chat')
  chat(
    @CurrentUser() actor: Actor,
    @Body(new ZodValidationPipe(assistantChatSchema)) input: AssistantChat,
    @Res() response: Response,
  ) {
    return this.assistant.stream(actor, input, response);
  }
  @Post('uploads')
  upload(
    @CurrentUser() actor: Actor,
    @Body(new ZodValidationPipe(assistantUploadSchema)) input: AssistantUploadInput,
  ) {
    return this.uploads.upload(actor, input);
  }
  @Post('transcribe')
  @HttpCode(200)
  transcribe(
    @CurrentUser() actor: Actor,
    @Body(new ZodValidationPipe(assistantTranscribeSchema)) input: AssistantTranscribeInput,
  ) {
    return this.voice.transcribe(actor, input);
  }
}
