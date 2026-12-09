'use client';
import { useI18n } from '@/i18n/client';

import { WELLNESS_SETTINGS_LIMITS, wellnessSettingsPatchSchema } from '@nasj/contracts';
import type {
  DailyWellnessSummary,
  WeeklyWellnessSummary,
  WellnessDeviceItem,
  WellnessDeviceStatus,
  WellnessSettings,
} from '@nasj/contracts';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiFetch } from '@/lib/api';
import { Card } from '../ui/card';
import {
  formatCoveragePercent,
  formatDurationFromMs,
  getWellnessCopy,
  shiftIsoDate,
  type WellnessLocale,
} from './wellness-i18n';

const minutesRange = (limits: { min: number; max: number }) => ({
  min: Math.ceil(limits.min / 60_000),
  max: Math.floor(limits.max / 60_000),
});
const reminderMinutesRange = minutesRange(WELLNESS_SETTINGS_LIMITS.reminderIntervalMs);
const restResetMinutesRange = minutesRange(WELLNESS_SETTINGS_LIMITS.restResetMs);
const cooldownMinutesRange = minutesRange(WELLNESS_SETTINGS_LIMITS.cooldownMs);
type KumoStatus = {
  serviceAvailable: boolean;
  modelAvailable: boolean;
  modelVerified: boolean;
  modelRevision: string;
  qualificationStatus: string;
  inferenceEnabled: false;
};
const unavailableKumoStatus: KumoStatus = {
  serviceAvailable: false,
  modelAvailable: false,
  modelVerified: false,
  modelRevision: '5724bc9d0459c1cc8b114a67288925298ed380c8',
  qualificationStatus: 'research_only_not_qualified',
  inferenceEnabled: false,
};

