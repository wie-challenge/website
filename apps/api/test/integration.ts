import { verifyCheckoutRace } from './market-checkout.scenarios.js';
import { runClosureMigrationScenarios } from './closure-migration.scenarios.js';
import { runDhmadPaymentScenarios } from './dhmad-payments.scenarios.js';
import { runFinanceClosureScenarios } from './finance-closure.scenarios.js';
import { runFinancialPlanScenarios } from './financial-plan.scenarios.js';
import { runSecurityScenarios } from './security.scenarios.js';
import { runOrderFeedbackScenarios } from './order-feedback.scenarios.js';
import { runFeedbackMigrationScenarios } from './feedback-migration.scenarios.js';
import { runDemoFeedbackMigrationScenarios } from './demo-feedback-migration.scenarios.js';
import { runNotificationDeliveryScenarios } from './notification-delivery.scenarios.js';
import { runProductAuthorityScenarios } from './product-authority.scenarios.js';
import { runBatch811MigrationScenarios } from './batch811-migrations.scenarios.js';
import { runMigrationReadinessScenario } from './migration-readiness.scenarios.js';
import { runDemoScenarios } from './demo.scenarios.js';
import { runInventoryScenarios } from './inventory.scenarios.js';
import { runBatch5UpgradeScenario } from './batch5-upgrade.scenarios.js';
import { runCommercialScenarios } from './commercial.scenarios.js';
import { runExecutionScenarios } from './execution.scenarios.js';
import { runDirectoryScenarios } from './directory.scenarios.js';
import { runCapacityUpgradeScenario } from './capacity-upgrade.scenarios.js';
import { runCapacityScenarios } from './capacity.scenarios.js';
import { runProcurementScenarios } from './procurement.scenarios.js';
import { runBatch12Scenarios } from './batch12.scenarios.js';
import { runRoleUpgradeScenario } from './roles-upgrade.scenarios.js';
import { runRoleScenarios } from './roles.scenarios.js';
import { runCommerceScenarios } from './commerce.scenarios.js';
import { runCatalogScenarios } from './catalog.scenarios.js';
import { runRestoreScenario } from './restore.scenarios.js';
import { runE16Scenarios } from './e16.scenarios.js';
import { runUpgradeScenario } from './upgrade.scenarios.js';
import { runLifecycleScenarios } from './lifecycle.scenarios.js';
import { runMfaScenarios } from './mfa.scenarios.js';
import { runGovernanceScenarios } from './governance.scenarios.js';
import { readdir } from 'node:fs/promises';
import { createHmac } from 'node:crypto';
import {
  runOrganizationScenarios,
  runOrganizationVerificationScenario,
} from './organizations.scenarios.js';
import { runArtisanScenarios } from './artisans.integration.js';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../src/app.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { logger } from '../src/common/logging.js';
import { captureMail, disposableDatabase, testConfig } from './support.js';
import { startWellnessProxy } from './wellness-proxy.js';
import { dispatchBatch, outboxStatus } from '../src/jobs/outbox.js';
logger.level = 'silent';
const database = await disposableDatabase();
const mail = await captureMail();
// Aggregate suite traffic shares one loopback client. Dedicated rate-limit scenarios use their own low limits.
const config = testConfig(database.url, mail.port, { RATE_API_MAX: 3000 });
let app: INestApplication | undefined,
  limited: INestApplication | undefined,
  proxied: INestApplication | undefined;
