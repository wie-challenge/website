import { Inject, Injectable } from '@nestjs/common';
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import {
  DEFAULT_WELLNESS_TIMEZONE,
  type DailyWellnessSummary,
  type CanonicalAcceptedEvent,
  type WeeklyWellnessSummary,
  type WellnessDeviceStatus,
  type WellnessSettings,
  type WellnessSettingsPatch,
  wellnessSettingsPatchSchema,
  aggregateCanonicalDaily,
  aggregateCanonicalWeekly,
  aggregatableFromAccepted,
  buildAcceptedEvent,
  canonicalDailyToLegacy,
  canonicalWeeklyToLegacy,
  canonicalEventDigest,
  deviceEventFromWire,
} from '@nasj/contracts';
import type { Prisma } from '@prisma/client';
import { fail } from '../../common/errors.js';
import type { Actor } from '../../common/identity.js';
import { PrismaService } from '../../database/prisma.service.js';
import { logger } from '../../common/logging.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_TIMEZONES = new Set(['Africa/Tunis', 'UTC']);

function isSerializationFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  const code = error.code;
  if (code === 'P2034' || code === '40001') return true;
  if (code !== 'P2010' || !('meta' in error) || !error.meta || typeof error.meta !== 'object')
    return false;
  if ('code' in error.meta && error.meta.code === '40001') return true;
  if (!('driverAdapterError' in error.meta)) return false;
  const adapterError = error.meta.driverAdapterError;
  if (!adapterError || typeof adapterError !== 'object' || !('cause' in adapterError)) return false;
  const cause = adapterError.cause;
  return Boolean(
    cause && typeof cause === 'object' && 'originalCode' in cause && cause.originalCode === '40001',
  );
}

async function wellnessSerializableTransaction<T>(
  db: PrismaService,
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(operation, { isolationLevel: 'Serializable', timeout: 15000 });
    } catch (error) {
      if (!isSerializationFailure(error) || attempt >= 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 10 * (attempt + 1)));
    }
  }
}

export function authorizeWearerSelfAccess(actor: Actor | undefined, targetWearerRef: string): void {
  if (!actor) fail(401, 'UNAUTHENTICATED', 'Sign in to continue.');
  if (actor.role === 'ADMIN') {
    fail(403, 'FORBIDDEN', 'Administrative browsing of personal wellness data is forbidden.');
  }
  if (actor.id !== targetWearerRef) {
    fail(403, 'FORBIDDEN', 'Cross-wearer access to personal wellness data is forbidden.');
  }
}

function defaultWellnessSettings(wearerRef: string): WellnessSettings {
  return {
    wearerRef,
    timezone: DEFAULT_WELLNESS_TIMEZONE,
    reminderIntervalMs: 40 * 60_000,
    restResetMs: 60_000,
    cooldownMs: 5 * 60_000,
    provenance: 'simulated',
    syncedToPhysicalDevice: false,
    consent: {
      summaryAccessAllowed: true,
      collectionEnabled: false,
      syncEnabled: false,
      researchOptIn: false,
    },
  };
}

function toWellnessSettings(row: {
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
}): WellnessSettings {
  return {
    wearerRef: row.wearerRef,
    timezone: row.timezone,
    reminderIntervalMs: row.reminderIntervalMs,
    restResetMs: row.restResetMs,
    cooldownMs: row.cooldownMs,
    provenance: 'simulated',
    syncedToPhysicalDevice: row.syncedToPhysicalDevice,
    consent: {
      summaryAccessAllowed: row.summaryAccessAllowed,
      collectionEnabled: row.collectionEnabled,
      syncEnabled: row.syncEnabled,
      researchOptIn: row.researchOptIn,
    },
  };
}

@Injectable()
export class WellnessService {
  private readonly physicalIngestionEnabled = false;

  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  private validateDateAndTimezone(dateStr: string, timezone?: string): string {
    if (!DATE_RE.test(dateStr)) {
      fail(400, 'INVALID_DATE', 'Date must use YYYY-MM-DD format.');
    }
    const tz = timezone ?? DEFAULT_WELLNESS_TIMEZONE;
    if (!ALLOWED_TIMEZONES.has(tz)) {
      fail(400, 'INVALID_TIMEZONE', 'Unsupported timezone.');
    }
    return tz;
  }

