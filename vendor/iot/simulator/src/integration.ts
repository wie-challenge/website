import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { homedir } from 'node:os';
import {
  assertCanonicalEvent,
  type CanonicalDeviceEvent,
  type SimulatorIdentity,
} from './canonical.js';
import { BUILD, DEFAULTS, LocalWearable } from './simulator.js';

export const DEFAULT_CREDENTIALS_FILE = `${homedir()}/.config/nasj/wearable-simulator.json`;
export const DEFAULT_QUEUE_FILE = `${homedir()}/.local/state/nasj/wellness-simulator-queue.json`;
export const MAX_PENDING_EVENTS = 5000;
export const MAX_QUEUE_BYTES = 5 * 1024 * 1024;
export const TELEMETRY_BATCH_SIZE = 100;
export const TELEMETRY_BATCH_MAX_BYTES = 24 * 1024;
const MAX_ATTEMPTS = 5;

export function parseBoundedIntegerSetting(
  name: string,
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value))
    throw new Error(`${name} must be an integer from ${minimum} to ${maximum}.`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new Error(`${name} must be an integer from ${minimum} to ${maximum}.`);
  }
  return parsed;
}

export interface SimulatorDeviceCredentials {
  version: 1;
  deviceId: string;
  credential: string;
  lastSequence: number;
  source: 'simulated';
}

interface QueueFile {
  version: 1;
  events: CanonicalDeviceEvent[];
}

export interface IntegrationOptions {
  baseUrl: string;
  appOrigin?: string;
  credentialsFile?: string;
  queueFile?: string;
  pairingChallenge?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface TelemetryTransferMetrics {
  batchCount: number;
  retryCount: number;
  acceptedEventCount: number;
  maxRequestDurationMs: number;
  meanRequestDurationMs: number;
}

function validatedAppOrigin(value: string | undefined): string {
  if (!value) throw new Error('Set NASJ_APP_ORIGIN to the configured application origin.');
  let origin: URL;
  try {
    origin = new URL(value);
  } catch {
    throw new Error('NASJ_APP_ORIGIN must be a bare HTTP(S) origin.');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (
    (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && loopback)) ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash ||
    value !== origin.origin
  ) {
    throw new Error('NASJ_APP_ORIGIN must be a bare origin (HTTPS, or HTTP on loopback).');
  }
  return origin.origin;
}

function urlFor(baseUrl: string, path: string): URL {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error('NASJ API base URL must be a valid absolute URL.');
  }
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.hostname.toLowerCase() === 'nasj-platform.ddns.net') {
    throw new Error('Authenticated simulator integration is disabled for the production host.');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback)) {
    throw new Error('The simulator integration requires HTTPS (HTTP is allowed only on loopback).');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('NASJ API base URL must not contain credentials, query, or fragment.');
  }
  url.pathname = `${url.pathname.replace(/\/+$/, '')}${path}`;
  return url;
}

async function atomicWrite(path: string, value: string, privateFile = false): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: privateFile ? 0o700 : 0o700 });
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temp, value, { encoding: 'utf8', flag: 'wx', mode: privateFile ? 0o600 : 0o600 });
  await rename(temp, path);
  if (process.platform !== 'win32') await chmod(path, privateFile ? 0o600 : 0o600);
}

export async function loadDeviceCredentials(
  path: string,
): Promise<SimulatorDeviceCredentials | null> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (process.platform !== 'win32') {
    const mode = (await stat(path)).mode & 0o777;
    if ((mode & 0o077) !== 0) {
      throw new Error('Device credential file must be private (mode 0600); protect it before use.');
    }
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('Device credential file is not valid JSON.');
  }
  if (
    !value ||
    typeof value !== 'object' ||
    (value as SimulatorDeviceCredentials).version !== 1 ||
    typeof (value as SimulatorDeviceCredentials).deviceId !== 'string' ||
    typeof (value as SimulatorDeviceCredentials).credential !== 'string' ||
    !Number.isSafeInteger((value as SimulatorDeviceCredentials).lastSequence) ||
    (value as SimulatorDeviceCredentials).lastSequence < 0 ||
    (value as SimulatorDeviceCredentials).source !== 'simulated'
  ) {
    throw new Error('Device credential file has an unsupported or malformed format.');
  }
  return value as SimulatorDeviceCredentials;
}

