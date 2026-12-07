import { parseBoundedIntegerSetting, runAuthenticatedIntegration } from './integration.js';

const baseUrl = process.env.NASJ_API_BASE_URL;
const appOrigin = process.env.NASJ_APP_ORIGIN;
if (!baseUrl || !appOrigin) {
  console.error('Set NASJ_API_BASE_URL and NASJ_APP_ORIGIN for the isolated wellness API.');
  process.exitCode = 2;
} else {
  try {
    const result = await runAuthenticatedIntegration({
      baseUrl,
      appOrigin,
      durationMs: parseBoundedIntegerSetting(
        'NASJ_SIMULATOR_DURATION_MS',
        process.env.NASJ_SIMULATOR_DURATION_MS,
        43 * 60_000,
        1000,
        2 * 60 * 60_000,
      ),
      intervalMs: parseBoundedIntegerSetting(
        'NASJ_SIMULATOR_INTERVAL_MS',
        process.env.NASJ_SIMULATOR_INTERVAL_MS,
        1000,
        1000,
        60_000,
      ),
      pairingChallenge: process.env.NASJ_PAIRING_CHALLENGE,
      credentialsFile: process.env.NASJ_SIMULATOR_CREDENTIALS_FILE,
      queueFile: process.env.NASJ_SIMULATOR_QUEUE_FILE,
    });
    // Never print pairing challenges or bearer credentials.
    console.log(
      JSON.stringify(
        {
          mode: 'authenticated_integration',
          provenance: 'simulated',
          deviceId: result.deviceId,
          generatedEvents: result.generatedEvents,
          acceptedEvents: result.acceptedEvents,
          elapsedMs: result.elapsedMs,
          batchCount: result.batchCount,
          retryCount: result.retryCount,
          acceptedEventCount: result.acceptedEventCount,
          maxRequestDurationMs: result.maxRequestDurationMs,
          meanRequestDurationMs: result.meanRequestDurationMs,
          pendingEvents: result.pendingEvents,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Simulator integration failed.');
    process.exitCode = 1;
  }
}
