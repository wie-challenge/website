import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatCoveragePercent,
  formatDurationFromMs,
  getWellnessCopy,
  shiftIsoDate,
  WELLNESS_COPY,
  type WellnessLocale,
} from '../src/components/wellness/wellness-i18n';

test('wellness i18n provides complete FR, AR, and EN copy with RTL for Arabic and LTR for French/English', () => {
  const locales: WellnessLocale[] = ['fr', 'ar', 'en'];
  const baseKeys = Object.keys(WELLNESS_COPY.fr).sort();

  for (const locale of locales) {
    const copy = getWellnessCopy(locale);
    assert.deepEqual(Object.keys(copy).sort(), baseKeys);
    assert.equal(copy.dir, locale === 'ar' ? 'rtl' : 'ltr');
    assert.ok(copy.simulatedBannerTitle.includes('SIMULATED'));
    assert.ok(copy.pageTitle.length > 0);
    assert.ok(copy.privacyNotice.length > 0);

    // Ensure no anomaly/stress/fatigue/productivity/gamification scoring claims exist
    const combined = JSON.stringify(copy).toLowerCase();
    assert.ok(!combined.includes('leaderboard'));
    assert.ok(!combined.includes('anomaly score'));
    assert.ok(!combined.includes('productivity score'));
    assert.ok(!combined.includes('medical diagnosis'));
  }
});

test('wellness formatting helpers handle unavailable coverage, durations, and ISO date shifts', () => {
  const fr = getWellnessCopy('fr');
  const ar = getWellnessCopy('ar');

  assert.equal(formatCoveragePercent(null, fr), fr.coverageUnavailableLabel);
  assert.equal(formatCoveragePercent(undefined, ar), ar.coverageUnavailableLabel);
  assert.equal(formatCoveragePercent(0.754, fr), '75%');

  assert.equal(formatDurationFromMs(45_000, fr), '45 s');
  assert.equal(formatDurationFromMs(45 * 60_000, fr), '45 min');
  assert.equal(formatDurationFromMs(15 * 60_000, ar), '15 د');

  assert.equal(shiftIsoDate('2026-11-30', 1), '2026-12-01');
  assert.equal(shiftIsoDate('2026-12-01', -1), '2026-11-30');
});
