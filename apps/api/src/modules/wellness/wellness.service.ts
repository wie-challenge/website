import { Injectable } from '@nestjs/common';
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

@Injectable()
export class WellnessService {
  // Isolated simulator-backed in-memory state (no commercial DB writes; physical ingestion disabled)
  private readonly settingsByWearer = new Map<string, WellnessSettings>();
  private readonly eventsByWearer = new Map<string, WellnessEvent[]>();
  private readonly physicalIngestionEnabled = false;

  private ensureSettings(wearerRef: string): WellnessSettings {
    let cur = this.settingsByWearer.get(wearerRef);
    if (!cur) {
      cur = {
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
      this.settingsByWearer.set(wearerRef, cur);
    }
    return { ...cur, consent: { ...cur.consent } };
  }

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

  getSettings(actor: Actor): WellnessSettings {
    authorizeWearerSelfAccess(actor, actor.id);
    return this.ensureSettings(actor.id);
  }

  updateSettings(actor: Actor, input: unknown): WellnessSettings {
    authorizeWearerSelfAccess(actor, actor.id);
    const parsed = wellnessSettingsPatchSchema.safeParse(input);
    if (!parsed.success) fail(400, 'INVALID_SETTINGS', 'Settings payload is invalid.');
    const patch: WellnessSettingsPatch = parsed.data;
    const cur = this.ensureSettings(actor.id);
    if (patch.reminderIntervalMs !== undefined) cur.reminderIntervalMs = patch.reminderIntervalMs;
    if (patch.restResetMs !== undefined) cur.restResetMs = patch.restResetMs;
    if (patch.cooldownMs !== undefined) cur.cooldownMs = patch.cooldownMs;
    if (patch.collectionEnabled !== undefined)
      cur.consent.collectionEnabled = patch.collectionEnabled;
    if (patch.syncEnabled !== undefined) cur.consent.syncEnabled = patch.syncEnabled;
    if (patch.researchOptIn !== undefined) cur.consent.researchOptIn = patch.researchOptIn;
    cur.syncedToPhysicalDevice = false;
    this.settingsByWearer.set(actor.id, cur);
    return { ...cur, consent: { ...cur.consent } };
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