  async getDailySummary(
    actor: Actor,
    dateStr: string,
    timezone?: string,
  ): Promise<DailyWellnessSummary> {
    const wearerRef = actor.id;
    authorizeWearerSelfAccess(actor, wearerRef);
    const tz = this.validateDateAndTimezone(dateStr, timezone);
    const stored = await this.db.wellnessSummary.findUnique({
      where: {
        wearerRef_summaryDate_timezone_definitionVersion: {
          wearerRef,
          summaryDate: dateStr,
          timezone: tz,
          definitionVersion: 110,
        },
      },
      select: { payload: true },
    });
    if (stored) return stored.payload as unknown as DailyWellnessSummary;
    const rows = await this.db.wellnessEventRecord.findMany({
      where: { wearerRef, status: { in: ['ACCEPTED', 'PROCESSED', 'SUPPRESSED'] } },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      take: 10000,
    });
    if (rows.length === 10000)
      fail(
        503,
        'WELLNESS_SUMMARY_REBUILD_REQUIRED',
        'The event window exceeds the synchronous summary limit.',
      );
    const events = rows.map((row) =>
      aggregatableFromAccepted(row.payload as unknown as CanonicalAcceptedEvent),
    );
    return canonicalDailyToLegacy(
      aggregateCanonicalDaily({
        events,
        wearerRef,
        summaryDate: dateStr,
        timezone: tz,
      }),
    );
  }

  async getWeeklySummary(
    actor: Actor,
    startDate: string,
    timezone?: string,
  ): Promise<WeeklyWellnessSummary> {
    const wearerRef = actor.id;
    authorizeWearerSelfAccess(actor, wearerRef);
    const tz = this.validateDateAndTimezone(startDate, timezone);
    const rows = await this.db.wellnessEventRecord.findMany({
      where: { wearerRef, status: { in: ['ACCEPTED', 'PROCESSED', 'SUPPRESSED'] } },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      take: 10000,
    });
    if (rows.length === 10000)
      fail(
        503,
        'WELLNESS_SUMMARY_REBUILD_REQUIRED',
        'The event window exceeds the synchronous summary limit.',
      );
    const events = rows.map((row) =>
      aggregatableFromAccepted(row.payload as unknown as CanonicalAcceptedEvent),
    );
    return canonicalWeeklyToLegacy(
      aggregateCanonicalWeekly({
        events,
        wearerRef,
        startDate,
        numDays: 7,
        timezone: tz,
      }),
    );
  }

  async getReminderHistory(actor: Actor, dateStr: string, timezone?: string) {
    const wearerRef = actor.id;
    authorizeWearerSelfAccess(actor, wearerRef);
    const tz = this.validateDateAndTimezone(dateStr, timezone);
    const rows = await this.db.wellnessEventRecord.findMany({
      where: { wearerRef, status: { in: ['ACCEPTED', 'PROCESSED', 'SUPPRESSED'] } },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take: 10000,
      select: { payload: true },
    });
    if (rows.length === 10000)
      fail(
        503,
        'WELLNESS_HISTORY_REBUILD_REQUIRED',
        'The event window exceeds the synchronous history limit.',
      );
    return rows
      .map(({ payload }) => aggregatableFromAccepted(payload as unknown as CanonicalAcceptedEvent))
      .filter(
        (event) =>
          event.eventType.startsWith('reminder_') &&
          localDateForTimezone(event.occurredAt, tz) === dateStr,
      )
      .slice(0, 100)
      .map(({ eventId, eventType, occurredAt, reminderId, provenance }) => ({
        eventId,
        eventType,
        occurredAt,
        reminderId,
        provenance,
      }));
  }

  async getDeviceStatus(actor: Actor): Promise<WellnessDeviceStatus> {
    const wearerRef = actor.id;
    authorizeWearerSelfAccess(actor, wearerRef);
    const device = await this.db.wellnessDevice.findFirst({
      where: { wearerRef, status: 'ACTIVE' },
      orderBy: { lastSeenAt: 'desc' },
      select: { source: true, lastSeenAt: true },
    });
    return {
      wearerRef,
      connectionState: device ? 'connected' : 'disconnected',
      provenance: device?.source === 'PHYSICAL' ? 'physical' : 'simulated',
      physicalIngestionEnabled: this.physicalIngestionEnabled,
      lastSyncAt: device?.lastSeenAt?.toISOString() ?? null,
      pendingEventsCount: 0,
      note: device
        ? 'Wearable authenticated ingestion is enabled for the paired simulator.'
        : 'No wearable is paired. Physical ESP32-S3 ingestion remains disabled.',
    };
  }