export function WellnessDashboard({ initialDate }: { initialDate: string }) {
  // Follows the language chosen for the whole site (EN · FR · ع in the header).
  const locale: WellnessLocale = useI18n().locale;
  const [selectedDate, setSelectedDate] = useState<string>(initialDate);
  const [daily, setDaily] = useState<DailyWellnessSummary | null>(null);
  const [weekly, setWeekly] = useState<WeeklyWellnessSummary | null>(null);
  const [device, setDevice] = useState<WellnessDeviceStatus | null>(null);
  const [settings, setSettings] = useState<WellnessSettings | null>(null);
  const [kumoStatus, setKumoStatus] = useState<KumoStatus>(unavailableKumoStatus);
  const [devices, setDevices] = useState<WellnessDeviceItem[]>([]);
  const [reminderHistory, setReminderHistory] = useState<
    Array<{
      eventId: string;
      eventType:
        | 'reminder_issued'
        | 'reminder_acknowledged'
        | 'reminder_snoozed'
        | 'reminder_dismissed';
      occurredAt: string;
      reminderId: string | null;
      provenance: string;
    }>
  >([]);
  const [pairingChallenge, setPairingChallenge] = useState<string | null>(null);
  const [rotatedCredential, setRotatedCredential] = useState<{
    deviceId: string;
    credential: string;
  } | null>(null);
  const [busyAction, setBusyAction] = useState<boolean>(false);

  const [loading, setLoading] = useState<boolean>(true);
  const [unauthorized, setUnauthorized] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState<boolean>(false);
  const [savedNotice, setSavedNotice] = useState<boolean>(false);

  // Editable settings are persisted to the wearer account.
  const [reminderMinutes, setReminderMinutes] = useState<number>(45);
  const [restResetMinutes, setRestResetMinutes] = useState<number>(5);
  const [cooldownMinutes, setCooldownMinutes] = useState<number>(15);
  const [collectionEnabled, setCollectionEnabled] = useState<boolean>(false);
  const [syncEnabled, setSyncEnabled] = useState<boolean>(false);
  const [researchOptIn, setResearchOptIn] = useState<boolean>(false);

  const copy = getWellnessCopy(locale);
  const weekStartDate = shiftIsoDate(selectedDate, -6);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setUnauthorized(false);
    setErrorMessage(null);
    try {
      const [dailyRes, weeklyRes, deviceRes, settingsRes, devicesRes, remindersRes, kumoRes] =
        await Promise.all([
          apiFetch<DailyWellnessSummary>(
            `/api/v1/wellness/me/daily?date=${encodeURIComponent(selectedDate)}`,
          ),
          apiFetch<WeeklyWellnessSummary>(
            `/api/v1/wellness/me/weekly?startDate=${encodeURIComponent(weekStartDate)}`,
          ),
          apiFetch<WellnessDeviceStatus>('/api/v1/wellness/me/device'),
          apiFetch<WellnessSettings>('/api/v1/wellness/me/settings'),
          apiFetch<WellnessDeviceItem[]>('/api/v1/wellness/me/devices'),
          apiFetch<typeof reminderHistory>(
            `/api/v1/wellness/me/reminders?date=${encodeURIComponent(selectedDate)}`,
          ),
          apiFetch<KumoStatus>('/api/v1/wellness/me/kumo/status').catch(
            () => unavailableKumoStatus,
          ),
        ]);
      setDaily(dailyRes);
      setWeekly(weeklyRes);
      setDevice(deviceRes);
      setSettings(settingsRes);
      setDevices(devicesRes);
      setReminderHistory(remindersRes);
      setKumoStatus(kumoRes);
      setReminderMinutes(Math.max(5, Math.round(settingsRes.reminderIntervalMs / 60_000)));
      setRestResetMinutes(Math.max(1, Math.round(settingsRes.restResetMs / 60_000)));
      setCooldownMinutes(Math.max(1, Math.round(settingsRes.cooldownMs / 60_000)));
      setCollectionEnabled(settingsRes.consent.collectionEnabled);
      setSyncEnabled(settingsRes.consent.syncEnabled);
      setResearchOptIn(settingsRes.consent.researchOptIn);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setUnauthorized(true);
      } else {
        setErrorMessage(err instanceof Error ? err.message : copy.errorBody);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedDate, weekStartDate, copy.errorBody]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveSettings = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingSettings(true);
    setSavedNotice(false);
    setErrorMessage(null);
    try {
      const patch = wellnessSettingsPatchSchema.parse({
        reminderIntervalMs:
          Math.max(reminderMinutesRange.min, Math.min(reminderMinutesRange.max, reminderMinutes)) *
          60_000,
        restResetMs:
          Math.max(
            restResetMinutesRange.min,
            Math.min(restResetMinutesRange.max, restResetMinutes),
          ) * 60_000,
        cooldownMs:
          Math.max(cooldownMinutesRange.min, Math.min(cooldownMinutesRange.max, cooldownMinutes)) *
          60_000,
        collectionEnabled,
        syncEnabled,
        researchOptIn,
      });
      const updated = await apiFetch<WellnessSettings>('/api/v1/wellness/me/settings', {
        method: 'PATCH',
        body: patch,
      });
      setSettings(updated);
      setSavedNotice(true);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : copy.errorBody);
    } finally {
      setSavingSettings(false);
    }
  };

  const handlePairingChallenge = async () => {
    setBusyAction(true);
    setErrorMessage(null);
    try {
      const result = await apiFetch<{ challenge: string }>(
        '/api/v1/wellness/me/devices/pairing-challenge',
        { method: 'POST' },
      );
      setPairingChallenge(result.challenge);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : copy.errorBody);
    } finally {
      setBusyAction(false);
    }
  };

  const handleUnpair = async (deviceId: string) => {
    setBusyAction(true);
    setErrorMessage(null);
    try {
      await apiFetch(`/api/v1/wellness/me/devices/${encodeURIComponent(deviceId)}`, {
        method: 'DELETE',
      });
      setPairingChallenge(null);
      setRotatedCredential(null);
      await loadAll();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : copy.errorBody);
    } finally {
      setBusyAction(false);
    }
  };

  const handleRotateCredential = async (deviceId: string) => {
    setBusyAction(true);
    setErrorMessage(null);
    try {
      const result = await apiFetch<{ deviceId: string; credential: string }>(
        `/api/v1/wellness/me/devices/${encodeURIComponent(deviceId)}/rotate-credential`,
        { method: 'POST' },
      );
      setRotatedCredential(result);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : copy.errorBody);
    } finally {
      setBusyAction(false);
    }
  };

  const handleMarkLost = async (deviceId: string) => {
    setBusyAction(true);
    setErrorMessage(null);
    try {
      await apiFetch(`/api/v1/wellness/me/devices/${encodeURIComponent(deviceId)}/lost`, {
        method: 'POST',
      });
      setRotatedCredential(null);
      await loadAll();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : copy.errorBody);
    } finally {
      setBusyAction(false);
    }
  };

  const handleExport = async () => {
    setBusyAction(true);
    setErrorMessage(null);
    try {
      const payload = await apiFetch<Record<string, unknown>>('/api/v1/wellness/me/export');
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `nasj-wellness-export-${selectedDate}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : copy.errorBody);
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteData = async () => {
    if (!window.confirm(copy.deleteDataConfirmation)) return;
    setBusyAction(true);
    setErrorMessage(null);
    try {
      await apiFetch('/api/v1/wellness/me/data-deletion', {
        method: 'POST',
        body: { confirmation: 'DELETE_MY_WELLNESS_DATA' },
      });
      setPairingChallenge(null);
      await loadAll();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : copy.errorBody);
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div dir={copy.dir} lang={locale} className="space-y-6">
      <header className="flex flex-col gap-4 border-b border-black/10 pb-4 md:flex-row md:items-start md:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{copy.pageTitle}</h1>
          <p className="text-sm text-black/70">{copy.pageSubtitle}</p>
          <p className="text-xs font-medium text-emerald-800">{copy.privacyNotice}</p>
        </div>
      </header>

      {device?.connectionState === 'connected' && device.provenance === 'simulated' ? (
        <div
          role="note"
          className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
        >
          <p className="font-semibold">{copy.simulatedBannerTitle}</p>
          <p className="mt-1 text-amber-900">{copy.simulatedBannerBody}</p>
        </div>
      ) : null}

      <Card className="border-slate-300 bg-slate-50 p-5">
        <h2 className="text-base font-semibold">{copy.kumoSectionTitle}</h2>
        <p className="mt-1 text-sm text-black/70">{copy.kumoResearchNotice}</p>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs text-black/70">
          <span>
            {kumoStatus.serviceAvailable
              ? kumoStatus.modelAvailable
                ? copy.kumoModelAvailable
                : copy.kumoModelUnavailable
              : copy.kumoServiceUnavailable}
          </span>
          <span>
            {kumoStatus.modelVerified ? copy.kumoModelVerified : copy.kumoModelUnverified}
          </span>
          <span>Revision: {kumoStatus.modelRevision.slice(0, 12)}</span>
        </div>
      </Card>

      {unauthorized ? (
        <Card className="border-red-200 bg-red-50 p-6">
          <h2 className="text-lg font-semibold text-red-900">{copy.unauthorizedTitle}</h2>
          <p className="mt-1 text-sm text-red-800">{copy.unauthorizedBody}</p>
        </Card>
      ) : null}

      {errorMessage ? (
        <Card className="border-red-200 bg-red-50 p-6">
          <h2 className="text-lg font-semibold text-red-900">{copy.errorTitle}</h2>
          <p className="mt-1 text-sm text-red-800">{errorMessage}</p>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="mt-3 rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-900 hover:bg-red-100"
          >
            {copy.retryLabel}
          </button>
        </Card>
      ) : null}

      <section className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <label htmlFor="wellness-date" className="block text-xs font-medium text-black/70">
            {copy.dateLabel}
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedDate((prev) => shiftIsoDate(prev, -1))}
              className="rounded-md border border-black/20 bg-white px-3 py-1.5 text-xs font-medium hover:bg-black/5"
            >
              {copy.previousDay}
            </button>
            <input
              id="wellness-date"
              type="date"
              value={selectedDate}
              onChange={(e) => {
                if (e.target.value) setSelectedDate(e.target.value);
              }}
              className="rounded-md border border-black/20 bg-white px-3 py-1.5 text-sm"
            />
            <button
              type="button"
              onClick={() => setSelectedDate((prev) => shiftIsoDate(prev, 1))}
              className="rounded-md border border-black/20 bg-white px-3 py-1.5 text-xs font-medium hover:bg-black/5"
            >
              {copy.nextDay}
            </button>
          </div>
        </div>
      </section>

      {loading ? <Card className="p-6 text-sm text-black/70">{copy.loadingLabel}</Card> : null}

      {!loading && !unauthorized && daily ? (
        <>
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">{copy.dailySectionTitle}</h2>
              <span className="rounded-full border border-black/15 bg-black/5 px-3 py-1 text-xs font-medium">
                {copy.completenessLabels[daily.dataCompleteness]}
              </span>
            </div>
            <p className="text-xs text-black/65">
              {copy.completenessDescriptions[daily.dataCompleteness]}
            </p>

            {daily.dataCompleteness === 'insufficient_data' && daily.reminderCount === 0 ? (
              <Card className="p-5">
                <h3 className="text-sm font-semibold">{copy.emptyDayTitle}</h3>
                <p className="mt-1 text-xs text-black/70">{copy.emptyDayBody}</p>
              </Card>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Card className="p-4">
                  <p className="text-xs text-black/65">{copy.coverageLabel}</p>
                  <p className="mt-1 text-2xl font-semibold">
                    {formatCoveragePercent(daily.validSensorCoverage, copy)}
                  </p>
                  <p className="mt-1 text-xs text-black/55">
                    {copy.syncStatusLabel}: {daily.syncStatus}
                  </p>
                </Card>

                <Card className="p-4">
                  <p className="text-xs text-black/65">{copy.remindersLabel}</p>
                  <p className="mt-1 text-2xl font-semibold">{daily.reminderCount}</p>
                  <p className="mt-1 text-xs text-black/55">
                    {copy.acknowledgedLabel}: {daily.distinctAcknowledgedReminders}
                  </p>
                </Card>

                <Card className="p-4">
                  <p className="text-xs text-black/65">{copy.confirmedRestLabel}</p>
                  <p className="mt-1 text-2xl font-semibold">{daily.confirmedRestCount}</p>
                  <p className="mt-1 text-xs text-black/55">{copy.confirmedRestHint}</p>
                </Card>

                <Card className="p-4">
                  <p className="text-xs text-black/65">
                    {copy.snoozedLabel} / {copy.dismissedLabel}
                  </p>
                  <p className="mt-1 text-2xl font-semibold">
                    {daily.distinctSnoozedReminders} / {daily.dismissedCount}
                  </p>
                  <p className="mt-1 text-xs text-black/55">
                    {copy.dedupNoticeLabel}: {daily.duplicateIgnoredCount} /{' '}
                    {daily.quarantinedConflictCount}
                  </p>
                </Card>
              </div>
            )}
            <Card className="p-4">
              <h3 className="text-sm font-semibold">{copy.reminderHistoryTitle}</h3>
              {reminderHistory.length ? (
                <ol className="mt-3 space-y-2">
                  {reminderHistory.map((event) => (
                    <li
                      key={event.eventId}
                      className="flex flex-wrap items-center justify-between gap-2 border-t border-black/10 pt-2 text-sm"
                    >
                      <span>{copy.reminderEventLabels[event.eventType]}</span>
                      <time dateTime={event.occurredAt} className="text-xs text-black/65">
                        {new Intl.DateTimeFormat(locale === 'ar' ? 'ar' : locale, {
                          timeZone: 'Africa/Tunis',
                          hour: '2-digit',
                          minute: '2-digit',
                        }).format(new Date(event.occurredAt))}
                      </time>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="mt-2 text-sm text-black/65">{copy.noReminderHistory}</p>
              )}
            </Card>
          </section>

          {weekly ? (
            <section className="space-y-3">
              <div>
                <h2 className="text-lg font-semibold">{copy.weeklySectionTitle}</h2>
                <p className="text-xs text-black/65">{copy.weeklySubtitle}</p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Card className="p-4">
                  <p className="text-xs text-black/65">{copy.weeklyCoverageAvg}</p>
                  <p className="mt-1 text-xl font-semibold">
                    {formatCoveragePercent(weekly.validSensorCoverage, copy)}
                  </p>
                </Card>
                <Card className="p-4">
                  <p className="text-xs text-black/65">{copy.weeklyRemindersTotal}</p>
                  <p className="mt-1 text-xl font-semibold">{weekly.totalReminders}</p>
                </Card>
                <Card className="p-4">
                  <p className="text-xs text-black/65">{copy.weeklyConfirmedRestTotal}</p>
                  <p className="mt-1 text-xl font-semibold">{weekly.totalConfirmedRest}</p>
                </Card>
                <Card className="p-4">
                  <p className="text-xs text-black/65">{copy.weeklyDaysWithDataLabel}</p>
                  <p className="mt-1 text-xl font-semibold">{weekly.daysWithData} / 7</p>
                </Card>
              </div>

              {weekly.isPartialWeek ? (
                <p className="text-xs text-black/65">{copy.weeklyPartialNotice}</p>
              ) : null}

              <Card className="p-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
                  {weekly.dailySummaries.map((day) => (
                    <button
                      key={day.summaryDate}
                      type="button"
                      onClick={() => setSelectedDate(day.summaryDate)}
                      className={`rounded-md border p-2.5 text-start transition ${
                        day.summaryDate === selectedDate
                          ? 'border-black bg-black/5'
                          : 'border-black/10 hover:bg-black/5'
                      }`}
                    >
                      <p className="text-xs font-semibold">{day.summaryDate}</p>
                      <p className="mt-1 text-xs text-black/65">
                        {formatCoveragePercent(day.validSensorCoverage, copy)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-black/55">
                        {copy.confirmedRestLabel}: {day.confirmedRestCount}
                      </p>
                    </button>
                  ))}
                </div>
              </Card>
            </section>
          ) : null}

          <div className="grid gap-6 lg:grid-cols-2">
            {device ? (
              <Card className="space-y-3 p-5">
                <h2 className="text-lg font-semibold">{copy.deviceSectionTitle}</h2>
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-xs text-black/60">{copy.deviceConnectionLabel}</dt>
                    <dd className="font-medium">{copy.deviceStates[device.connectionState]}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-black/60">{copy.deviceProvenanceLabel}</dt>
                    <dd className="font-medium">{device.provenance}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-black/60">{copy.devicePendingEventsLabel}</dt>
                    <dd className="font-medium">{device.pendingEventsCount}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-black/60">{copy.deviceSyncLabel}</dt>
                    <dd className="font-medium">
                      {device.lastSyncAt ?? copy.coverageUnavailableLabel}
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-xs text-black/60">{copy.devicePhysicalIngestionLabel}</dt>
                    <dd className="font-medium">{copy.devicePhysicalDisabledValue}</dd>
                  </div>
                </dl>
                <div className="space-y-2 border-t border-black/10 pt-3">
                  <h3 className="text-sm font-semibold">{copy.deviceListTitle}</h3>
                  {devices.length ? (
                    devices.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-black/10 p-3 text-xs"
                      >
                        <div>
                          <p className="font-medium">
                            {item.label} ·{' '}
                            {item.source === 'SIMULATOR'
                              ? copy.simulatorSourceLabel
                              : copy.physicalSourceLabel}
                          </p>
                          <p className="text-black/60">
                            {item.status} · {copy.lastSequenceLabel}: {item.lastSequence}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {item.status === 'ACTIVE' ? (
                            <>
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() => void handleRotateCredential(item.id)}
                                className="rounded border border-black/20 px-3 py-1.5 hover:bg-black/5 disabled:opacity-50"
                              >
                                {copy.rotateCredentialLabel}
                              </button>
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() => void handleMarkLost(item.id)}
                                className="rounded border border-amber-300 px-3 py-1.5 text-amber-900 hover:bg-amber-50 disabled:opacity-50"
                              >
                                {copy.markLostLabel}
                              </button>
                              <button
                                type="button"
                                disabled={busyAction}
                                onClick={() => void handleUnpair(item.id)}
                                className="rounded border border-black/20 px-3 py-1.5 hover:bg-black/5 disabled:opacity-50"
                              >
                                {copy.unpairLabel}
                              </button>
                            </>
                          ) : null}
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="text-xs text-black/60">{copy.noDeviceLabel}</p>
                  )}
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handlePairingChallenge()}
                    className="rounded-md border border-black/20 px-3 py-2 text-xs font-medium hover:bg-black/5 disabled:opacity-50"
                  >
                    {copy.createPairingChallengeLabel}
                  </button>
                  {pairingChallenge ? (
                    <div className="rounded-md border border-black/10 bg-black/[0.02] p-3 text-xs">
                      <p>{copy.pairingChallengeHint}</p>
                      <code className="mt-2 block break-all select-all">{pairingChallenge}</code>
                    </div>
                  ) : null}
                  {rotatedCredential ? (
                    <div className="rounded-md border border-black/10 bg-black/[0.02] p-3 text-xs">
                      <p>{copy.rotatedCredentialHint}</p>
                      <code className="mt-2 block break-all select-all">
                        {rotatedCredential.credential}
                      </code>
                    </div>
                  ) : null}
                </div>
                <div className="rounded-md border border-black/10 bg-black/[0.02] p-3 text-xs text-black/70">
                  <p className="font-semibold">{copy.physicalTelemetryBlockedTitle}</p>
                  <p className="mt-1">{copy.physicalTelemetryBlockedBody}</p>
                </div>
              </Card>
            ) : null}

            {settings ? (
              <Card className="space-y-4 p-5">
                <div>
                  <h2 className="text-lg font-semibold">{copy.settingsSectionTitle}</h2>
                  <p className="mt-1 text-xs text-black/65">{copy.syncNoteText}</p>
                </div>

                <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label htmlFor="reminder-interval" className="block text-xs font-medium">
                        {copy.reminderIntervalLabel} ({copy.minutesUnit})
                      </label>
                      <input
                        id="reminder-interval"
                        type="number"
                        min={reminderMinutesRange.min}
                        max={reminderMinutesRange.max}
                        value={reminderMinutes}
                        onChange={(e) => setReminderMinutes(Number(e.target.value))}
                        className="mt-1 w-full rounded-md border border-black/20 px-2.5 py-1.5 text-sm"
                      />
                      <span className="text-[11px] text-black/55">
                        {formatDurationFromMs(settings.reminderIntervalMs, copy)}
                      </span>
                    </div>

                    <div>
                      <label htmlFor="rest-reset" className="block text-xs font-medium">
                        {copy.restResetLabel} ({copy.minutesUnit})
                      </label>
                      <input
                        id="rest-reset"
                        type="number"
                        min={restResetMinutesRange.min}
                        max={restResetMinutesRange.max}
                        value={restResetMinutes}
                        onChange={(e) => setRestResetMinutes(Number(e.target.value))}
                        className="mt-1 w-full rounded-md border border-black/20 px-2.5 py-1.5 text-sm"
                      />
                      <span className="text-[11px] text-black/55">
                        {formatDurationFromMs(settings.restResetMs, copy)}
                      </span>
                    </div>

                    <div>
                      <label htmlFor="cooldown-min" className="block text-xs font-medium">
                        {copy.cooldownLabel} ({copy.minutesUnit})
                      </label>
                      <input
                        id="cooldown-min"
                        type="number"
                        min={cooldownMinutesRange.min}
                        max={cooldownMinutesRange.max}
                        value={cooldownMinutes}
                        onChange={(e) => setCooldownMinutes(Number(e.target.value))}
                        className="mt-1 w-full rounded-md border border-black/20 px-2.5 py-1.5 text-sm"
                      />
                      <span className="text-[11px] text-black/55">
                        {formatDurationFromMs(settings.cooldownMs, copy)}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2 border-t border-black/10 pt-3">
                    <h3 className="text-sm font-semibold">{copy.consentSectionTitle}</h3>
                    <p className="text-xs text-black/65">{copy.consentSectionHint}</p>

                    <div className="rounded-md border border-black/10 bg-black/[0.02] p-2.5 text-xs">
                      <p className="font-medium">{copy.consentSummaryAccessLabel}</p>
                      <p className="text-black/60">{copy.consentSummaryAccessHint}</p>
                    </div>

                    <label className="flex items-start gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={collectionEnabled}
                        onChange={(e) => setCollectionEnabled(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        <span className="block font-medium">{copy.consentCollectionLabel}</span>
                        <span className="text-black/60">{copy.consentCollectionHint}</span>
                      </span>
                    </label>

                    <label className="flex items-start gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={syncEnabled}
                        onChange={(e) => setSyncEnabled(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        <span className="block font-medium">{copy.consentSyncLabel}</span>
                        <span className="text-black/60">{copy.consentSyncHint}</span>
                      </span>
                    </label>

                    <label className="flex items-start gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={researchOptIn}
                        onChange={(e) => setResearchOptIn(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        <span className="block font-medium">{copy.consentResearchLabel}</span>
                        <span className="text-black/60">{copy.consentResearchHint}</span>
                      </span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="submit"
                      disabled={savingSettings}
                      className="rounded-md bg-black px-4 py-2 text-xs font-medium text-white hover:bg-black/85 disabled:opacity-50"
                    >
                      {savingSettings ? copy.settingsSavingButton : copy.settingsSaveButton}
                    </button>
                    {savedNotice ? (
                      <span className="text-xs font-medium text-emerald-800">
                        {copy.settingsSavedToast}
                      </span>
                    ) : null}
                  </div>
                </form>
              </Card>
            ) : null}
          </div>

          <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
              <h2 className="text-sm font-semibold">{copy.personalDataTitle}</h2>
              <p className="mt-1 text-xs text-black/60">{copy.personalDataHint}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleExport()}
                className="rounded-md border border-black/20 px-3 py-2 text-xs font-medium hover:bg-black/5 disabled:opacity-50"
              >
                {copy.exportDataLabel}
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleDeleteData()}
                className="rounded-md border border-red-300 px-3 py-2 text-xs font-medium text-red-800 hover:bg-red-50 disabled:opacity-50"
              >
                {copy.deleteDataLabel}
              </button>
            </div>
          </Card>
        </>
      ) : null}
    </div>
  );
}
