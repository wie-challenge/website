import type { PrismaService } from '../database/prisma.service.js';

const SIMULATOR_QUEUE_CAPACITY = 10_000;

/** Aggregate-only operational measurements. No wearer, device, event, or payload identifiers leave SQL. */
export async function wellnessOperationalStatus(db: PrismaService) {
  const [
    eventStatus,
    quarantineReasons,
    outboxStatus,
    oldestPendingOutbox,
    deviceAndSensorRows,
    delayRows,
  ] = await Promise.all([
    db.wellnessEventRecord.groupBy({ by: ['status'], _count: true }),
    db.wellnessEventQuarantine.groupBy({ by: ['reason'], _count: true }),
    db.outboxEvent.groupBy({
      by: ['status'],
      where: { eventType: { startsWith: 'wellness.' } },
      _count: true,
    }),
    db.outboxEvent.findFirst({
      where: {
        eventType: { startsWith: 'wellness.' },
        status: { in: ['PENDING', 'RETRY'] },
      },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    }),
    db.$queryRaw<
      Array<{
        activeDevices: number;
        syncedWithinFiveMinutes: number;
        staleSync: number;
        poorSensorIntervals: number;
        maxReportedPendingEvents: number | null;
      }>
    >`
      SELECT
        (SELECT COUNT(*)::int FROM "WellnessDevice"
          WHERE "source" = 'SIMULATOR' AND "status" = 'ACTIVE') AS "activeDevices",
        (SELECT COUNT(*)::int FROM "WellnessDevice"
          WHERE "source" = 'SIMULATOR' AND "status" = 'ACTIVE'
            AND "lastSeenAt" >= CURRENT_TIMESTAMP - INTERVAL '5 minutes') AS "syncedWithinFiveMinutes",
        (SELECT COUNT(*)::int FROM "WellnessDevice"
          WHERE "source" = 'SIMULATOR' AND "status" = 'ACTIVE'
            AND ("lastSeenAt" IS NULL OR "lastSeenAt" < CURRENT_TIMESTAMP - INTERVAL '5 minutes')) AS "staleSync",
        (SELECT COUNT(*)::int FROM "WellnessEventRecord"
          WHERE "payload" #>> '{event,eventType}' = 'sensor_availability'
            AND ("payload" #>> '{event,eventPayload,signalQuality}' IN ('poor', 'unknown')
              OR "payload" #>> '{event,eventPayload,sensorStatus}' IN ('unavailable', 'error'))) AS "poorSensorIntervals",
        (SELECT MAX(("payload" #>> '{event,eventPayload,pendingEventsCount}')::int)
          FROM "WellnessEventRecord"
          WHERE "payload" #>> '{event,eventType}' = 'device_sync') AS "maxReportedPendingEvents"
    `,
    db.$queryRaw<
      Array<{
        count: number;
        meanMs: number | null;
        p95Ms: number | null;
        maxMs: number | null;
      }>
    >`
      SELECT
        COUNT(*)::int AS "count",
        AVG(EXTRACT(EPOCH FROM ("processedAt" - "receivedAt")) * 1000)::float8 AS "meanMs",
        PERCENTILE_CONT(0.95) WITHIN GROUP (
          ORDER BY EXTRACT(EPOCH FROM ("processedAt" - "receivedAt")) * 1000
        )::float8 AS "p95Ms",
        MAX(EXTRACT(EPOCH FROM ("processedAt" - "receivedAt")) * 1000)::float8 AS "maxMs"
      FROM "WellnessEventRecord"
      WHERE "status" = 'PROCESSED' AND "processedAt" IS NOT NULL
    `,
  ]);
  const deviceAndSensor = deviceAndSensorRows[0];
  const delay = delayRows[0];
  const pendingEvents = deviceAndSensor?.maxReportedPendingEvents ?? 0;
  const eventCounts = Object.fromEntries(eventStatus.map((row) => [row.status, row._count]));
  const quarantineCounts = Object.fromEntries(
    quarantineReasons.map((row) => [row.reason, row._count]),
  );
  const outboxCounts = Object.fromEntries(outboxStatus.map((row) => [row.status, row._count]));

  return {
    provenance: 'SIMULATOR_ONLY',
    sampledAt: new Date().toISOString(),
    eventCounts,
    quarantineCounts,
    outboxCounts,
    oldestPendingOutboxAgeMs: oldestPendingOutbox
      ? Math.max(0, Date.now() - oldestPendingOutbox.createdAt.getTime())
      : 0,
    processingDelayMs: {
      processedEvents: delay?.count ?? 0,
      mean: delay?.meanMs ?? null,
      p95: delay?.p95Ms ?? null,
      max: delay?.maxMs ?? null,
    },
    sensorQuality: {
      poorOrUnavailableIntervals: deviceAndSensor?.poorSensorIntervals ?? 0,
    },
    deviceSync: {
      activeSimulatorDevices: deviceAndSensor?.activeDevices ?? 0,
      syncedWithinFiveMinutes: deviceAndSensor?.syncedWithinFiveMinutes ?? 0,
      staleSync: deviceAndSensor?.staleSync ?? 0,
      maxReportedPendingEvents: pendingEvents,
      simulatorQueueCapacity: SIMULATOR_QUEUE_CAPACITY,
      maxReportedBufferUtilization:
        Math.round((pendingEvents / SIMULATOR_QUEUE_CAPACITY) * 10_000) / 100,
    },
    modelInference: { active: false, status: 'NOT_APPLICABLE_NO_APPROVED_MODEL' },
  };
}
