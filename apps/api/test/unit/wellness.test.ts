import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  aggregateDailyWellnessSummary,
  aggregateWeeklyWellnessSummary,
  buildSimulatedWellnessScenarios,
  deduplicateWellnessEvents,
  type WellnessEvent,
} from '@nasj/contracts';
import type { Actor } from '../../src/common/identity.js';
import type { PrismaService } from '../../src/database/prisma.service.js';
import {
  authorizeWearerSelfAccess,
  WellnessService,
} from '../../src/modules/wellness/wellness.service.js';

type WellnessRow = {
  wearerRef: string;
  timezone: string;
  reminderIntervalMs: number;
  restResetMs: number;
  cooldownMs: number;
  syncedToPhysicalDevice: boolean;
  summaryAccessAllowed: boolean;
  collectionEnabled: boolean;
  syncEnabled: boolean;
  researchOptIn: boolean;
};

function makeWellnessDb(store = new Map<string, WellnessRow>()): PrismaService {
  const consents = new Map<
    string,
    { wearerRef: string; collectionEnabled: boolean; syncEnabled: boolean; researchOptIn: boolean }
  >();
  const wellnessSettings = {
    findUnique: async ({ where }: { where: { wearerRef: string } }) =>
      store.get(where.wearerRef) ?? null,
    upsert: async ({
      where,
      create,
      update,
    }: {
      where: { wearerRef: string };
      create: WellnessRow;
      update: Omit<WellnessRow, 'wearerRef'>;
    }) => {
      const existing = store.get(where.wearerRef);
      const next: WellnessRow = existing ? { ...existing, ...update } : { ...create };
      store.set(where.wearerRef, next);
      return next;
    },
  };
  const wellnessConsent = {
    findUnique: async ({ where }: { where: { wearerRef: string } }) =>
      consents.get(where.wearerRef) ?? null,
    upsert: async ({
      where,
      create,
      update,
    }: {
      where: { wearerRef: string };
      create: {
        wearerRef: string;
        collectionEnabled: boolean;
        syncEnabled: boolean;
        researchOptIn: boolean;
      };
      update: Omit<typeof create, 'wearerRef'>;
    }) => {
      const next = {
        ...(consents.get(where.wearerRef) ?? create),
        ...update,
        wearerRef: where.wearerRef,
      };
      consents.set(where.wearerRef, next);
      return next;
    },
  };
  const wellnessConsentHistory = { create: async () => ({}) };
  const wellnessDevice = { updateMany: async () => ({ count: 0 }), findFirst: async () => null };
  const txClient = {
    wellnessSettings,
    wellnessConsent,
    wellnessConsentHistory,
    wellnessDevice,
    $queryRaw: async () => [],
  };
  return {
    wellnessSettings,
    wellnessConsent,
    wellnessConsentHistory,
    wellnessDevice,
    $transaction: async <T>(fn: (tx: typeof txClient) => Promise<T>) => fn(txClient),
  } as unknown as PrismaService;
}

function makeActor(overrides: Partial<Actor> = {}): Actor {
  return {
    id: 'user-artisan-01',
    role: 'USER',
    sessionId: 'sess-01',
    ...overrides,
  } as Actor;
}

function makeEvent(overrides: Partial<WellnessEvent>): WellnessEvent {
  return {
    schemaVersion: '1.0.0',
    eventId: 'evt-1',
    wearerRef: 'wearer-a',
    deviceSeq: 1,
    eventType: 'reminder_issued',
    occurredAt: '2026-11-30T10:00:00+01:00',
    receivedAt: '2026-11-30T10:00:05+01:00',
    provenance: 'simulated',
    validationState: 'valid',
    reminderId: 'rem-1',
    ...overrides,
  };
}

