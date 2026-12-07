/**
 * Canonical wellness device events for the local simulator (contract release 1.1.0).
 *
 * The simulator is a *producer*: it emits the same snake_case wire shape the website and AI
 * backend validate. There is no JSON Schema engine here — the host tests check the shape and
 * the committed cross-language digest fixtures instead. No network, credential or physical
 * device code is involved.
 */

import { createHash } from 'node:crypto';

export const CANONICAL_CONTRACT_RELEASE = '1.1.0';
export const CANONICAL_EVENT_SCHEMA_VERSION = '1.1.0';
export const CANONICAL_ALGORITHM_VERSION = 'wellness-aggregation/1.1.0';
export const CANONICAL_DIGEST_ALGORITHM = 'jcs-sha256';
export const CANONICAL_DEFAULT_TIMEZONE = 'Africa/Tunis';

export type CanonicalProvenance = 'physical' | 'simulated' | 'research';
export type CanonicalEventType =
  | 'reminder_issued'
  | 'reminder_acknowledged'
  | 'reminder_snoozed'
  | 'reminder_dismissed'
  | 'confirmed_rest'
  | 'sensor_availability'
  | 'activity_estimate'
  | 'device_sync';

export interface CanonicalDevice {
  device_id: string;
  model: string;
  firmware_version: string;
  hardware_revision?: string;
}

export interface CanonicalDeviceEvent {
  event_id: string;
  event_schema_version: typeof CANONICAL_EVENT_SCHEMA_VERSION;
  event_type: CanonicalEventType;
  device: CanonicalDevice;
  wearer_ref_claimed: string | null;
  provenance_claimed: CanonicalProvenance;
  occurred_at: string;
  received_at?: string;
  device_seq: number;
  boot_id: string;
  monotonic_ms: number;
  clock_uncertainty_ms?: number | null;
  sync_status: 'synced' | 'pending' | 'partial' | 'offline' | null;
  event_payload: Record<string, unknown>;
  extensions?: Record<string, unknown>;
}

export interface SimulatorIdentity {
  deviceId: string;
  model: string;
  firmwareVersion: string;
  hardwareRevision?: string;
  bootId: string;
  wearerRefClaimed: string | null;
  /** Optional per-install prefix for globally unique, retry-stable event IDs. */
  eventIdPrefix?: string;
  /** Resume sequence numbers when an integration client has a durable queue. */
  initialSequence?: number;
}

export interface ReminderDetail {
  wallMs: number;
  monotonicMs: number;
  durationMs: number;
}

const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const IDENTIFIER_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** Format an instant with the IANA Africa/Tunis offset and millisecond precision. */
export function tunisTimestamp(wallMs: number): string {
  const instant = new Date(wallMs);
  if (Number.isNaN(instant.getTime())) throw new RangeError('invalid wall clock timestamp');
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CANONICAL_DEFAULT_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
  const offset = new Intl.DateTimeFormat('en', {
    timeZone: CANONICAL_DEFAULT_TIMEZONE,
    timeZoneName: 'longOffset',
  })
    .formatToParts(instant)
    .find((entry) => entry.type === 'timeZoneName')?.value;
  if (!offset || !/^GMT[+-]\d{2}:\d{2}$/.test(offset)) {
    throw new Error(`could not determine ${CANONICAL_DEFAULT_TIMEZONE} offset`);
  }
  const local = `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}:${part('second')}`;
  return `${local}.${String(instant.getUTCMilliseconds()).padStart(3, '0')}${offset.slice(3)}`;
}

export function isCanonicalIdentifier(value: unknown): value is string {
  return typeof value === 'string' && IDENTIFIER_RE.test(value);
}

export function isCanonicalTimestamp(value: unknown): value is string {
  return typeof value === 'string' && TIMESTAMP_RE.test(value) && !Number.isNaN(Date.parse(value));
}

/** JCS serializer for the wire value domain (null, boolean, string, safe integer, array, object). */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('JCS does not permit non-finite numbers');
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
      throw new TypeError('JCS wellness digest does not permit integers outside the safe range');
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const members: string[] = [];
    for (const key of Object.keys(record).sort()) {
      const member = record[key];
      if (member === undefined) continue;
      members.push(`${JSON.stringify(key)}:${canonicalJson(member)}`);
    }
    return `{${members.join(',')}}`;
  }
  throw new TypeError(`JCS cannot serialize ${typeof value}`);
}

/** Digest scope is the wire event without transport-only `received_at`. */
export function canonicalEventDigest(event: CanonicalDeviceEvent): string {
  const scope: Record<string, unknown> = { ...event };
  delete scope.received_at;
  return createHash('sha256').update(canonicalJson(scope), 'utf8').digest('hex');
}

/** Structural checks the producer can make without a schema engine. */
export function assertCanonicalEvent(event: CanonicalDeviceEvent): void {
  if (event.event_schema_version !== CANONICAL_EVENT_SCHEMA_VERSION) {
    throw new Error(`unsupported event_schema_version: ${event.event_schema_version}`);
  }
  if (!isCanonicalIdentifier(event.event_id)) throw new Error('invalid event_id');
  if (!isCanonicalIdentifier(event.device.device_id)) throw new Error('invalid device_id');
  if (!event.device.model || !event.device.firmware_version) {
    throw new Error('device model and firmware_version are required');
  }
  if (!isCanonicalTimestamp(event.occurred_at)) throw new Error('invalid occurred_at');
  if (!Number.isSafeInteger(event.device_seq) || event.device_seq < 0) {
    throw new Error('invalid device_seq');
  }
  if (!Number.isSafeInteger(event.monotonic_ms) || event.monotonic_ms < 0) {
    throw new Error('invalid monotonic_ms');
  }
  if (event.provenance_claimed === 'physical' && event.event_type === 'activity_estimate') {
    throw new Error('activity_estimate is disabled for physical provenance');
  }
}