let wellnessProxy: Awaited<ReturnType<typeof startWellnessProxy>> | undefined;
let assertions = 0;
const password = 'Foundation-test-password-2026!';
try {
  app = await createApp({ config });
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  const db = app.get(PrismaService);
  function client(base = origin) {
    const jar = new Map<string, string>();
    return {
      jar,
      async request(
        path: string,
        method = 'GET',
        body?: unknown,
        extra: Record<string, string> = {},
      ) {
        const headers: Record<string, string> = { Origin: config.PUBLIC_APP_URL, ...extra };
        if (jar.size) headers.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
        if (method !== 'GET') headers['Content-Type'] = 'application/json';
        const response = await fetch(base + path, {
          method,
          headers,
          body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
          redirect: 'manual',
        });
        for (const cookie of response.headers.getSetCookie()) {
          const pair = cookie.split(';')[0];
          const at = pair.indexOf('=');
          const name = pair.slice(0, at),
            value = pair.slice(at + 1);
          if (value) jar.set(name, value);
          else jar.delete(name);
        }
        return {
          status: response.status,
          body: response.headers.get('content-type')?.includes('application/json')
            ? await response.json()
            : await response.text(),
          headers: response.headers,
        };
      },
    };
  }
  type TestClient = Pick<ReturnType<typeof client>, 'request'>;
  async function check(name: string, fn: () => Promise<void>) {
    await fn();
    assertions++;
    console.log(`PASS ${name}`);
  }
  async function register(email: string, name: string) {
    const user = client();
    const signup = await user.request('/api/auth/sign-up/email', 'POST', { email, name, password });
    assert.equal(signup.status, 202);
    const token = await mail.token(email, '/auth/verify-email');
    assert.equal(
      (await user.request(`/api/auth/verify-email?token=${encodeURIComponent(token)}`)).status,
      200,
    );
    const login = await user.request('/api/auth/sign-in/email', 'POST', { email, password });
    assert.equal(login.status, 200);
    const me = await user.request('/api/v1/me');
    assert.equal(me.status, 200);
    return { client: user, me: me.body };
  }
  async function mutate(user: TestClient, path: string, method: string, body: unknown) {
    const me = await user.request('/api/v1/me');
    assert.equal(me.status, 200);
    return user.request(path, method, body, { 'X-CSRF-Token': me.body.csrfToken });
  }
  await check('startup, migrations, readiness and unauthenticated API denial', async () => {
    const anon = client();
    assert.equal((await anon.request('/api/health/live')).status, 200);
    assert.equal((await anon.request('/api/health/ready')).status, 200);
    assert.equal((await anon.request('/api/v1/me')).status, 401);
    assert.equal((await anon.request('/api/v1/commerce/catalog')).status, 401);
    assert.equal((await anon.request('/API/v1/me')).status, 404);
    assert.equal((await anon.request('/api/v1/me/')).status, 404);
    assert.equal(
      (
        await db.$queryRaw<
          { count: bigint }[]
        >`SELECT COUNT(*)::bigint AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`
      )[0].count,
      BigInt(
        (
          await readdir(new URL('../prisma/migrations/', import.meta.url), { withFileTypes: true })
        ).filter((entry) => entry.isDirectory()).length,
      ),
    );
  });
  const alice = await register('alice@example.com', 'Alice Maker');
  const bob = await register('bob@example.com', 'Bob Buyer');
  await check(
    'wellness routes use protected API prefix, wearer session and strict settings validation',
    async () => {
      const anon = client();
      const apiRoute = `/api/v1/wellness/me/daily?date=2026-11-30&wearerRef=${bob.me.user.id}`;
      assert.equal((await anon.request(apiRoute)).status, 401);
      assert.equal((await anon.request('/wellness/me/daily')).status, 404);

      const before = await db.rateBucket.findUnique({
        where: {
          key: createHmac('sha256', config.BETTER_AUTH_SECRET)
            .update('api:127.0.0.1')
            .digest('hex'),
        },
      });
      const daily = await alice.client.request(apiRoute);
      assert.equal(daily.status, 200);
      assert.equal(daily.body.wearerRef, alice.me.user.id);
      assert.deepEqual(daily.body.provenanceSummary, []);
      assert.equal(daily.headers.get('cache-control'), 'private, no-store');
      const after = await db.rateBucket.findUniqueOrThrow({
        where: {
          key: createHmac('sha256', config.BETTER_AUTH_SECRET)
            .update('api:127.0.0.1')
            .digest('hex'),
        },
      });
      assert.ok(
        after.count > (before?.count ?? 0),
        'SecurityService.protect must increment the API bucket',
      );

      for (const [path, query] of [
        ['weekly', `?startDate=2026-11-24&userId=${bob.me.user.id}`],
        ['device', `?wearerRef=${bob.me.user.id}`],
        ['settings', `?wearerRef=${bob.me.user.id}`],
      ]) {
        const response = await alice.client.request(`/api/v1/wellness/me/${path}${query}`);
        assert.equal(response.status, 200, path);
        assert.equal(response.body.wearerRef, alice.me.user.id, path);
        if (path === 'device' || path === 'settings')
          assert.equal(response.body.provenance, 'simulated');
        assert.equal(response.headers.get('cache-control'), 'private, no-store', path);
      }
      assert.equal(
        (await bob.client.request('/api/v1/wellness/me/daily?date=2026-11-30')).status,
        200,
      );

      const original = (await alice.client.request('/api/v1/wellness/me/settings')).body;
      const invalidCsrf = await alice.client.request('/api/v1/wellness/me/settings', 'PATCH', {
        collectionEnabled: true,
      });
      assert.equal(invalidCsrf.status, 403);
      for (const value of ['false', 'true', 0, 1, null, [], {}]) {
        const rejected = await mutate(alice.client, '/api/v1/wellness/me/settings', 'PATCH', {
          collectionEnabled: value,
        });
        assert.equal(rejected.status, 400, JSON.stringify(value));
        assert.equal(rejected.body.code, 'INVALID_SETTINGS');
      }
      for (const value of [NaN, Infinity, 59_999, 14_400_001, '300000']) {
        const rejected = await mutate(alice.client, '/api/v1/wellness/me/settings', 'PATCH', {
          reminderIntervalMs: value,
        });
        assert.equal(rejected.status, 400, String(value));
      }
      assert.deepEqual((await alice.client.request('/api/v1/wellness/me/settings')).body, original);
      const noConsentChallenge = await mutate(
        alice.client,
        '/api/v1/wellness/me/devices/pairing-challenge',
        'POST',
        {},
      );
      const deniedPairing = await anon.request('/api/v1/wellness/devices/pair', 'POST', {
        challenge: noConsentChallenge.body.challenge,
      });
      assert.equal(deniedPairing.status, 403);
      assert.equal(await db.wellnessDevice.count({ where: { wearerRef: alice.me.user.id } }), 0);
      const updated = await mutate(alice.client, '/api/v1/wellness/me/settings', 'PATCH', {
        reminderIntervalMs: 60_000,
        collectionEnabled: true,
        syncEnabled: true,
        researchOptIn: false,
      });
      assert.equal(updated.status, 200);
      assert.equal(updated.body.reminderIntervalMs, 60_000);
      assert.equal(updated.body.consent.collectionEnabled, true);
      assert.equal(updated.headers.get('cache-control'), 'private, no-store');

      const challenge = await mutate(
        alice.client,
        '/api/v1/wellness/me/devices/pairing-challenge',
        'POST',
        {},
      );
      assert.equal(challenge.status, 201);
      const pairingAttempts = await Promise.all([
        anon.request('/api/v1/wellness/devices/pair', 'POST', {
          challenge: challenge.body.challenge,
        }),
        anon.request('/api/v1/wellness/devices/pair', 'POST', {
          challenge: challenge.body.challenge,
        }),
      ]);
      assert.equal(pairingAttempts.filter((result) => result.status === 201).length, 1);
      assert.ok(pairingAttempts.every((result) => [201, 401, 409].includes(result.status)));
      const paired = pairingAttempts.find((result) => result.status === 201)!;
      assert.equal(paired.status, 201);
      assert.equal(paired.body.source, 'simulated');
      const replayedPairingChallenge = await anon.request('/api/v1/wellness/devices/pair', 'POST', {
        challenge: challenge.body.challenge,
      });
      assert.equal(replayedPairingChallenge.status, 401);
      const makeCanonicalEvent = (eventId: string, deviceSeq: number, reminderId: string) => ({
        event_id: eventId,
        event_schema_version: '1.1.0',
        event_type: 'reminder_issued',
        device: {
          device_id: paired.body.deviceId,
          model: 'nasj-simulator-test',
          firmware_version: 'test-1.0',
          hardware_revision: 'synthetic',
        },
        wearer_ref_claimed: bob.me.user.id,
        provenance_claimed: 'simulated',
        occurred_at: '2026-11-30T10:00:00.000+01:00',
        device_seq: deviceSeq,
        boot_id: 'boot-integration-test-01',
        monotonic_ms: deviceSeq * 1000,
        clock_uncertainty_ms: 0,
        sync_status: null,
        event_payload: {
          reminder_id: reminderId,
          reminder_reason: 'scheduled',
          scheduled_at: '2026-11-30T10:00:00.000+01:00',
        },
      });
      const event = makeCanonicalEvent('synthetic-wellness-e2e-1', 10, 'synthetic-reminder-1');
      const unauthorizedDevicePost = await anon.request(
        '/api/v1/wellness/devices/telemetry',
        'POST',
        { deviceId: paired.body.deviceId, events: [event] },
      );
      assert.equal(unauthorizedDevicePost.status, 401);
      const deviceHeaders = { Authorization: `Bearer ${paired.body.credential}` };
      const invalidCredential = await anon.request(
        '/api/v1/wellness/devices/telemetry',
        'POST',
        { deviceId: paired.body.deviceId, events: [event] },
        { Authorization: `Bearer ${'x'.repeat(44)}` },
      );
      assert.equal(invalidCredential.status, 401);
      const raceEvent = makeCanonicalEvent('synthetic-wellness-consent-race', 9, 'race-reminder');
      let markConsentLocked!: () => void;
      let unlockConsent!: () => void;
      const consentLocked = new Promise<void>((resolve) => {
        markConsentLocked = resolve;
      });
      const consentRelease = new Promise<void>((resolve) => {
        unlockConsent = resolve;
      });
      const revocationTransaction = db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "wearerRef" FROM "WellnessConsent" WHERE "wearerRef" = ${alice.me.user.id} FOR UPDATE`;
          markConsentLocked();
          await consentRelease;
          await tx.wellnessConsent.update({
            where: { wearerRef: alice.me.user.id },
            data: { collectionEnabled: false, syncEnabled: false },
          });
          await tx.wellnessSettings.update({
            where: { wearerRef: alice.me.user.id },
            data: { collectionEnabled: false, syncEnabled: false },
          });
        },
        { timeout: 15000 },
      );
      await consentLocked;
      const racingIngestion = anon.request(
        '/api/v1/wellness/devices/telemetry',
        'POST',
        { deviceId: paired.body.deviceId, events: [raceEvent] },
        deviceHeaders,
      );
      let ingestionWaitedOnConsent = false;
      try {
        const lockDeadline = Date.now() + 5000;
        while (Date.now() < lockDeadline) {
          const [waitState] = await db.$queryRaw<{ waiting: boolean }[]>`
            SELECT EXISTS (
              SELECT 1 FROM pg_stat_activity
              WHERE pid <> pg_backend_pid()
                AND wait_event_type = 'Lock'
                AND query ILIKE '%FROM "WellnessConsent"%FOR UPDATE%'
            ) AS waiting`;
          if (waitState?.waiting) {
            ingestionWaitedOnConsent = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
      } finally {
        unlockConsent();
      }
      assert.equal(ingestionWaitedOnConsent, true, 'ingestion should serialize on the consent row');
      await revocationTransaction;
      const consentRaceResult = await racingIngestion;
      assert.ok(
        [403, 409].includes(consentRaceResult.status),
        JSON.stringify({ status: consentRaceResult.status, body: consentRaceResult.body }),
      );
      assert.equal(
        await db.wellnessEventRecord.count({
          where: { deviceId: paired.body.deviceId, eventId: raceEvent.event_id },
        }),
        0,
      );
      await mutate(alice.client, '/api/v1/wellness/me/settings', 'PATCH', {
        collectionEnabled: true,
        syncEnabled: true,
      });
      const simultaneous = await Promise.all(
        Array.from({ length: 8 }, () =>
          anon.request(
            '/api/v1/wellness/devices/telemetry',
            'POST',
            { deviceId: paired.body.deviceId, events: [event] },
            deviceHeaders,
          ),
        ),
      );
      assert.ok(simultaneous.every((result) => result.status === 201));
      assert.equal(
        simultaneous.filter((result) => result.body.accepted?.includes(event.event_id)).length,
        1,
      );
      assert.equal(
        simultaneous.filter((result) => result.body.duplicate?.includes(event.event_id)).length,
        7,
      );
      assert.equal(
        await db.wellnessEventRecord.count({
          where: { deviceId: paired.body.deviceId, eventId: event.event_id },
        }),
        1,
      );
      assert.equal(
        await db.outboxEvent.count({ where: { eventType: 'wellness.telemetry.accepted' } }),
        1,
      );
      const replay = await anon.request(
        '/api/v1/wellness/devices/telemetry',
        'POST',
        { deviceId: paired.body.deviceId, events: [event] },
        deviceHeaders,
      );
      assert.equal(replay.status, 201);
      assert.deepEqual(replay.body.duplicate, [event.event_id]);
      const conflict = await anon.request(
        '/api/v1/wellness/devices/telemetry',
        'POST',
        {
          deviceId: paired.body.deviceId,
          events: [makeCanonicalEvent(event.event_id, event.device_seq, 'conflicting-reminder')],
        },
        deviceHeaders,
      );
      assert.equal(conflict.status, 201);
      assert.deepEqual(conflict.body.quarantined, [event.event_id]);
      const conflictReplay = await anon.request(
        '/api/v1/wellness/devices/telemetry',
        'POST',
        {
          deviceId: paired.body.deviceId,
          events: [makeCanonicalEvent(event.event_id, event.device_seq, 'conflicting-reminder')],
        },
        deviceHeaders,
      );
      assert.equal(conflictReplay.status, 201);
      assert.deepEqual(conflictReplay.body.quarantined, [event.event_id]);
      assert.equal(
        await db.wellnessEventQuarantine.count({
          where: {
            deviceId: paired.body.deviceId,
            eventId: event.event_id,
            reason: 'EVENT_ID_CONFLICT',
          },
        }),
        1,
      );
      await dispatchBatch(db, 100);
      const persisted = await db.wellnessEventRecord.findUniqueOrThrow({
        where: { deviceId_eventId: { deviceId: paired.body.deviceId, eventId: event.event_id } },
      });
      assert.equal(persisted.status, 'PROCESSED');
      assert.equal(
        (persisted.payload as { server: { wearerRef: string } }).server.wearerRef,
        alice.me.user.id,
      );
      assert.equal(
        (persisted.payload as { server: { provenanceAssigned: string } }).server.provenanceAssigned,
        'simulated',
      );
      assert.equal(
        (persisted.payload as { event: { wearerRefClaimed: string } }).event.wearerRefClaimed,
        bob.me.user.id,
      );
      const monitored = (await outboxStatus(db)).wellness;
      assert.equal(monitored.provenance, 'SIMULATOR_ONLY');
      assert.equal(monitored.eventCounts.PROCESSED, 1);
      assert.equal(monitored.quarantineCounts.EVENT_ID_CONFLICT, 1);
      assert.equal(monitored.outboxCounts.DELIVERED, 1);
      assert.equal(monitored.processingDelayMs.processedEvents, 1);
      assert.equal(monitored.deviceSync.activeSimulatorDevices, 1);
      assert.equal(monitored.deviceSync.syncedWithinFiveMinutes, 1);
      assert.equal(JSON.stringify(monitored).includes(alice.me.user.id), false);
      assert.equal(JSON.stringify(monitored).includes(paired.body.deviceId), false);
      assert.equal(JSON.stringify(monitored).includes(event.event_id), false);
      const exported = await alice.client.request('/api/v1/wellness/me/export');
      assert.equal(exported.status, 200);
      assert.equal(exported.headers.get('cache-control'), 'private, no-store');
      assert.equal(exported.body.events.length, 1);
      assert.equal(JSON.stringify(exported.body).includes(paired.body.credential), false);
      const summary = await alice.client.request('/api/v1/wellness/me/daily?date=2026-11-30');
      assert.equal(summary.body.reminderCount, 1);
      assert.deepEqual(summary.body.provenanceSummary, ['simulated']);
      const reminderHistory = await alice.client.request(
        '/api/v1/wellness/me/reminders?date=2026-11-30',
      );
      assert.equal(reminderHistory.status, 200);
      assert.equal(reminderHistory.body.length, 1);
      assert.equal(reminderHistory.body[0].eventType, 'reminder_issued');
      assert.equal(
        (await bob.client.request(`/api/v1/wellness/me/daily?date=2026-11-30`)).body.reminderCount,
        0,
      );
      const rotation = await mutate(
        alice.client,
        `/api/v1/wellness/me/devices/${paired.body.deviceId}/rotate-credential`,
        'POST',
        {},
      );
      assert.equal(rotation.status, 201);
      const oldCredential = await anon.request(
        '/api/v1/wellness/devices/telemetry',
        'POST',
        { deviceId: paired.body.deviceId, events: [event] },
        deviceHeaders,
      );
      assert.equal(oldCredential.status, 401);
      const rotatedHeaders = { Authorization: `Bearer ${rotation.body.credential}` };
      const delayedEvent = makeCanonicalEvent(
        'synthetic-wellness-e2e-delayed',
        12,
        'synthetic-reminder-delayed',
      );
      const delayed = await anon.request(
        '/api/v1/wellness/devices/telemetry',
        'POST',
        { deviceId: paired.body.deviceId, events: [delayedEvent] },
        deviceHeaders,
      );
      assert.equal(delayed.status, 401);
      const acceptedDelayed = await anon.request(
        '/api/v1/wellness/devices/telemetry',
        'POST',
        { deviceId: paired.body.deviceId, events: [delayedEvent] },
        rotatedHeaders,
      );
      assert.equal(acceptedDelayed.status, 201);
      const outOfOrderEvent = makeCanonicalEvent(
        'synthetic-wellness-e2e-out-of-order',
        11,
        'synthetic-reminder-out-of-order',
      );
      const outOfOrder = await anon.request(
        '/api/v1/wellness/devices/telemetry',
        'POST',
        { deviceId: paired.body.deviceId, events: [outOfOrderEvent] },
        rotatedHeaders,
      );
      assert.equal(outOfOrder.status, 201);
      assert.deepEqual(outOfOrder.body.accepted, [outOfOrderEvent.event_id]);
      const withdrawn = await mutate(alice.client, '/api/v1/wellness/me/settings', 'PATCH', {
        collectionEnabled: false,
        syncEnabled: false,
      });
      assert.equal(withdrawn.status, 200);
      const revokedCredential = await anon.request(
        '/api/v1/wellness/devices/telemetry',
        'POST',
        { deviceId: paired.body.deviceId, events: [delayedEvent] },
        deviceHeaders,
      );
      assert.equal(revokedCredential.status, 401);
      await dispatchBatch(db, 100);
      const suppressed = await db.wellnessEventRecord.findUniqueOrThrow({
        where: {
          deviceId_eventId: { deviceId: paired.body.deviceId, eventId: delayedEvent.event_id },
        },
      });
      assert.equal(suppressed.status, 'SUPPRESSED');
      assert.equal(
        (await alice.client.request('/api/v1/wellness/me/export')).body.events.length,
        3,
      );
      await mutate(alice.client, '/api/v1/wellness/me/settings', 'PATCH', {
        collectionEnabled: true,
        syncEnabled: true,
      });
      await db.outboxEvent.updateMany({
        where: {
          targetId: suppressed.id,
          eventType: 'wellness.telemetry.accepted',
          status: 'DELIVERED',
        },
        data: { status: 'RETRY', attempts: 0, availableAt: new Date(0), deliveredAt: null },
      });
      await dispatchBatch(db, 1);
      assert.equal(
        (await db.wellnessEventRecord.findUniqueOrThrow({ where: { id: suppressed.id } })).status,
        'SUPPRESSED',
      );

      const telemetryAnon = await anon.request('/api/v1/wellness/me/telemetry', 'POST', {});
      assert.equal(telemetryAnon.status, 401);
      const telemetry = await mutate(alice.client, '/api/v1/wellness/me/telemetry', 'POST', {});
      assert.equal(telemetry.status, 503);
      assert.equal(telemetry.body.code, 'PHYSICAL_INGESTION_DISABLED');

      await db.user.update({ where: { id: alice.me.user.id }, data: { role: 'ADMIN' } });
      assert.equal(
        (await alice.client.request('/api/v1/wellness/me/daily?date=2026-11-30')).status,
        403,
      );
      const adminTelemetry = await mutate(
        alice.client,
        '/api/v1/wellness/me/telemetry',
        'POST',
        {},
      );
      assert.equal(adminTelemetry.status, 403);
      await db.user.update({ where: { id: alice.me.user.id }, data: { role: 'USER' } });
      const deletionChallenge = await mutate(
        alice.client,
        '/api/v1/wellness/me/devices/pairing-challenge',
        'POST',
        {},
      );
      const deletionPairing = await anon.request('/api/v1/wellness/devices/pair', 'POST', {
        challenge: deletionChallenge.body.challenge,
      });
      assert.equal(deletionPairing.status, 201);
      const pendingDeleteEvent = {
        ...makeCanonicalEvent('synthetic-wellness-delete-before-worker', 1, 'delete-reminder'),
        device: {
          ...makeCanonicalEvent('synthetic-wellness-delete-before-worker', 1, 'delete-reminder')
            .device,
          device_id: deletionPairing.body.deviceId,
        },
      };
      const pendingDeletePost = await anon.request(
        '/api/v1/wellness/devices/telemetry',
        'POST',
        { deviceId: deletionPairing.body.deviceId, events: [pendingDeleteEvent] },
        { Authorization: `Bearer ${deletionPairing.body.credential}` },
      );
      assert.equal(pendingDeletePost.status, 201);
      const deletion = await mutate(alice.client, '/api/v1/wellness/me/data-deletion', 'POST', {
        confirmation: 'DELETE_MY_WELLNESS_DATA',
      });
      assert.equal(deletion.status, 201);
      assert.equal(deletion.body.status, 'COMPLETE');
      const staleOutboxCount = await db.outboxEvent.count({
        where: { eventType: 'wellness.telemetry.accepted', status: { in: ['PENDING', 'RETRY'] } },
      });
      assert.ok(staleOutboxCount > 0, 'deletion test must leave a delayed outbox item');
      await dispatchBatch(db, 100);
      assert.equal(
        await db.wellnessEventRecord.count({ where: { wearerRef: alice.me.user.id } }),
        0,
      );
      assert.equal(
        await db.wellnessEventQuarantine.count({ where: { wearerRef: alice.me.user.id } }),
        0,
      );
      assert.equal(await db.wellnessSummary.count({ where: { wearerRef: alice.me.user.id } }), 0);
      assert.deepEqual((await alice.client.request('/api/v1/wellness/me/export')).body.events, []);
      assert.equal(
        (await alice.client.request('/api/v1/wellness/me/daily?date=2026-11-30')).body
          .reminderCount,
        0,
      );
    },
  );
  await check(
    'wellness routes survive production-equivalent Nginx proxy path preservation',
    async () => {
      wellnessProxy = await startWellnessProxy(Number(new URL(origin).port));
      const routed = client(wellnessProxy.baseUrl);
      assert.equal((await routed.request('/api/v1/wellness/me/daily?date=2026-11-30')).status, 401);
      assert.equal((await routed.request('/wellness/me/daily')).status, 404);
      assert.equal((await routed.request('/api/v1/commerce/catalog')).status, 401);
      const signedIn = client(wellnessProxy.baseUrl);
      assert.equal(
        (
          await signedIn.request('/api/auth/sign-in/email', 'POST', {
            email: 'alice@example.com',
            password,
          })
        ).status,
        200,
      );
      const daily = await signedIn.request('/api/v1/wellness/me/daily?date=2026-11-30');
      assert.equal(daily.status, 200);
      assert.equal(daily.headers.get('cache-control'), 'private, no-store');
    },
  );
  await check(
    'real signup, SMTP verification, login and safe cookie/session projections',
    async () => {
      assert.equal(alice.me.user.emailVerified, true);
      assert.equal(alice.me.user.role, 'USER');
      const cookie = alice.client.jar.get('nasj.session_token');
      assert.ok(cookie);
      const login = await alice.client.request('/api/auth/sign-in/email', 'POST', {
        email: 'alice@example.com',
        password,
      });
      assert.deepEqual(login.body, { ok: true });
      assert.match(login.headers.get('set-cookie') ?? '', /HttpOnly/i);
      assert.match(login.headers.get('set-cookie') ?? '', /SameSite=Lax/i);
      const raw = await db.session.findFirstOrThrow({ where: { userId: alice.me.user.id } });
      const safe = await alice.client.request('/api/auth/get-session');
      assert.equal(safe.status, 200);
      assert.equal(JSON.stringify(safe.body).includes(raw.token), false);
      assert.equal('token' in safe.body.session, false);
      const account = await db.account.findFirstOrThrow({ where: { userId: alice.me.user.id } });
      assert.notEqual(account.password, password);
      assert.ok(account.password);
    },
  );
  await check('generic registration and failed login avoid account enumeration', async () => {
    const duplicate = await client().request('/api/auth/sign-up/email', 'POST', {
      email: 'alice@example.com',
      name: 'Alice Again',
      password,
    });
    assert.equal(duplicate.status, 202);
    assert.deepEqual(duplicate.body, {
      ok: true,
      message: 'If this address can be registered, check your inbox to verify it.',
    });
    const existing = await client().request('/api/auth/sign-in/email', 'POST', {
      email: 'alice@example.com',
      password: 'not-the-right-password',
    });
    const unknown = await client().request('/api/auth/sign-in/email', 'POST', {
      email: 'missing@example.com',
      password: 'not-the-right-password',
    });
    assert.equal(existing.status, 401);
    assert.equal(unknown.status, 401);
    assert.equal(existing.body.message, unknown.body.message);
  });
  await check(
    'origin, CSRF, validation and object ownership protect profile and admin routes',
    async () => {
      assert.equal((await alice.client.request(`/api/v1/users/${bob.me.user.id}`)).status, 403);
      assert.equal((await alice.client.request('/api/v1/admin/users')).status, 403);
      assert.equal(
        (await alice.client.request('/api/v1/me', 'PATCH', { name: 'Changed' })).status,
        403,
      );
      assert.equal(
        (
          await alice.client.request(
            '/api/v1/me',
            'PATCH',
            { name: 'Changed' },
            { Origin: 'https://evil.example', 'X-CSRF-Token': alice.me.csrfToken },
          )
        ).status,
        403,
      );
      assert.equal(
        (await mutate(alice.client, '/api/v1/me', 'PATCH', { name: 'Changed', role: 'ADMIN' }))
          .status,
        400,
      );
      assert.equal(
        (
          await client().request('/api/auth/sign-up/email', 'POST', {
            name: 'Evil',
            email: 'evil@example.com',
            password,
            role: 'ADMIN',
          })
        ).status,
        400,
      );
      const updated = await mutate(alice.client, '/api/v1/me', 'PATCH', { name: 'Alice Updated' });
      assert.equal(updated.status, 200);
      assert.equal(updated.body.name, 'Alice Updated');
      assert.equal(updated.body.role, 'USER');
      assert.equal((await alice.client.request('/api/auth/list-sessions')).status, 404);
    },
  );
  await check('parser and size errors use safe envelopes and request tracing', async () => {
    const invalid = await fetch(`${origin}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { Origin: config.PUBLIC_APP_URL, 'Content-Type': 'application/json' },
      body: '{"password":"private-input"',
    });
    assert.equal(invalid.status, 400);
    const error = await invalid.json();
    assert.equal(JSON.stringify(error).includes('private-input'), false);
    assert.equal(error.requestId, invalid.headers.get('x-request-id'));
    const oversized = await fetch(`${origin}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { Origin: config.PUBLIC_APP_URL, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'x'.repeat(40000) }),
    });
    assert.equal(oversized.status, 413);
  });
  await check('sessions are ownership-bound and revocation/logout invalidate access', async () => {
    const second = client();
    assert.equal(
      (
        await second.request('/api/auth/sign-in/email', 'POST', {
          email: 'alice@example.com',
          password,
        })
      ).status,
      200,
    );
    const me = await second.request('/api/v1/me');
    const sessions = await alice.client.request('/api/v1/me/sessions');
    assert.ok(sessions.body.items.length >= 2);
    assert.equal(JSON.stringify(sessions.body).includes('token'), false);
    assert.equal(
      (await mutate(bob.client, `/api/v1/me/sessions/${me.body.session.id}`, 'DELETE', {})).status,
      404,
    );
    assert.equal(
      (await mutate(alice.client, `/api/v1/me/sessions/${me.body.session.id}`, 'DELETE', {}))
        .status,
      200,
    );
    assert.equal((await second.request('/api/v1/me')).status, 401);
    const logout = await bob.client.request('/api/auth/sign-out', 'POST');
    assert.equal(logout.status, 200);
    assert.equal((await bob.client.request('/api/v1/me')).status, 401);
    assert.equal(
      (
        await bob.client.request('/api/auth/sign-in/email', 'POST', {
          email: 'bob@example.com',
          password,
        })
      ).status,
      200,
    );
  });
  await check(
    'password recovery is generic, single-use and revokes existing sessions',
    async () => {
      const known = await client().request('/api/auth/request-password-reset', 'POST', {
        email: 'alice@example.com',
      });
      const unknown = await client().request('/api/auth/request-password-reset', 'POST', {
        email: 'absent@example.com',
      });
      assert.equal(known.status, 202);
      assert.equal(unknown.status, 202);
      assert.deepEqual(known.body, unknown.body);
      const token = await mail.token('alice@example.com', '/auth/reset-password');
      const newPassword = 'Changed-test-password-2026!';
      assert.equal(JSON.stringify(await db.verification.findMany()).includes(token), false);
      assert.equal(
        (await client().request('/api/auth/reset-password', 'POST', { token, newPassword })).status,
        200,
      );
      assert.equal((await alice.client.request('/api/v1/me')).status, 401);
      assert.equal(
        (await client().request('/api/auth/reset-password', 'POST', { token, newPassword })).status,
        400,
      );
      assert.equal(
        (
          await client().request('/api/auth/sign-in/email', 'POST', {
            email: 'alice@example.com',
            password,
          })
        ).status,
        401,
      );
      assert.equal(
        (
          await alice.client.request('/api/auth/sign-in/email', 'POST', {
            email: 'alice@example.com',
            password: newPassword,
          })
        ).status,
        200,
      );
    },
  );
  await check('expired sessions and invalid verification links are rejected', async () => {
    const session = await bob.client.request('/api/v1/me');
    await db.session.update({
      where: { id: session.body.session.id },
      data: { expiresAt: new Date(0) },
    });
    assert.equal((await bob.client.request('/api/v1/me')).status, 401);
    assert.equal((await client().request('/api/auth/verify-email?token=forged')).status, 400);
    assert.equal(
      (
        await bob.client.request('/api/auth/sign-in/email', 'POST', {
          email: 'bob@example.com',
          password,
        })
      ).status,
      200,
    );
  });
  await check('admin pagination, role changes and last-administrator race protection', async () => {
    await db.user.update({ where: { id: alice.me.user.id }, data: { role: 'ADMIN' } });
    const listed = await alice.client.request('/api/v1/admin/users?page=1&pageSize=1');
    assert.equal(listed.status, 200);
    assert.equal(listed.body.items.length, 1);
    assert.equal(listed.body.total, 2);
    assert.equal('accounts' in listed.body.items[0], false);
    assert.equal(
      (
        await mutate(alice.client, `/api/v1/admin/users/${alice.me.user.id}`, 'PATCH', {
          role: 'USER',
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await mutate(alice.client, `/api/v1/admin/users/${bob.me.user.id}`, 'PATCH', {
          role: 'ADMIN',
        })
      ).status,
      200,
    );
    assert.equal((await bob.client.request('/api/v1/me')).status, 401);
    assert.equal(
      (
        await bob.client.request('/api/auth/sign-in/email', 'POST', {
          email: 'bob@example.com',
          password,
        })
      ).status,
      200,
    );
    const a = await alice.client.request('/api/v1/me'),
      b = await bob.client.request('/api/v1/me');
    const results = await Promise.all([
      alice.client.request(
        `/api/v1/admin/users/${alice.me.user.id}`,
        'PATCH',
        { role: 'USER' },
        { 'X-CSRF-Token': a.body.csrfToken },
      ),
      bob.client.request(
        `/api/v1/admin/users/${bob.me.user.id}`,
        'PATCH',
        { role: 'USER' },
        { 'X-CSRF-Token': b.body.csrfToken },
      ),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal(
      await db.user.count({ where: { role: 'ADMIN', status: 'ACTIVE', emailVerified: true } }),
      1,
    );
  });
  await check(
    'self-deactivation ends sessions and prevents future login without deleting history',
    async () => {
      const carol = await register('carol@example.com', 'Carol Coordinator');
      assert.equal(
        (
          await mutate(carol.client, '/api/v1/me/deactivate', 'POST', {
            confirmation: 'DEACTIVATE',
          })
        ).status,
        200,
      );
      assert.equal((await carol.client.request('/api/v1/me')).status, 401);
      assert.equal(
        (
          await carol.client.request('/api/auth/sign-in/email', 'POST', {
            email: 'carol@example.com',
            password,
          })
        ).status,
        401,
      );
      assert.equal(
        (await db.user.findUniqueOrThrow({ where: { id: carol.me.user.id } })).status,
        'DISABLED',
      );
    },
  );
  await check(
    'atomic rate limits resist concurrent requests and spoofed forwarded IP headers',
    async () => {
      limited = await createApp({
        config: testConfig(database.url, mail.port, { RATE_API_MAX: 3, RATE_LOGIN_MAX: 1 }),
      });
      await limited.listen(0, '127.0.0.1');
      const requests = client(await limited.getUrl());
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, index) =>
          requests.request('/api/v1/me', 'GET', undefined, {
            'X-Forwarded-For': `203.0.113.${index + 1}`,
            'X-NASJ-Client-IP': `203.0.113.${index + 1}`,
          }),
        ),
      );
      assert.equal(results.filter((r) => r.status === 401).length, 3);
      assert.equal(results.filter((r) => r.status === 429).length, 3);
      assert.ok(Number(results.find((r) => r.status === 429)!.headers.get('retry-after')) >= 1);
      assert.equal((await requests.request('/api/health/live')).status, 200);
      assert.equal(
        (
          await requests.request('/api/auth/sign-in/email', 'POST', {
            email: 'missing-limit@example.com',
            password,
          })
        ).status,
        401,
      );
      assert.equal(
        (
          await requests.request('/api/auth/sign-in/email', 'POST', {
            email: 'missing-limit@example.com',
            password,
          })
        ).status,
        429,
      );
    },
  );
  await check(
    'explicit proxy trust resolves independent clients while ignoring private identity header spoofing',
    async () => {
      proxied = await createApp({
        config: testConfig(database.url, mail.port, {
          TRUST_PROXY: '127.0.0.1/32',
          RATE_API_MAX: 1,
        }),
      });
      await proxied.listen(0, '127.0.0.1');
      const requests = client(await proxied.getUrl());
      assert.equal(
        (
          await requests.request('/api/v1/me', 'GET', undefined, {
            'X-Forwarded-For': '203.0.113.80',
            'X-NASJ-Client-IP': '203.0.113.90',
          })
        ).status,
        401,
      );
      assert.equal(
        (
          await requests.request('/api/v1/me', 'GET', undefined, {
            'X-Forwarded-For': '203.0.113.80',
            'X-NASJ-Client-IP': '203.0.113.91',
          })
        ).status,
        429,
      );
      assert.equal(
        (
          await requests.request('/api/v1/me', 'GET', undefined, {
            'X-Forwarded-For': '203.0.113.81',
          })
        ).status,
        401,
      );
    },
  );
  await check(
    'operator bootstrap promotes only an existing verified account and revokes its sessions',
    async () => {
      const operator = await register('operator@example.com', 'Operator Account');
      const environment = Object.fromEntries(
        Object.entries(config).map(([key, value]) => [
          key,
          Array.isArray(value) ? value.join(',') : String(value ?? ''),
        ]),
      );
      const exec = promisify(execFile);
      const options = {
        cwd: fileURLToPath(new URL('../../../', import.meta.url)),
        env: { ...process.env, ...environment },
      };
      await assert.rejects(
        exec('pnpm', ['db:bootstrap-admin', '--', 'absent-operator@example.com'], options),
      );
      const result = await exec(
        'pnpm',
        ['db:bootstrap-admin', '--', 'operator@example.com'],
        options,
      );
      assert.match(result.stdout, /Administrator access granted/);
      assert.equal(
        (await db.user.findUniqueOrThrow({ where: { id: operator.me.user.id } })).role,
        'ADMIN',
      );
      assert.equal((await operator.client.request('/api/v1/me')).status, 401);
    },
  );
  if (process.env.BATCH12_FOCUSED !== '1') {
    await runOrganizationVerificationScenario({ db, register, mutate, check, mail });
    await runRoleUpgradeScenario(check);
    await runRoleScenarios({ db, register, mutate, check, mail });
    await runOrganizationScenarios({ db, register, mutate, check, mail });
    await runArtisanScenarios({ db, register, mutate, check });
    await runGovernanceScenarios({ db, register, mutate, check, mail });
    await runLifecycleScenarios({ db, client, register, mutate, check, config });
    await runMfaScenarios({ db, config, client, register, mutate, check, mail });
    await runE16Scenarios({ db, register, mutate, check, config });
    await runSecurityScenarios({ databaseUrl: database.url, smtpPort: mail.port, check });
    await check(
      'marketplace checkout serializes cart consumption and replays persisted outcomes',
      async () => {
        const email = 'market-checkout@example.com';
        await register(email, 'Marketplace Checkout Buyer');
        const otherEmail = 'checkout-other@example.com';
        await register(otherEmail, 'Other Marketplace Buyer');
        await verifyCheckoutRace(
          db,
          origin,
          { email, password },
          undefined,
          config.PUBLIC_APP_URL,
          {
            email: otherEmail,
            password,
          },
        );
      },
    );
    await runCommerceScenarios({ db, register, check, config });
    await runFinanceClosureScenarios({ db, register, check });
    await runFinancialPlanScenarios({ db, register, check });
    await runDhmadPaymentScenarios({ databaseUrl: database.url, smtpPort: mail.port, check });
    await runClosureMigrationScenarios(check);
    await runCapacityScenarios({ db, register, check });
    await runDirectoryScenarios({ db, register, check });
    await runCommercialScenarios({ db, register, check });
    await runExecutionScenarios({ db, register, check });
    await runInventoryScenarios({ db, register, check });
    await runCatalogScenarios({ db, register, check });
    await runProcurementScenarios({ db, register, check, config });
    await runProductAuthorityScenarios({ db, register, check });
    await runOrderFeedbackScenarios({ db, register, check });
    await runNotificationDeliveryScenarios({ db, register, check, config, mail });
    await runUpgradeScenario(check);
    await runCapacityUpgradeScenario(check);
    await runBatch5UpgradeScenario(check);
    await runBatch12Scenarios({ db, register, check });
    await runRestoreScenario(database, check);
    await runDemoScenarios(check);
    await runMigrationReadinessScenario(check);
    await runBatch811MigrationScenarios(check);
    await runFeedbackMigrationScenarios(check);
    await runDemoFeedbackMigrationScenarios(check);
  }
  if (process.env.BATCH12_FOCUSED === '1') await runBatch12Scenarios({ db, register, check });
  console.log(
    `Integration passed: ${assertions} scenarios against a newly created disposable PostgreSQL database and local SMTP capture.`,
  );
} finally {
  await wellnessProxy?.stop();
  await proxied?.close();
  await limited?.close();
  await app?.close();
  await mail.stop();
  await database.stop();
}
