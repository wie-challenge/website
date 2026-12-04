'use client';

import { WELLNESS_SETTINGS_LIMITS, wellnessSettingsPatchSchema } from '@nasj/contracts';
import type {
  DailyWellnessSummary,
  WeeklyWellnessSummary,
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

const DEFAULT_DEMO_DATE = '2026-11-30';
const MINUTES_PER_MILLISECOND = 1 / 60_000;
const reminderMinutesRange = {
  min: Math.ceil(WELLNESS_SETTINGS_LIMITS.reminderIntervalMs.min * MINUTES_PER_MILLISECOND),
  max: Math.floor(WELLNESS_SETTINGS_LIMITS.reminderIntervalMs.max * MINUTES_PER_MILLISECOND),
};
const restResetMinutesRange = {
  min: Math.ceil(WELLNESS_SETTINGS_LIMITS.restResetMs.min * MINUTES_PER_MILLISECOND),
  max: Math.floor(WELLNESS_SETTINGS_LIMITS.restResetMs.max * MINUTES_PER_MILLISECOND),
};
const cooldownMinutesRange = {
  min: Math.ceil(WELLNESS_SETTINGS_LIMITS.cooldownMs.min * MINUTES_PER_MILLISECOND),
  max: Math.floor(WELLNESS_SETTINGS_LIMITS.cooldownMs.max * MINUTES_PER_MILLISECOND),
};

export function WellnessDashboard() {
  const [locale, setLocale] = useState<WellnessLocale>('fr');
  const [selectedDate, setSelectedDate] = useState<string>(DEFAULT_DEMO_DATE);
  const [daily, setDaily] = useState<DailyWellnessSummary | null>(null);
  const [weekly, setWeekly] = useState<WeeklyWellnessSummary | null>(null);
  const [device, setDevice] = useState<WellnessDeviceStatus | null>(null);
  const [settings, setSettings] = useState<WellnessSettings | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [unauthorized, setUnauthorized] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState<boolean>(false);
  const [savedNotice, setSavedNotice] = useState<boolean>(false);

  // Editable form state for demonstration settings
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
      const [dailyRes, weeklyRes, deviceRes, settingsRes] = await Promise.all([
        apiFetch<DailyWellnessSummary>(
          `/api/v1/wellness/me/daily?date=${encodeURIComponent(selectedDate)}`,
        ),
        apiFetch<WeeklyWellnessSummary>(
          `/api/v1/wellness/me/weekly?startDate=${encodeURIComponent(weekStartDate)}`,
        ),
        apiFetch<WellnessDeviceStatus>('/api/v1/wellness/me/device'),
        apiFetch<WellnessSettings>('/api/v1/wellness/me/settings'),
      ]);
      setDaily(dailyRes);
      setWeekly(weeklyRes);
      setDevice(deviceRes);
      setSettings(settingsRes);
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

  return (
    <div dir={copy.dir} lang={locale} className="space-y-6">
      <header className="flex flex-col gap-4 border-b border-black/10 pb-4 md:flex-row md:items-start md:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{copy.pageTitle}</h1>
          <p className="text-sm text-black/70">{copy.pageSubtitle}</p>
          <p className="text-xs font-medium text-emerald-800">{copy.privacyNotice}</p>
        </div>

        <fieldset className="flex flex-wrap items-center gap-2 border-0 p-0" aria-label="Language">
          {(['fr', 'ar', 'en'] as const).map((loc) => (
            <button
              key={loc}
              type="button"
              onClick={() => setLocale(loc)}
              className={`rounded-md border px-3 py-1.5 text-xs font-medium transition ${
                locale === loc
                  ? 'border-black bg-black text-white'
                  : 'border-black/20 bg-white text-black hover:bg-black/5'
              }`}
            >
              {getWellnessCopy(loc).langLabel}
            </button>
          ))}
        </fieldset>
      </header>

      <div
        role="note"
        className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
      >
        <p className="font-semibold">{copy.simulatedBannerTitle}</p>
        <p className="mt-1 text-amber-900">{copy.simulatedBannerBody}</p>
      </div>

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
        </>
      ) : null}
    </div>
  );
}