export interface SimulatorEventFactory {
  reminderIssued(detail: ReminderDetail): CanonicalDeviceEvent;
  sensorAvailability(input: {
    wallMs: number;
    monotonicMs: number;
    intervalStartMs: number;
    intervalEndMs: number;
    coveredMs: number;
    expectedMs: number;
    missingIntervals: number;
    sampleRateHz: number;
    sensorStatus?: 'ok' | 'unavailable' | 'fault' | 'uninitialized';
    signalQuality?: 'good' | 'degraded' | 'poor' | 'unknown';
  }): CanonicalDeviceEvent;
  activityEstimate(input: {
    wallMs: number;
    monotonicMs: number;
    windowStartMs: number;
    windowEndMs: number;
    label: 'walking' | 'manual_work_proxy' | 'stationary_proxy' | 'other';
    modelVersion: string;
    confidenceBp: number;
  }): CanonicalDeviceEvent;
  deviceSync(input: {
    wallMs: number;
    monotonicMs: number;
    pendingEventsCount: number;
    syncStatus: 'synced' | 'pending' | 'partial' | 'offline';
  }): CanonicalDeviceEvent;
}

export function createSimulatorEventFactory(identity: SimulatorIdentity): SimulatorEventFactory {
  let sequence = identity.initialSequence ?? 0;
  const next = () => {
    sequence += 1;
    return sequence;
  };
  const envelope = (
    eventType: CanonicalEventType,
    wallMs: number,
    monotonicMs: number,
    eventPayload: Record<string, unknown>,
    sequenceValue: number,
  ): CanonicalDeviceEvent => ({
    event_id: `${identity.eventIdPrefix ?? 'evt-sim'}-${String(sequenceValue).padStart(6, '0')}`,
    event_schema_version: CANONICAL_EVENT_SCHEMA_VERSION,
    event_type: eventType,
    device: {
      device_id: identity.deviceId,
      model: identity.model,
      firmware_version: identity.firmwareVersion,
      ...(identity.hardwareRevision ? { hardware_revision: identity.hardwareRevision } : {}),
    },
    wearer_ref_claimed: identity.wearerRefClaimed,
    provenance_claimed: 'simulated',
    occurred_at: tunisTimestamp(wallMs),
    device_seq: sequenceValue,
    boot_id: identity.bootId,
    monotonic_ms: monotonicMs,
    sync_status: 'synced',
    event_payload: eventPayload,
  });

  return {
    reminderIssued(detail) {
      const value = next();
      const at = tunisTimestamp(detail.wallMs);
      const event = envelope(
        'reminder_issued',
        detail.wallMs,
        detail.monotonicMs,
        {
          reminder_id: `rem-sim-${String(value).padStart(6, '0')}`,
          reminder_reason: 'inactivity',
          scheduled_at: at,
        },
        value,
      );
      assertCanonicalEvent(event);
      return event;
    },
    sensorAvailability(input) {
      const value = next();
      const event = envelope(
        'sensor_availability',
        input.wallMs,
        input.monotonicMs,
        {
          sensor_status: input.sensorStatus ?? 'ok',
          signal_quality:
            input.signalQuality ?? (input.missingIntervals === 0 ? 'good' : 'degraded'),
          interval_start_at: tunisTimestamp(input.intervalStartMs),
          interval_end_at: tunisTimestamp(input.intervalEndMs),
          covered_ms: input.coveredMs,
          expected_ms: input.expectedMs,
          missing_intervals: input.missingIntervals,
          sample_rate_hz: input.sampleRateHz,
          sample_rate_unit: 'hz',
        },
        value,
      );
      if (input.coveredMs > input.expectedMs) throw new Error('covered_ms exceeds expected_ms');
      assertCanonicalEvent(event);
      return event;
    },
    activityEstimate(input) {
      const value = next();
      const event = envelope(
        'activity_estimate',
        input.wallMs,
        input.monotonicMs,
        {
          label: input.label,
          model_version: input.modelVersion,
          window_start_at: tunisTimestamp(input.windowStartMs),
          window_end_at: tunisTimestamp(input.windowEndMs),
          confidence_bp: input.confidenceBp,
          sensors_used: ['accelerometer', 'gyroscope'],
        },
        value,
      );
      if (
        !Number.isSafeInteger(input.confidenceBp) ||
        input.confidenceBp < 0 ||
        input.confidenceBp > 10000
      ) {
        throw new Error('confidence_bp must be an integer in 0..10000');
      }
      assertCanonicalEvent(event);
      return event;
    },
    deviceSync(input) {
      const value = next();
      const event = envelope(
        'device_sync',
        input.wallMs,
        input.monotonicMs,
        {
          sync_status: input.syncStatus,
          pending_events_count: input.pendingEventsCount,
          last_sync_at: tunisTimestamp(input.wallMs),
        },
        value,
      );
      assertCanonicalEvent(event);
      return event;
    },
  };
}
