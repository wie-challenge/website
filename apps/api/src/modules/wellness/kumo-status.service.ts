import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/env.js';

type BackendKumoStatus = {
  model_available?: unknown;
  model_verified?: unknown;
  model_revision?: unknown;
  qualification_status?: unknown;
  inference_enabled?: unknown;
};

@Injectable()
export class KumoStatusService {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async getStatus() {
    const fallback = {
      serviceAvailable: false,
      modelAvailable: false,
      modelVerified: false,
      modelRevision: '5724bc9d0459c1cc8b114a67288925298ed380c8',
      qualificationStatus: 'research_only_not_qualified',
      inferenceEnabled: false,
    } as const;
    const baseUrl = this.config.NASJ_AI_BASE_URL;
    const apiKey = this.config.NASJ_AI_SERVICE_API_KEY;
    if (!baseUrl || !apiKey) return fallback;

    try {
      const response = await fetch(`${baseUrl.replace(/\/$/, '')}/api/v1/wellness/kumo/status`, {
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(3000),
        cache: 'no-store',
      });
      if (!response.ok) return fallback;
      const payload = (await response.json()) as BackendKumoStatus;
      return {
        serviceAvailable: true,
        modelAvailable: payload.model_available === true,
        modelVerified: payload.model_verified === true,
        modelRevision:
          typeof payload.model_revision === 'string'
            ? payload.model_revision
            : fallback.modelRevision,
        qualificationStatus: 'research_only_not_qualified',
        // The website deliberately cannot enable model inference.
        inferenceEnabled: false,
      } as const;
    } catch {
      return fallback;
    }
  }
}
