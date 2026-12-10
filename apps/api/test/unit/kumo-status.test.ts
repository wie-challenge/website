import assert from 'node:assert/strict';
import test from 'node:test';
import { validateEnvironment } from '../../src/config/env.js';
import { KumoStatusService } from '../../src/modules/wellness/kumo-status.service.js';

const base = {
  NODE_ENV: 'test',
  PUBLIC_APP_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://test:test@localhost/nasj_test',
  BETTER_AUTH_SECRET: 'x'.repeat(48),
};

test('Kumo status is unavailable without AI backend configuration', async () => {
  const service = new KumoStatusService(validateEnvironment(base));
  const status = await service.getStatus();
  assert.equal(status.serviceAvailable, false);
  assert.equal(status.modelAvailable, false);
  assert.equal(status.inferenceEnabled, false);
});

test('Kumo status uses service credentials and never forwards backend inference enablement', async () => {
  const service = new KumoStatusService(
    validateEnvironment({
      ...base,
      NASJ_AI_BASE_URL: 'http://127.0.0.1:8001/',
      NASJ_AI_SERVICE_API_KEY: 'x'.repeat(32),
    }),
  );
  const originalFetch = globalThis.fetch;
  let requestedUrl = '';
  let authHeader = '';
  globalThis.fetch = async (input, init) => {
    requestedUrl = String(input);
    authHeader = new Headers(init?.headers).get('authorization') ?? '';
    return new Response(
      JSON.stringify({
        model_available: true,
        model_verified: true,
        model_revision: '5724bc9d0459c1cc8b114a67288925298ed380c8',
        qualification_status: 'production_approved',
        inference_enabled: true,
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  try {
    const status = await service.getStatus();
    assert.equal(requestedUrl, 'http://127.0.0.1:8001/api/v1/wellness/kumo/status');
    assert.equal(authHeader, `Bearer ${'x'.repeat(32)}`);
    assert.equal(status.modelAvailable, true);
    assert.equal(status.modelVerified, true);
    assert.equal(status.qualificationStatus, 'research_only_not_qualified');
    assert.equal(status.inferenceEnabled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
