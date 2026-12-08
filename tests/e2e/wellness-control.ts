import '../../apps/api/node_modules/reflect-metadata/Reflect.js';
import { loadConfig } from '../../apps/api/src/config/env.js';
import { PrismaService } from '../../apps/api/src/database/prisma.service.js';
import { dispatchBatch } from '../../apps/api/src/jobs/outbox.js';

const [action, email] = process.argv.slice(2);
const db = new PrismaService(loadConfig());
await db.$connect();
try {
  if (action === 'drain') {
    let processed = 0;
    let batches = 0;
    do {
      processed = await dispatchBatch(db, 100);
      batches++;
    } while (processed > 0 && batches < 100);
    if (processed > 0) throw new Error('Test worker drain reached its batch bound.');
    process.stdout.write(`${JSON.stringify({ batches })}\n`);
  } else if (action === 'evidence' && email) {
    const user = await db.user.findUnique({ where: { email }, select: { id: true } });
    if (!user) throw new Error('Browser test wearer does not exist.');
    const [eventCount, processedEventCount, summaryCount, summary, processedRows, databaseSize] =
      await Promise.all([
        db.wellnessEventRecord.count({ where: { wearerRef: user.id } }),
        db.wellnessEventRecord.count({ where: { wearerRef: user.id, status: 'PROCESSED' } }),
        db.wellnessSummary.count({ where: { wearerRef: user.id } }),
        db.wellnessSummary.findFirst({
          where: { wearerRef: user.id },
          orderBy: { updatedAt: 'desc' },
          select: { payload: true },
        }),
        db.wellnessEventRecord.findMany({
          where: { wearerRef: user.id, status: 'PROCESSED' },
          select: { receivedAt: true, processedAt: true },
        }),
        db.$queryRaw<
          Array<{ sizeBytes: bigint }>
        >`SELECT pg_database_size(current_database()) AS "sizeBytes"`,
      ]);
    const processingDelaysMs = processedRows
      .flatMap(({ receivedAt, processedAt }) =>
        processedAt ? [processedAt.getTime() - receivedAt.getTime()] : [],
      )
      .filter((delay) => delay >= 0);
    const processingDelay = {
      observedCount: processingDelaysMs.length,
      meanMs: processingDelaysMs.length
        ? Math.round(
            processingDelaysMs.reduce((sum, delay) => sum + delay, 0) / processingDelaysMs.length,
          )
        : null,
      maxMs: processingDelaysMs.length ? Math.max(...processingDelaysMs) : null,
    };
    process.stdout.write(
      `${JSON.stringify({
        eventCount,
        processedEventCount,
        summaryCount,
        summaryPersisted: Boolean(summary),
        processingDelay,
        databaseSizeBytes: Number(databaseSize[0]?.sizeBytes ?? 0n),
      })}\n`,
    );
  } else {
    throw new Error('Unsupported wellness test control action.');
  }
} finally {
  await db.$disconnect();
}
