import { request } from './http.js';

export function wellness(origin, session, verifyIngestion = false, web = origin) {
  request(origin, '/api/v1/wellness/me/settings', 'wellness', {
    valid: (res) =>
      res.json('provenance') === 'simulated' && res.json('syncedToPhysicalDevice') === false,
  });
  request(origin, '/api/v1/wellness/me/daily?date=2026-11-30', 'wellness', {
    valid: (res) =>
      res.json('summaryDate') === '2026-11-30' &&
      res.headers['Cache-Control'] === 'private, no-store',
  });
  if (verifyIngestion)
    request(origin, '/api/v1/wellness/me/telemetry', 'wellness', {
      method: 'POST',
      headers: { Cookie: session.cookies, 'X-CSRF-Token': session.csrf, Origin: web },
      data: {},
      status: 503,
      valid: (res) => res.json('code') === 'PHYSICAL_INGESTION_DISABLED',
    });
}
