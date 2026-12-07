import type { Prisma, OutboxEvent } from '@prisma/client';
import {
  aggregateCanonicalDaily,
  aggregatableFromAccepted,
  canonicalDailyToLegacy,
  type AggregatableEvent,
  type CanonicalAcceptedEvent,
} from '@nasj/contracts';
import type { LocalConsumer } from '../../jobs/outbox.js';

const PROCESSING_VERSION = 110;

function localDate(value: string, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function affectedDates(event: AggregatableEvent, timezone: string): string[] {
  const dates = new Set([localDate(event.occurredAt, timezone)]);
  if (!event.intervalStartAt || !event.intervalEndAt) return [...dates];
  const start = Date.parse(event.intervalStartAt);
  const end = Date.parse(event.intervalEndAt);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end < start ||
    end - start > 7 * 86_400_000
  ) {
    throw new Error('Wellness interval is outside the supported 7-day processing bound.');
  }
  for (let cursor = start; cursor <= end; cursor += 6 * 3_600_000) {
    dates.add(localDate(new Date(cursor).toISOString(), timezone));
  }
  dates.add(localDate(new Date(end).toISOString(), timezone));
  return [...dates];
}

export async function consumeWellnessEvent(tx: Prisma.TransactionClient, event: OutboxEvent) {
  const record = await tx.wellnessEventRecord.findUnique({ where: { id: event.targetId } });
  if (!record || record.status === 'PROCESSED' || record.status === 'SUPPRESSED') return;
  await tx.$queryRaw`SELECT "wearerRef" FROM "WellnessConsent" WHERE "wearerRef" = ${record.wearerRef} FOR UPDATE`;
  const consent = await tx.wellnessConsent.findUnique({ where: { wearerRef: record.wearerRef } });
  if (!consent?.collectionEnabled || !consent.syncEnabled) {
    await tx.wellnessEventRecord.update({
      where: { id: record.id },
      data: { status: 'SUPPRESSED' },
    });
    return;
  }
  const settings = await tx.wellnessSettings.findUnique({ where: { wearerRef: record.wearerRef } });
  const timezone = settings?.timezone ?? 'Africa/Tunis';
  const allRows = await tx.wellnessEventRecord.findMany({
    where: { wearerRef: record.wearerRef, status: { in: ['ACCEPTED', 'PROCESSED'] } },
    orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
    take: 10000,
  });
  const events = allRows.map((row) =>
    aggregatableFromAccepted(row.payload as unknown as CanonicalAcceptedEvent),
  );
  const relevantDates = affectedDates(
    aggregatableFromAccepted(record.payload as unknown as CanonicalAcceptedEvent),
    timezone,
  );
  for (const summaryDate of relevantDates) {
    const payload = canonicalDailyToLegacy(
      aggregateCanonicalDaily({ events, wearerRef: record.wearerRef, summaryDate, timezone }),
    );
    await tx.wellnessSummary.upsert({
      where: {
        wearerRef_summaryDate_timezone_definitionVersion: {
          wearerRef: record.wearerRef,
          summaryDate,
          timezone,
          definitionVersion: PROCESSING_VERSION,
        },
      },
      create: {
        wearerRef: record.wearerRef,
        summaryDate,
        timezone,
        definitionVersion: PROCESSING_VERSION,
        payload: payload as unknown as Prisma.InputJsonValue,
      },
      update: { payload: payload as unknown as Prisma.InputJsonValue, sourceUpdatedAt: new Date() },
    });
  }
  await tx.wellnessEventRecord.update({
    where: { id: record.id },
    data: { status: 'PROCESSED', processedAt: new Date() },
  });
}

export const consumeWellnessOutboxEvent: LocalConsumer = async (tx, event: OutboxEvent) => {
  if (
    event.eventType !== 'wellness.telemetry.accepted' ||
    event.targetType !== 'WellnessEventRecord'
  ) {
    throw new Error('Unsupported wellness outbox event.');
  }
  await consumeWellnessEvent(tx, event);
};