test('deduplicateWellnessEvents ignores exact duplicates and quarantines conflicting eventId payloads', () => {
  const e1 = makeEvent({ eventId: 'evt-dup', reminderId: 'rem-10' });
  const e1Dup = makeEvent({ eventId: 'evt-dup', reminderId: 'rem-10' });
  const e2 = makeEvent({ eventId: 'evt-conflict', reminderId: 'rem-20' });
  const e2Conflict = makeEvent({ eventId: 'evt-conflict', reminderId: 'rem-99' });

  const result = deduplicateWellnessEvents([e1, e1Dup, e2, e2Conflict]);
  assert.equal(result.acceptedEvents.length, 1);
  assert.equal(result.acceptedEvents[0]?.eventId, 'evt-dup');
  assert.deepEqual(result.duplicateIds, ['evt-dup']);
  assert.equal(result.quarantinedConflicts.length, 1);
  assert.equal(result.quarantinedConflicts[0]?.eventId, 'evt-conflict');
});

test('aggregateDailyWellnessSummary merges overlapping sensor_availability intervals and clips to Africa/Tunis midnight', () => {
  const events: WellnessEvent[] = [
    makeEvent({
      eventId: 'cov-1',
      eventType: 'sensor_availability',
      occurredAt: '2026-11-30T23:00:00+01:00',
      intervalStartAt: '2026-11-30T22:00:00+01:00',
      intervalEndAt: '2026-12-01T01:00:00+01:00',
      coverageMs: 2 * 3600_000,
      expectedMs: 3 * 3600_000,
      syncStatus: 'synced',
    }),
    makeEvent({
      eventId: 'cov-2',
      eventType: 'sensor_availability',
      occurredAt: '2026-11-30T23:30:00+01:00',
      intervalStartAt: '2026-11-30T23:00:00+01:00',
      intervalEndAt: '2026-12-01T00:00:00+01:00',
      coverageMs: 3600_000,
      expectedMs: 3600_000,
      syncStatus: 'synced',
    }),
  ];

  const day1 = aggregateDailyWellnessSummary({
    events,
    wearerRef: 'wearer-a',
    summaryDate: '2026-11-30',
  });
  const day2 = aggregateDailyWellnessSummary({
    events,
    wearerRef: 'wearer-a',
    summaryDate: '2026-12-01',
  });

  // Overlapping intervals on 2026-11-30 must be merged, never exceeding 1.0
  assert.ok(day1.validSensorCoverage !== null);
  assert.ok(day1.validSensorCoverage > 0.5 && day1.validSensorCoverage <= 1.0);
  assert.equal(day1.dataCompleteness, 'no_reminders');

  // The interval overlaps day 2 by two hours after its midnight clipping.
  assert.equal(day2.validSensorCoverage, 0.666667);
  assert.equal(day2.dataCompleteness, 'insufficient_data');
});

test('aggregateDailyWellnessSummary distinguishes repeated reminder lifecycle events and counts confirmed_rest only on explicit rest confirmation', () => {
  const events: WellnessEvent[] = [
    makeEvent({ eventId: 'r1', eventType: 'reminder_issued', reminderId: 'rem-1' }),
    makeEvent({
      eventId: 'a1',
      eventType: 'reminder_acknowledged',
      reminderId: 'rem-1',
      occurredAt: '2026-11-30T10:01:00+01:00',
    }),
    makeEvent({
      eventId: 'a2',
      eventType: 'reminder_acknowledged',
      reminderId: 'rem-1',
      occurredAt: '2026-11-30T10:02:00+01:00',
    }),
    makeEvent({
      eventId: 's1',
      eventType: 'reminder_snoozed',
      reminderId: 'rem-1',
      occurredAt: '2026-11-30T10:03:00+01:00',
    }),
    makeEvent({
      eventId: 'd1',
      eventType: 'reminder_dismissed',
      reminderId: 'rem-1',
      occurredAt: '2026-11-30T10:04:00+01:00',
    }),
    makeEvent({
      eventId: 'c1',
      eventType: 'confirmed_rest',
      reminderId: 'rem-1',
      occurredAt: '2026-11-30T10:05:00+01:00',
    }),
  ];

  const summary = aggregateDailyWellnessSummary({
    events,
    wearerRef: 'wearer-a',
    summaryDate: '2026-11-30',
  });

  assert.equal(summary.reminderCount, 1);
  assert.equal(summary.acknowledgedCount, 2);
  assert.equal(summary.distinctAcknowledgedReminders, 1);
  assert.equal(summary.snoozedCount, 1);
  assert.equal(summary.distinctSnoozedReminders, 1);
  assert.equal(summary.dismissedCount, 1);
  assert.equal(summary.confirmedRestCount, 1);
});