  async getSettings(actor: Actor): Promise<WellnessSettings> {
    authorizeWearerSelfAccess(actor, actor.id);
    const row = await this.db.wellnessSettings.findUnique({ where: { wearerRef: actor.id } });
    return row ? toWellnessSettings(row) : defaultWellnessSettings(actor.id);
  }

  async updateSettings(actor: Actor, input: unknown): Promise<WellnessSettings> {
    authorizeWearerSelfAccess(actor, actor.id);
    const parsed = wellnessSettingsPatchSchema.safeParse(input);
    if (!parsed.success) fail(400, 'INVALID_SETTINGS', 'Settings payload is invalid.');
    const patch: WellnessSettingsPatch = parsed.data;
    const row = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "wearerRef" FROM "WellnessConsent" WHERE "wearerRef" = ${actor.id} FOR UPDATE`;
      const existing = await tx.wellnessSettings.findUnique({ where: { wearerRef: actor.id } });
      const base = existing ? toWellnessSettings(existing) : defaultWellnessSettings(actor.id);
      const data = {
        timezone: base.timezone,
        reminderIntervalMs: patch.reminderIntervalMs ?? base.reminderIntervalMs,
        restResetMs: patch.restResetMs ?? base.restResetMs,
        cooldownMs: patch.cooldownMs ?? base.cooldownMs,
        syncedToPhysicalDevice: false,
        summaryAccessAllowed: base.consent.summaryAccessAllowed,
        collectionEnabled: patch.collectionEnabled ?? base.consent.collectionEnabled,
        syncEnabled: patch.syncEnabled ?? base.consent.syncEnabled,
        researchOptIn: patch.researchOptIn ?? base.consent.researchOptIn,
      };
      const row = await tx.wellnessSettings.upsert({
        where: { wearerRef: actor.id },
        create: { wearerRef: actor.id, ...data },
        update: data,
      });
      const consent = {
        collectionEnabled: row.collectionEnabled,
        syncEnabled: row.syncEnabled,
        researchOptIn: row.researchOptIn,
      };
      const previous = await tx.wellnessConsent.findUnique({ where: { wearerRef: actor.id } });
      const next = await tx.wellnessConsent.upsert({
        where: { wearerRef: actor.id },
        create: { wearerRef: actor.id, ...consent },
        update: consent,
      });
      if (
        !previous ||
        previous.collectionEnabled !== next.collectionEnabled ||
        previous.syncEnabled !== next.syncEnabled ||
        previous.researchOptIn !== next.researchOptIn
      ) {
        await tx.wellnessConsentHistory.create({ data: { wearerRef: actor.id, consent } });
      }
      if (!next.collectionEnabled || !next.syncEnabled) {
        await tx.wellnessDevice.updateMany({
          where: { wearerRef: actor.id, status: 'ACTIVE' },
          data: {
            status: 'REVOKED',
            revokedAt: new Date(),
            credentialVerifier: null,
            credentialSalt: null,
            credentialVersion: { increment: 1 },
          },
        });
      }
      return row;
    });
    return toWellnessSettings(row);
  }

  async createPairingChallenge(actor: Actor) {
    authorizeWearerSelfAccess(actor, actor.id);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 10 * 60_000);
    const challenge = await this.db.wellnessPairingChallenge.create({
      data: { wearerRef: actor.id, tokenHash: sha256(token), expiresAt },
      select: { id: true, expiresAt: true },
    });
    return { challengeId: challenge.id, challenge: token, expiresAt: expiresAt.toISOString() };
  }

  async pairSimulatorDevice(input: unknown) {
    if (!input || typeof input !== 'object')
      fail(400, 'INVALID_PAIRING', 'Pairing payload is invalid.');
    const body = input as Record<string, unknown>;
    if (typeof body.challenge !== 'string' || body.challenge.length > 128)
      fail(400, 'INVALID_PAIRING', 'Pairing challenge is invalid.');
    const challengeHash = sha256(body.challenge);
    const now = new Date();
    const credential = randomBytes(32).toString('base64url');
    const salt = randomBytes(16).toString('hex');
    const verifier = credentialVerifier(credential, salt);
    const device = await wellnessSerializableTransaction(this.db, async (tx) => {
      const challenge = await tx.wellnessPairingChallenge.findFirst({
        where: { tokenHash: challengeHash, usedAt: null, expiresAt: { gt: now } },
      });
      if (!challenge)
        fail(401, 'PAIRING_CHALLENGE_INVALID', 'Pairing challenge is expired or already used.');
      await tx.$queryRaw`SELECT "wearerRef" FROM "WellnessConsent" WHERE "wearerRef" = ${challenge.wearerRef} FOR UPDATE`;
      const consent = await tx.wellnessConsent.findUnique({
        where: { wearerRef: challenge.wearerRef },
      });
      if (!consent?.collectionEnabled || !consent.syncEnabled)
        fail(
          403,
          'WELLNESS_CONSENT_REQUIRED',
          'Collection and synchronization consent are required.',
        );
      const claimed = await tx.wellnessPairingChallenge.updateMany({
        where: { id: challenge.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (claimed.count !== 1)
        fail(409, 'PAIRING_CHALLENGE_USED', 'Pairing challenge was already used.');
      return tx.wellnessDevice.create({
        data: {
          wearerRef: challenge.wearerRef,
          status: 'ACTIVE',
          source: 'SIMULATOR',
          credentialVerifier: verifier,
          credentialSalt: salt,
          credentialVersion: 1,
          pairedAt: now,
        },
        select: { id: true, wearerRef: true },
      });
    });
    return { deviceId: device.id, credential, source: 'simulated' as const };
  }

  async listDevices(actor: Actor) {
    authorizeWearerSelfAccess(actor, actor.id);
    return this.db.wellnessDevice.findMany({
      where: { wearerRef: actor.id },
      select: {
        id: true,
        label: true,
        source: true,
        status: true,
        pairedAt: true,
        lastSeenAt: true,
        lastSequence: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revokeDevice(actor: Actor, deviceId: string) {
    authorizeWearerSelfAccess(actor, actor.id);
    const result = await this.db.wellnessDevice.updateMany({
      where: { id: deviceId, wearerRef: actor.id, status: { in: ['ACTIVE', 'PAIRING'] } },
      data: {
        status: 'REVOKED',
        revokedAt: new Date(),
        credentialVerifier: null,
        credentialSalt: null,
        credentialVersion: { increment: 1 },
      },
    });
    if (!result.count)
      fail(404, 'DEVICE_NOT_FOUND', 'Wearable was not found or is already revoked.');
    return { deviceId, status: 'REVOKED' as const };
  }

  async markDeviceLost(actor: Actor, deviceId: string) {
    authorizeWearerSelfAccess(actor, actor.id);
    const result = await this.db.wellnessDevice.updateMany({
      where: { id: deviceId, wearerRef: actor.id, status: 'ACTIVE' },
      data: {
        status: 'LOST',
        revokedAt: new Date(),
        credentialVerifier: null,
        credentialSalt: null,
        credentialVersion: { increment: 1 },
      },
    });
    if (!result.count)
      fail(404, 'DEVICE_NOT_FOUND', 'Wearable was not found or is already inactive.');
    return { deviceId, status: 'LOST' as const };
  }

  async rotateDeviceCredential(actor: Actor, deviceId: string) {
    authorizeWearerSelfAccess(actor, actor.id);
    const credential = randomBytes(32).toString('base64url');
    const salt = randomBytes(16).toString('hex');
    const verifier = credentialVerifier(credential, salt);
    const result = await this.db.wellnessDevice.updateMany({
      where: { id: deviceId, wearerRef: actor.id, status: 'ACTIVE' },
      data: {
        credentialVerifier: verifier,
        credentialSalt: salt,
        credentialVersion: { increment: 1 },
      },
    });
    if (!result.count) fail(404, 'DEVICE_NOT_FOUND', 'Active wearable was not found.');
    return { deviceId, credential };
  }

  async exportPersonalData(actor: Actor) {
    authorizeWearerSelfAccess(actor, actor.id);
    const [settings, consentHistory, devices, events, quarantined, summaries] = await Promise.all([
      this.db.wellnessSettings.findUnique({ where: { wearerRef: actor.id } }),
      this.db.wellnessConsentHistory.findMany({
        where: { wearerRef: actor.id },
        orderBy: { recordedAt: 'asc' },
        take: 1000,
      }),
      this.db.wellnessDevice.findMany({
        where: { wearerRef: actor.id },
        select: {
          id: true,
          label: true,
          source: true,
          status: true,
          pairedAt: true,
          lastSeenAt: true,
          revokedAt: true,
        },
        take: 100,
      }),
      this.db.wellnessEventRecord.findMany({
        where: { wearerRef: actor.id },
        orderBy: { receivedAt: 'asc' },
        take: 10001,
      }),
      this.db.wellnessEventQuarantine.findMany({
        where: { wearerRef: actor.id },
        orderBy: { receivedAt: 'asc' },
        take: 10001,
      }),
      this.db.wellnessSummary.findMany({
        where: { wearerRef: actor.id },
        orderBy: { summaryDate: 'asc' },
        take: 10000,
      }),
    ]);
    if (events.length > 10000 || quarantined.length > 10000 || summaries.length >= 10000) {
      fail(
        413,
        'WELLNESS_EXPORT_TOO_LARGE',
        'The export exceeds the synchronous limit. Contact support to arrange a scoped export.',
      );
    }
    return {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      wearerRef: actor.id,
      settings: settings ? toWellnessSettings(settings) : defaultWellnessSettings(actor.id),
      consentHistory,
      devices,
      events: events.map(
        ({
          id,
          wearerRef,
          deviceId,
          eventId,
          deviceSeq,
          payload,
          status,
          receivedAt,
          processedAt,
        }) => ({
          id,
          wearerRef,
          deviceId,
          eventId,
          deviceSeq,
          payload,
          status,
          receivedAt,
          processedAt,
        }),
      ),
      quarantined,
      summaries: summaries.map(
        ({
          id,
          wearerRef,
          summaryDate,
          timezone,
          definitionVersion,
          payload,
          sourceUpdatedAt,
          updatedAt,
        }) => ({
          id,
          wearerRef,
          summaryDate,
          timezone,
          definitionVersion,
          payload,
          sourceUpdatedAt,
          updatedAt,
        }),
      ),
    };
  }

  async deletePersonalData(actor: Actor, confirmation: unknown) {
    authorizeWearerSelfAccess(actor, actor.id);
    if (confirmation !== 'DELETE_MY_WELLNESS_DATA')
      fail(
        400,
        'CONFIRMATION_REQUIRED',
        'Explicit wellness data deletion confirmation is required.',
      );
    return wellnessSerializableTransaction(this.db, async (tx) => {
      await tx.$queryRaw`SELECT "wearerRef" FROM "WellnessConsent" WHERE "wearerRef" = ${actor.id} FOR UPDATE`;
      const consent = await tx.wellnessConsent.upsert({
        where: { wearerRef: actor.id },
        create: {
          wearerRef: actor.id,
          collectionEnabled: false,
          syncEnabled: false,
          researchOptIn: false,
        },
        update: { collectionEnabled: false, syncEnabled: false, researchOptIn: false },
      });
      const disabled = { collectionEnabled: false, syncEnabled: false, researchOptIn: false };
      if (consent.collectionEnabled || consent.syncEnabled || consent.researchOptIn) {
        await tx.wellnessConsentHistory.create({
          data: { wearerRef: actor.id, consent: disabled },
        });
      }
      await tx.wellnessSettings.updateMany({ where: { wearerRef: actor.id }, data: disabled });
      await tx.wellnessDevice.updateMany({
        where: { wearerRef: actor.id, status: { in: ['ACTIVE', 'PAIRING'] } },
        data: {
          status: 'REVOKED',
          revokedAt: new Date(),
          credentialVerifier: null,
          credentialSalt: null,
          credentialVersion: { increment: 1 },
        },
      });
      await tx.wellnessPairingChallenge.deleteMany({ where: { wearerRef: actor.id } });
      const [events, quarantine, summaries] = await Promise.all([
        tx.wellnessEventRecord.deleteMany({ where: { wearerRef: actor.id } }),
        tx.wellnessEventQuarantine.deleteMany({ where: { wearerRef: actor.id } }),
        tx.wellnessSummary.deleteMany({ where: { wearerRef: actor.id } }),
      ]);
      const devices = await tx.wellnessDevice.deleteMany({ where: { wearerRef: actor.id } });
      const request = await tx.wellnessPrivacyRequest.create({
        data: {
          wearerRef: actor.id,
          type: 'DELETE',
          status: 'COMPLETE',
          completedAt: new Date(),
          result: {
            deletedDevices: devices.count,
            deletedEvents: events.count,
            deletedQuarantinedEvents: quarantine.count,
            deletedSummaries: summaries.count,
          },
        },
        select: {
          id: true,
          type: true,
          status: true,
          requestedAt: true,
          completedAt: true,
          result: true,
        },
      });
      return request;
    });
  }

  async ingestDeviceTelemetry(authorization: string | undefined, input: unknown) {
    const requestStartedAt = performance.now();
    const match = authorization?.match(/^Bearer ([A-Za-z0-9_-]{40,80})$/);
    if (!match) fail(401, 'DEVICE_UNAUTHENTICATED', 'A valid device credential is required.');
    if (!input || typeof input !== 'object')
      fail(400, 'INVALID_TELEMETRY', 'Telemetry payload is invalid.');
    const body = input as Record<string, unknown>;
    const deviceId = typeof body.deviceId === 'string' ? body.deviceId : '';
    const rawEvents = body.events;
    if (!deviceId || !Array.isArray(rawEvents) || rawEvents.length < 1 || rawEvents.length > 100) {
      fail(400, 'INVALID_TELEMETRY', 'Telemetry must include a device id and 1 to 100 events.');
    }
    const device = await this.db.wellnessDevice.findUnique({ where: { id: deviceId } });
    if (
      device?.source !== 'SIMULATOR' ||
      device.status !== 'ACTIVE' ||
      !device.credentialSalt ||
      !device.credentialVerifier
    ) {
      fail(401, 'DEVICE_UNAUTHENTICATED', 'Device credential is invalid or revoked.');
    }
    const candidate = Buffer.from(credentialVerifier(match[1]!, device.credentialSalt), 'hex');
    const expected = Buffer.from(device.credentialVerifier, 'hex');
    if (candidate.length !== expected.length || !timingSafeEqual(candidate, expected))
      fail(401, 'DEVICE_UNAUTHENTICATED', 'Device credential is invalid or revoked.');
    const accepted: string[] = [];
    const duplicate: string[] = [];
    const quarantined: string[] = [];
    for (const raw of rawEvents) {
      let canonical: ReturnType<typeof deviceEventFromWire>;
      try {
        canonical = deviceEventFromWire(raw);
      } catch {
        fail(
          400,
          'INVALID_EVENT',
          'Telemetry event does not match the canonical wellness contract.',
        );
      }
      if (canonical.device.deviceId !== device.id)
        fail(403, 'DEVICE_ID_MISMATCH', 'Telemetry device identity does not match its credential.');
      if (canonical.provenanceClaimed !== 'simulated')
        fail(403, 'PHYSICAL_INGESTION_DISABLED', 'Physical telemetry is disabled.');
      const seq = canonical.deviceSeq;
      if (seq > 2_147_483_647)
        fail(400, 'INVALID_SEQUENCE', 'Device sequence is outside the supported range.');
      const eventId = canonical.eventId;
      const occurredAt = Date.parse(canonical.occurredAt);
      if (occurredAt > Date.now() + 5 * 60_000 || occurredAt < Date.now() - 90 * 86_400_000) {
        fail(
          400,
          'INVALID_EVENT_TIME',
          'Event time is outside the accepted 90-day offline window.',
        );
      }
      const digest = canonicalEventDigest(canonical);
      const outcome = await wellnessSerializableTransaction(this.db, async (tx) => {
        await tx.$queryRaw`SELECT "wearerRef" FROM "WellnessConsent" WHERE "wearerRef" = ${device.wearerRef} FOR UPDATE`;
        await tx.$queryRaw`SELECT "id" FROM "WellnessDevice" WHERE "id" = ${device.id} FOR UPDATE`;
        const locked = await tx.wellnessDevice.findUnique({ where: { id: device.id } });
        if (
          locked?.status !== 'ACTIVE' ||
          locked.credentialVersion !== device.credentialVersion ||
          locked.credentialVerifier !== device.credentialVerifier
        ) {
          fail(401, 'DEVICE_UNAUTHENTICATED', 'Device credential is revoked.');
        }
        const consent = await tx.wellnessConsent.findUnique({
          where: { wearerRef: device.wearerRef },
        });
        if (!consent?.collectionEnabled || !consent.syncEnabled)
          fail(
            403,
            'WELLNESS_CONSENT_REQUIRED',
            'Collection and synchronization consent are required.',
          );
        const existing = await tx.wellnessEventRecord.findUnique({
          where: { deviceId_eventId: { deviceId: device.id, eventId } },
        });
        if (existing) {
          if (existing.digest === digest) return 'duplicate' as const;
          await tx.wellnessEventQuarantine.upsert({
            where: {
              deviceId_eventId_digest_reason: {
                deviceId: device.id,
                eventId,
                digest,
                reason: 'EVENT_ID_CONFLICT',
              },
            },
            create: {
              wearerRef: device.wearerRef,
              deviceId: device.id,
              eventId,
              deviceSeq: seq,
              digest,
              payload: canonical as unknown as Prisma.InputJsonValue,
              reason: 'EVENT_ID_CONFLICT',
            },
            update: {},
          });
          return 'quarantined' as const;
        }
        const sequenceOwner = await tx.wellnessEventRecord.findUnique({
          where: { deviceId_deviceSeq: { deviceId: device.id, deviceSeq: seq } },
          select: { eventId: true, digest: true },
        });
        if (sequenceOwner) {
          await tx.wellnessEventQuarantine.upsert({
            where: {
              deviceId_eventId_digest_reason: {
                deviceId: device.id,
                eventId,
                digest,
                reason: 'SEQUENCE_CONFLICT',
              },
            },
            create: {
              wearerRef: device.wearerRef,
              deviceId: device.id,
              eventId,
              deviceSeq: seq,
              digest,
              payload: canonical as unknown as Prisma.InputJsonValue,
              reason: 'SEQUENCE_CONFLICT',
            },
            update: {},
          });
          return 'quarantined' as const;
        }
        const receivedAt = new Date();
        const acceptedEnvelope = buildAcceptedEvent({
          event: canonical,
          acceptedEventId: randomUUID(),
          receivedAt: receivedAt.toISOString(),
          acceptedAt: receivedAt.toISOString(),
          nodeId: 'nasj-api',
          wearerRef: device.wearerRef,
          provenanceAssigned: 'simulated',
          validationState: 'valid',
          source: 'simulator',
          identity: {
            wearerRefClaimed: canonical.wearerRefClaimed ?? null,
            claimVerified: false,
            verifiedBy: null,
          },
        });
        const saved = await tx.wellnessEventRecord.create({
          data: {
            wearerRef: device.wearerRef,
            deviceId: device.id,
            eventId,
            deviceSeq: seq,
            digest,
            payload: acceptedEnvelope as unknown as Prisma.InputJsonValue,
            receivedAt,
          },
        });
        const audit = await tx.auditEvent.create({
          data: {
            actorId: device.wearerRef,
            action: 'wellness.telemetry.accepted',
            targetType: 'WellnessEventRecord',
            targetId: saved.id,
            correlationId: randomUUID(),
            after: { source: 'simulated', deviceId: device.id },
          },
          select: { id: true, actorId: true, correlationId: true },
        });
        await tx.outboxEvent.create({
          data: {
            id: randomUUID(),
            auditEventId: audit.id,
            eventType: 'wellness.telemetry.accepted',
            version: 1,
            actorId: audit.actorId,
            targetType: 'WellnessEventRecord',
            targetId: saved.id,
            correlationId: audit.correlationId,
          },
        });
        await tx.wellnessDevice.update({
          where: { id: device.id },
          data: { lastSequence: Math.max(locked.lastSequence, seq), lastSeenAt: receivedAt },
        });
        return 'accepted' as const;
      });
      if (outcome === 'accepted') accepted.push(eventId);
      if (outcome === 'duplicate') duplicate.push(eventId);
      if (outcome === 'quarantined') quarantined.push(eventId);
    }
    logger.info(
      {
        requestEventCount: rawEvents.length,
        acceptedCount: accepted.length,
        duplicateCount: duplicate.length,
        quarantinedCount: quarantined.length,
        durationMs: Math.round(performance.now() - requestStartedAt),
      },
      'Wellness telemetry batch processed',
    );
    return { accepted, duplicate, quarantined, acknowledgedAt: new Date().toISOString() };
  }

  ingestPhysicalTelemetry(actor: Actor): never {
    authorizeWearerSelfAccess(actor, actor.id);
    fail(
      503,
      'PHYSICAL_INGESTION_DISABLED',
      'Physical telemetry ingestion is disabled pending governance retention approval.',
    );
  }
}

function localDateForTimezone(value: string, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}
function credentialVerifier(value: string, salt: string) {
  return scryptSync(value, salt, 32).toString('hex');
}