async function requestJson(
  fetchImpl: typeof fetch,
  url: URL,
  init: RequestInit,
): Promise<Record<string, unknown>> {
  const response = await fetchImpl(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    let code: unknown;
    try {
      const payload: unknown = await response.json();
      if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
        code = (payload as Record<string, unknown>).code;
      }
    } catch {
      // Error details are optional; never expose an unparsed response body.
    }
    const safeCode =
      typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? ` (${code})` : '';
    throw new Error(`NASJ request failed with HTTP ${response.status}${safeCode}.`);
  }
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new Error('NASJ request returned an invalid JSON response.');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('NASJ request returned an invalid JSON object.');
  }
  return value as Record<string, unknown>;
}

export async function provisionSimulatorDevice(
  options: IntegrationOptions,
): Promise<SimulatorDeviceCredentials> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const appOrigin = validatedAppOrigin(options.appOrigin);
  const challenge = options.pairingChallenge;
  if (!challenge) {
    throw new Error(
      'Create a pairing challenge in the authenticated wearer UI and set NASJ_PAIRING_CHALLENGE.',
    );
  }
  const paired = await requestJson(
    fetchImpl,
    urlFor(options.baseUrl, '/api/v1/wellness/devices/pair'),
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: appOrigin },
      body: JSON.stringify({ challenge }),
    },
  );
  if (
    typeof paired.deviceId !== 'string' ||
    typeof paired.credential !== 'string' ||
    paired.credential.length < 16 ||
    paired.source !== 'simulated'
  ) {
    throw new Error('Pairing response is invalid or is not a simulated-source device.');
  }
  return {
    version: 1,
    deviceId: paired.deviceId,
    credential: paired.credential,
    lastSequence: 0,
    source: 'simulated',
  };
}

function makeSyntheticEvents(
  credentials: SimulatorDeviceCredentials,
  nowMs: number,
  durationMs: number,
  intervalMs: number,
): CanonicalDeviceEvent[] {
  if (
    !Number.isSafeInteger(durationMs) ||
    durationMs < intervalMs ||
    durationMs > 2 * 60 * 60_000 ||
    !Number.isSafeInteger(intervalMs) ||
    intervalMs < 1000 ||
    intervalMs > 60_000
  ) {
    throw new RangeError('Integration scenario duration/interval is outside bounded limits.');
  }
  const totalSamples = Math.floor(durationMs / intervalMs);
  if (totalSamples + 2 > MAX_PENDING_EVENTS) {
    throw new RangeError('Integration scenario would exceed the bounded pending-event queue.');
  }
  const bootId = randomUUID();
  const identity: SimulatorIdentity = {
    deviceId: credentials.deviceId,
    model: 'nasj-wearable-sim',
    firmwareVersion: BUILD,
    hardwareRevision: 'sim-integration',
    bootId,
    wearerRefClaimed: null,
    eventIdPrefix: `evt-${bootId}`,
    initialSequence: credentials.lastSequence,
  };
  const events: CanonicalDeviceEvent[] = [];
  const model = new LocalWearable(
    { pulse: () => {}, stop: () => {} },
    { maxGapMs: intervalMs },
    { identity, eventSink: (event) => events.push(event) },
  );
  const wallStart = nowMs - durationMs;
  const activeUntil = Math.floor((durationMs * 0.95) / intervalMs) * intervalMs;
  for (let monotonicMs = 0; monotonicMs <= durationMs; monotonicMs += intervalMs) {
    const active = monotonicMs < activeUntil;
    const wallMs = wallStart + monotonicMs;
    const accelerationG = active ? ([0, 0, 1.25] as const) : ([0, 0, 1] as const);
    model.sample({ monotonicMs, wallMs, connected: true, accelerationG });
    if (monotonicMs > 0) {
      model.activityEstimate({
        wallMs,
        monotonicMs,
        windowStartMs: wallMs - intervalMs,
        windowEndMs: wallMs,
        active,
      });
    }
  }
  model.sync({
    wallMs: nowMs,
    monotonicMs: durationMs + intervalMs,
    pendingEventsCount: events.length,
    syncStatus: 'pending',
  });
  for (const event of events) assertCanonicalEvent(event);
  return events;
}

