import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { cpus, freemem, loadavg, totalmem } from 'node:os';
import type { PrismaService } from '../../apps/api/src/database/prisma.service.js';

const exec = promisify(execFile);

function procCounters(text: string, keys: string[]) {
  return Object.fromEntries(
    text.split('\n').flatMap((line) => {
      const [key, value] = line.split(/\s+/, 2);
      return keys.includes(key) && Number.isFinite(Number(value)) ? [[key, Number(value)]] : [];
    }),
  );
}

export async function collectResources(
  db: PrismaService,
  containers: string[],
  webPid?: number,
  apiOrigin?: string,
) {
  const [
    containersSnapshot,
    restarts,
    database,
    network,
    disk,
    web,
    vmstat,
    meminfo,
    memoryEvents,
    outboxPending,
    readiness,
  ] = await Promise.allSettled([
    exec(
      'docker',
      ['--context', 'default', 'stats', '--no-stream', '--format', '{{json .}}', ...containers],
      { timeout: 8000 },
    ),
    exec(
      'docker',
      [
        '--context',
        'default',
        'inspect',
        '--format',
        '{{.Name}} {{.RestartCount}} {{.State.OOMKilled}}',
        ...containers,
      ],
      { timeout: 5000 },
    ),
    db.$queryRaw`SELECT numbackends, current_setting('max_connections')::int AS max_connections,
      xact_commit::float8, xact_rollback::float8,
      deadlocks::float8, blk_read_time, blk_write_time,
      (SELECT json_agg(activity) FROM (
        SELECT state, wait_event_type, count(*)::int,
          max(extract(epoch FROM clock_timestamp() - query_start) * 1000)::float8 AS max_active_ms
        FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid() AND state = 'active'
        GROUP BY state, wait_event_type
      ) AS activity) AS active_queries
      FROM pg_stat_database WHERE datname = current_database()`,
    readFile('/proc/net/dev', 'utf8'),
    readFile('/proc/diskstats', 'utf8'),
    webPid ? exec('ps', ['-p', String(webPid), '-o', 'pcpu=,rss='], { timeout: 3000 }) : null,
    readFile('/proc/vmstat', 'utf8'),
    readFile('/proc/meminfo', 'utf8'),
    readFile('/sys/fs/cgroup/memory.events', 'utf8'),
    db.outboxEvent.count({ where: { status: 'PENDING' } }),
    apiOrigin
      ? fetch(`${apiOrigin}/api/health/ready`, { signal: AbortSignal.timeout(2000) })
          .then(async (res) => ({
            ok: res.ok && (await res.json()).status === 'ready',
            status: res.status,
          }))
          .catch((error: unknown) => ({ ok: false, status: null, error: String(error) }))
      : null,
  ]);
  function result<T>(sample: PromiseSettledResult<T>) {
    return sample.status === 'fulfilled' ? sample.value : null;
  }
  const memory = process.memoryUsage();
  const databaseSample = result(database);
  const connectionStats = Array.isArray(databaseSample) ? databaseSample[0] : null;
  const activeQueries = connectionStats?.active_queries;
  const containerStates =
    result(restarts)
      ?.stdout.trim()
      .split('\n')
      .map((line) => {
        const [name, restartCount, oomKilled] = line.split(/\s+/);
        return { name, restartCount: Number(restartCount), oomKilled: oomKilled === 'true' };
      }) ?? [];
  const containerRestarts = containerStates.map(({ restartCount }) => restartCount);
  const events = procCounters(result(memoryEvents) ?? '', ['oom', 'oom_kill', 'oom_group_kill']);
  const vm = procCounters(result(vmstat) ?? '', ['pswpin', 'pswpout']);
  const memoryInfo = procCounters(result(meminfo) ?? '', ['MemAvailable:']);
  const availableMemory = Number.isFinite(memoryInfo['MemAvailable:'])
    ? memoryInfo['MemAvailable:'] * 1024
    : null;
  return {
    time: new Date().toISOString(),
    host: {
      cpus: cpus().map(({ times }) => times),
      load: loadavg(),
      totalMemory: totalmem(),
      freeMemory: availableMemory ?? freemem(),
      swapPagesIn: vm.pswpin ?? null,
      swapPagesOut: vm.pswpout ?? null,
      oomKills: events.oom_kill ?? null,
      network: result(network),
      disk: result(disk),
    },
    api: { rssBytes: memory.rss, cpuMicroseconds: process.cpuUsage() },
    web: result(web)?.stdout.trim() ?? null,
    containers:
      result(containersSnapshot)
        ?.stdout.trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line)) ?? null,
    restarts: result(restarts)?.stdout.trim().split('\n') ?? null,
    restartCountTotal: containerRestarts.reduce((sum, value) => sum + value, 0),
    oomKilledContainers: containerStates
      .filter(({ oomKilled }) => oomKilled)
      .map(({ name }) => name),
    outboxPending: result(outboxPending),
    readiness: result(readiness),
    database: databaseSample,
    databaseConnectionUtilization:
      connectionStats?.max_connections > 0
        ? connectionStats.numbackends / connectionStats.max_connections
        : null,
    postgresLockWaits: Array.isArray(activeQueries)
      ? activeQueries
          .filter((row) => row.wait_event_type === 'Lock')
          .reduce((total, row) => total + Number(row.count ?? 0), 0)
      : 0,
  };
}