test('authorizeWearerSelfAccess enforces strict wearer self-access and rejects admin, cross-wearer, and unauthenticated actors', () => {
  const wearer = makeActor({ id: 'user-artisan-01', role: 'USER' });
  const otherWearer = makeActor({ id: 'user-artisan-02', role: 'USER' });
  const admin = makeActor({ id: 'user-admin-01', role: 'ADMIN' });

  assert.doesNotThrow(() => authorizeWearerSelfAccess(wearer, 'user-artisan-01'));
  assert.throws(() => authorizeWearerSelfAccess(undefined, 'user-artisan-01'), {
    status: 401,
  });
  assert.throws(() => authorizeWearerSelfAccess(otherWearer, 'user-artisan-01'), {
    status: 403,
  });
  assert.throws(() => authorizeWearerSelfAccess(admin, 'user-admin-01'), {
    status: 403,
  });
});

test('WellnessService validates bounds, keeps syncedToPhysicalDevice false, persists across restarts, and blocks physical telemetry with 503', async () => {
  const store = new Map<string, WellnessRow>();
  const service = new WellnessService(makeWellnessDb(store));
  const actor = makeActor();

  const initial = await service.getSettings(actor);
  assert.equal(initial.syncedToPhysicalDevice, false);
  assert.equal(initial.provenance, 'simulated');
  assert.equal(initial.consent.collectionEnabled, false);

  await assert.rejects(() => service.updateSettings(actor, { reminderIntervalMs: 1000 }), {
    status: 400,
  });

  const updated = await service.updateSettings(actor, {
    reminderIntervalMs: 300_000, // 5 min minimum
    restResetMs: 1_800_000, // 30 min within bounds
    researchOptIn: true,
  });
  assert.equal(updated.reminderIntervalMs, 300_000);
  assert.equal(updated.restResetMs, 1_800_000);
  assert.equal(updated.consent.researchOptIn, true);
  assert.equal(updated.consent.collectionEnabled, false);
  assert.equal(updated.syncedToPhysicalDevice, false);

  // Simulate process restart with a fresh WellnessService backed by the same DB store
  const restarted = new WellnessService(makeWellnessDb(store));
  const reloaded = await restarted.getSettings(actor);
  assert.deepEqual(reloaded, updated);

  const device = await service.getDeviceStatus(actor);
  assert.equal(device.physicalIngestionEnabled, false);
  assert.equal(device.provenance, 'simulated');

  assert.throws(() => service.ingestPhysicalTelemetry(actor), {
    status: 503,
  });
  assert.throws(
    () => service.ingestPhysicalTelemetry(makeActor({ id: 'user-admin-01', role: 'ADMIN' })),
    { status: 403 },
  );

  const weekly = aggregateWeeklyWellnessSummary({
    events: buildSimulatedWellnessScenarios(actor.id),
    wearerRef: actor.id,
    startDate: '2026-11-24',
  });
  assert.equal(weekly.dailySummaries.length, 7);
});

