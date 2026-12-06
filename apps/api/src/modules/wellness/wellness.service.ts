import { Inject, Injectable } from '@nestjs/common';
import {
  DEFAULT_WELLNESS_TIMEZONE,
  type DailyWellnessSummary,
  type WeeklyWellnessSummary,
  type WellnessDeviceStatus,
  type WellnessEvent,
  type WellnessSettings,
  type WellnessSettingsPatch,
  aggregateDailyWellnessSummary,
  aggregateWeeklyWellnessSummary,
  buildSimulatedWellnessScenarios,
  wellnessSettingsPatchSchema,
} from '@nasj/contracts';
import { fail } from '../../common/errors.js';
import type { Actor } from '../../common/identity.js';
import { PrismaService } from '../../database/prisma.service.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_TIMEZONES = new Set(['Africa/Tunis', 'UTC']);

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
  // Isolated simulator-backed in-memory state (no commercial DB writes; physical ingestion disabled)
  private readonly eventsByWearer = new Map<string, WellnessEvent[]>();
  private readonly physicalIngestionEnabled = false;

  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  private ensureSimulatedEvents(wearerRef: string): WellnessEvent[] {
    let evs = this.eventsByWearer.get(wearerRef);
    if (!evs) {
      evs = buildSimulatedWellnessScenarios(wearerRef);
      this.eventsByWearer.set(wearerRef, evs);
    }
    return evs;
  }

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

  getDailySummary(actor: Actor, dateStr: string, timezone?: string): DailyWellnessSummary {
    const wearerRef = actor.id;
    authorizeWearerSelfAccess(actor, wearerRef);
    const tz = this.validateDateAndTimezone(dateStr, timezone);
    const events = this.ensureSimulatedEvents(wearerRef);
    return aggregateDailyWellnessSummary({
      events,
      wearerRef,
      summaryDate: dateStr,
      timezone: tz,
    });
  }

  getWeeklySummary(actor: Actor, startDate: string, timezone?: string): WeeklyWellnessSummary {
    const wearerRef = actor.id;
    authorizeWearerSelfAccess(actor, wearerRef);
    const tz = this.validateDateAndTimezone(startDate, timezone);
    const events = this.ensureSimulatedEvents(wearerRef);
    return aggregateWeeklyWellnessSummary({
      events,
      wearerRef,
      startDate,
      numDays: 7,
      timezone: tz,
    });
  }

  getDeviceStatus(actor: Actor): WellnessDeviceStatus {
    const wearerRef = actor.id;
    authorizeWearerSelfAccess(actor, wearerRef);
    return {
      wearerRef,
      connectionState: 'demonstration_mode',
      provenance: 'simulated',
      physicalIngestionEnabled: this.physicalIngestionEnabled,
      lastSyncAt: null,
      pendingEventsCount: 0,
      note: 'Simulated demonstration mode only. Physical ESP32-S3 ingestion is disabled pending governance approval.',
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
      return tx.wellnessSettings.upsert({
        where: { wearerRef: actor.id },
        create: { wearerRef: actor.id, ...data },
        update: data,
      });
    });
    return toWellnessSettings(row);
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