async function loadQueue(path: string): Promise<CanonicalDeviceEvent[]> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  if (Buffer.byteLength(raw, 'utf8') > MAX_QUEUE_BYTES) {
    throw new Error('Offline event queue exceeds its byte limit.');
  }
  const value = JSON.parse(raw) as QueueFile;
  if (value?.version !== 1 || !Array.isArray(value.events)) {
    throw new Error('Offline event queue has an unsupported or malformed format.');
  }
  if (value.events.length > MAX_PENDING_EVENTS)
    throw new Error('Offline event queue exceeds its event limit.');
  for (const event of value.events) assertCanonicalEvent(event);
  return value.events;
}

async function writeQueue(path: string, events: CanonicalDeviceEvent[]): Promise<void> {
  if (events.length > MAX_PENDING_EVENTS)
    throw new Error('Offline event queue is full; refusing to drop data.');
  const value = JSON.stringify({ version: 1, events } satisfies QueueFile);
  if (Buffer.byteLength(value, 'utf8') > MAX_QUEUE_BYTES) {
    throw new Error('Offline event queue is full; refusing to drop data.');
  }
  await atomicWrite(path, value);
}

function retryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

export async function sendPendingTelemetry(
  options: IntegrationOptions,
  credentials: SimulatorDeviceCredentials,
): Promise<{ acceptedEvents: number; pendingEvents: number } & TelemetryTransferMetrics> {
  const telemetryUrl = urlFor(options.baseUrl, '/api/v1/wellness/devices/telemetry');
  const appOrigin = validatedAppOrigin(options.appOrigin);
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const queueFile = options.queueFile ?? DEFAULT_QUEUE_FILE;
  const pending = await loadQueue(queueFile);
  if (pending.some((event) => event.device.device_id !== credentials.deviceId)) {
    throw new Error(
      'Offline queue contains events for a different device; refusing to rebind them.',
    );
  }
  let acceptedEvents = 0;
  let batchCount = 0;
  let retryCount = 0;
  let requestCount = 0;
  let totalRequestDurationMs = 0;
  let maxRequestDurationMs = 0;
  while (pending.length > 0) {
    const batch: CanonicalDeviceEvent[] = [];
    let requestBody = '';
    for (const event of pending.slice(0, TELEMETRY_BATCH_SIZE)) {
      const candidate = JSON.stringify({
        deviceId: credentials.deviceId,
        events: [...batch, event],
      });
      if (Buffer.byteLength(candidate, 'utf8') > TELEMETRY_BATCH_MAX_BYTES) break;
      batch.push(event);
      requestBody = candidate;
    }
    if (batch.length === 0) {
      await writeQueue(queueFile, pending);
      throw new Error(
        `A single telemetry event exceeds the ${TELEMETRY_BATCH_MAX_BYTES}-byte request limit; queue retained.`,
      );
    }
    batchCount++;
    let accepted = false;
    let lastError: unknown;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (attempt > 0) retryCount++;
      const requestStarted = performance.now();
      try {
        const response = await fetchImpl(telemetryUrl, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${credentials.credential}`,
            'content-type': 'application/json',
            origin: appOrigin,
          },
          body: requestBody,
          signal: AbortSignal.timeout(10_000),
        });
        if (response.ok) {
          accepted = true;
          break;
        }
        if (!retryableStatus(response.status)) {
          throw new Error(`NASJ telemetry rejected with HTTP ${response.status}; batch retained.`);
        }
        lastError = new Error(
          `NASJ telemetry is temporarily unavailable (HTTP ${response.status}).`,
        );
      } catch (error) {
        if (error instanceof Error && /batch retained/.test(error.message)) throw error;
        lastError = error;
      } finally {
        const durationMs = Math.max(0, performance.now() - requestStarted);
        requestCount++;
        totalRequestDurationMs += durationMs;
        maxRequestDurationMs = Math.max(maxRequestDurationMs, durationMs);
      }
      if (attempt + 1 < MAX_ATTEMPTS) await sleep(Math.min(250 * 2 ** attempt, 4000));
    }
    if (!accepted) {
      await writeQueue(queueFile, pending);
      throw new Error(
        `Could not deliver telemetry after ${MAX_ATTEMPTS} attempts; ${pending.length} events remain buffered.`,
        { cause: lastError },
      );
    }
    pending.splice(0, batch.length);
    acceptedEvents += batch.length;
    // A 2xx response is the server's post-commit acknowledgement. Only now may the batch be
    // removed from the durable queue; a lost acknowledgement safely replays stable event IDs.
    await writeQueue(queueFile, pending);
  }
  return {
    acceptedEvents,
    pendingEvents: 0,
    batchCount,
    retryCount,
    acceptedEventCount: acceptedEvents,
    maxRequestDurationMs,
    meanRequestDurationMs: requestCount === 0 ? 0 : totalRequestDurationMs / requestCount,
  };
}

export async function runAuthenticatedIntegration(
  options: IntegrationOptions & { durationMs?: number; intervalMs?: number },
): Promise<{
  deviceId: string;
  generatedEvents: number;
  acceptedEvents: number;
  pendingEvents: number;
  elapsedMs: number;
  batchCount: number;
  retryCount: number;
  acceptedEventCount: number;
  maxRequestDurationMs: number;
  meanRequestDurationMs: number;
}> {
  const startedAt = performance.now();
  const credentialsFile = options.credentialsFile ?? DEFAULT_CREDENTIALS_FILE;
  const queueFile = options.queueFile ?? DEFAULT_QUEUE_FILE;
  let credentials = await loadDeviceCredentials(credentialsFile);
  if (!credentials) {
    credentials = await provisionSimulatorDevice(options);
    await atomicWrite(credentialsFile, JSON.stringify(credentials), true);
  }
  const queued = await loadQueue(queueFile);
  if (queued.some((event) => event.device.device_id !== credentials!.deviceId)) {
    throw new Error(
      'Offline queue belongs to another device; preserve it and use the matching credential file.',
    );
  }
  const lastQueuedSequence = queued.reduce(
    (max, event) => Math.max(max, event.device_seq),
    credentials.lastSequence,
  );
  credentials = { ...credentials, lastSequence: lastQueuedSequence };
  const generated = makeSyntheticEvents(
    credentials,
    (options.now ?? Date.now)(),
    options.durationMs ?? 43 * 60_000,
    options.intervalMs ?? 1000,
  );
  if (queued.length + generated.length > MAX_PENDING_EVENTS) {
    throw new Error('Offline event queue is full; refusing to drop generated events.');
  }
  const lastSequence = generated.at(-1)?.device_seq ?? credentials.lastSequence;
  credentials = { ...credentials, lastSequence };
  // Advance sequence state before writing events. A crash can create a harmless sequence gap,
  // but cannot cause a later process to reuse numbers from events already persisted in the queue.
  await atomicWrite(credentialsFile, JSON.stringify(credentials), true);
  await writeQueue(queueFile, [...queued, ...generated]);
  const result = await sendPendingTelemetry(options, credentials);
  return {
    deviceId: credentials.deviceId,
    generatedEvents: generated.length,
    elapsedMs: Math.max(0, performance.now() - startedAt),
    ...result,
  };
}

export function describeStandaloneMode() {
  return { mode: 'standalone', provenance: 'SIMULATED', network: 'disabled' } as const;
}

export const INTEGRATION_DEFAULTS = Object.freeze({
  intervalMs: 1000,
  durationMs: 43 * 60_000,
  batchSize: TELEMETRY_BATCH_SIZE,
  maxPendingEvents: MAX_PENDING_EVENTS,
  retryAttempts: MAX_ATTEMPTS,
  activityThresholdMs: DEFAULTS.thresholdMs,
});