test('WellnessService rejects malformed consent and numeric settings without mutating persisted state', async () => {
  const store = new Map<string, WellnessRow>();
  const service = new WellnessService(makeWellnessDb(store));
  const actor = makeActor();
  const before = await service.getSettings(actor);
  const malformed = ['false', 'true', 0, 1, null, [], {}];

  for (const key of ['collectionEnabled', 'syncEnabled', 'researchOptIn'] as const) {
    for (const value of malformed) {
      await assert.rejects(service.updateSettings(actor, { [key]: value }), { status: 400 });
    }
  }

  for (const value of [
    '60000',
    null,
    [],
    {},
    60_000.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    59_999,
    14_400_001,
  ]) {
    await assert.rejects(service.updateSettings(actor, { reminderIntervalMs: value }), {
      status: 400,
    });
  }

  assert.deepEqual(await service.getSettings(actor), before);
});

test('TypeScript summary aggregation matches Python Phase 5A reference implementation semantics when ai-backend venv is present', () => {
  const pythonBin = resolve(process.cwd(), '../../../ai-backend/.venv/bin/python');
  const aiBackendSrc = resolve(process.cwd(), '../../../ai-backend/src');
  if (!existsSync(pythonBin) || !existsSync(aiBackendSrc)) {
    return;
  }

  const events: WellnessEvent[] = [
    makeEvent({
      eventId: 'py-ts-1',
      wearerRef: 'wearer-parity',
      eventType: 'reminder_issued',
      occurredAt: '2026-11-30T09:00:00+01:00',
      reminderId: 'rem-p1',
    }),
    makeEvent({
      eventId: 'py-ts-2',
      wearerRef: 'wearer-parity',
      eventType: 'confirmed_rest',
      occurredAt: '2026-11-30T09:10:00+01:00',
      reminderId: 'rem-p1',
    }),
    makeEvent({
      eventId: 'py-ts-3',
      wearerRef: 'wearer-parity',
      eventType: 'sensor_availability',
      occurredAt: '2026-11-30T12:00:00+01:00',
      coverageMs: 4 * 3600_000,
      expectedMs: 4 * 3600_000,
      syncStatus: 'synced',
    }),
  ];

  const tsSummary = aggregateDailyWellnessSummary({
    events,
    wearerRef: 'wearer-parity',
    summaryDate: '2026-11-30',
  });

  const pyEvents = events.map((e) => ({
    event_id: e.eventId,
    schema_version: e.schemaVersion,
    wearer_ref: e.wearerRef,
    occurred_at: e.occurredAt,
    received_at: e.receivedAt,
    device_seq: e.deviceSeq,
    event_type: e.eventType,
    reminder_id: e.reminderId,
    provenance: e.provenance,
    validation_state: e.validationState,
    coverage_ms: e.coverageMs,
    expected_ms: e.expectedMs,
    sync_status: e.syncStatus,
  }));

  const pyScript = `
import json, sys
from datetime import date
from nasj_ai.wellness.summaries.events import WellnessEvent
from nasj_ai.wellness.summaries.aggregation import aggregate_daily_summary
raw = json.loads(sys.argv[1])
evts = [WellnessEvent.model_validate(e) for e in raw]
res = aggregate_daily_summary(events=evts, wearer_ref="wearer-parity", summary_date=date(2026, 11, 30))
print(res.model_dump_json())
`;
  const pyOut = execFileSync(pythonBin, ['-c', pyScript, JSON.stringify(pyEvents)], {
    env: { ...process.env, PYTHONPATH: aiBackendSrc },
    encoding: 'utf8',
  });
  const pySummary = JSON.parse(pyOut) as {
    reminder_count: number;
    confirmed_rest_count: number;
    data_completeness: string;
    valid_sensor_coverage: number | null;
  };

  assert.equal(tsSummary.reminderCount, pySummary.reminder_count);
  assert.equal(tsSummary.confirmedRestCount, pySummary.confirmed_rest_count);
  assert.equal(tsSummary.dataCompleteness, pySummary.data_completeness);
  assert.ok(
    tsSummary.validSensorCoverage !== null &&
      pySummary.valid_sensor_coverage !== null &&
      Math.abs(tsSummary.validSensorCoverage - pySummary.valid_sensor_coverage) < 1e-6,
  );
});
