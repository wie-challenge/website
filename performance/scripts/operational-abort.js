const mib = 1024 ** 2;

export function createAbortState(limits = {}) {
  return {
    prior: null,
    streaks: {},
    limits: {
      cpuPct: limits.cpuPct ?? 85,
      minimumMemoryBytes: limits.minimumMemoryBytes ?? 2 * 1024 ** 3,
      swapPagesPerSecond: limits.swapPagesPerSecond ?? 256,
      databaseUtilization: limits.databaseUtilization ?? 0.9,
      lockWaits: limits.lockWaits ?? 5,
      outboxPending: limits.outboxPending ?? 5000,
      consecutiveSamples: limits.consecutiveSamples ?? 3,
    },
  };
}

function cpuPercent(previous, current) {
  if (!previous || !current || previous.length !== current.length) return null;
  let busy = 0;
  let total = 0;
  for (let index = 0; index < current.length; index++) {
    const before = previous[index];
    const after = current[index];
    const delta = ['user', 'nice', 'sys', 'irq'].reduce(
      (sum, key) => sum + Math.max(0, Number(after[key] ?? 0) - Number(before[key] ?? 0)),
      0,
    );
    const idle = Math.max(0, Number(after.idle ?? 0) - Number(before.idle ?? 0));
    busy += delta;
    total += delta + idle;
  }
  return total ? (busy / total) * 100 : null;
}

export function evaluateOperationalAbort(state, sample, now = Date.now()) {
  const prior = state.prior;
  const swapInRate =
    prior && sample.host.swapPagesIn !== undefined
      ? Math.max(0, sample.host.swapPagesIn - prior.swapPagesIn) /
        Math.max((now - prior.time) / 1000, 0.001)
      : null;
  const cpu = prior ? cpuPercent(prior.cpu, sample.host.cpus) : null;
  const oomDelta =
    prior && sample.host.oomKills !== undefined ? sample.host.oomKills - prior.oomKills : 0;
  const containerOom = sample.oomKilledContainers?.length > 0;
  const restartDelta =
    prior && Number.isFinite(sample.restartCountTotal)
      ? sample.restartCountTotal - prior.restarts
      : 0;
  const checks = {
    'oom-kill': oomDelta > 0 || containerOom,
    'service-restart': restartDelta > 0,
    'cpu-saturated': cpu !== null && cpu > state.limits.cpuPct,
    'memory-low': sample.host.freeMemory < state.limits.minimumMemoryBytes,
    'swap-active': swapInRate !== null && swapInRate > state.limits.swapPagesPerSecond,
    'postgres-connections': sample.databaseConnectionUtilization > state.limits.databaseUtilization,
    'postgres-lock-waits': sample.postgresLockWaits > state.limits.lockWaits,
    'readiness-failed': sample.readiness?.ok === false,
    'outbox-backlog': sample.outboxPending > state.limits.outboxPending,
  };
  state.prior = {
    time: now,
    cpu: sample.host.cpus,
    swapPagesIn: sample.host.swapPagesIn,
    oomKills: sample.host.oomKills,
    restarts: sample.restartCountTotal,
  };
  for (const [name, breached] of Object.entries(checks)) {
    state.streaks[name] = breached ? (state.streaks[name] ?? 0) + 1 : 0;
    const immediate = name === 'oom-kill' || name === 'service-restart';
    if (breached && (immediate || state.streaks[name] >= state.limits.consecutiveSamples))
      return {
        abort: true,
        reason: name,
        evidence: {
          cpuPercent: cpu,
          swapPagesPerSecond: swapInRate,
          oomKilledContainers: sample.oomKilledContainers ?? [],
          ...sample.readiness,
        },
      };
  }
  return {
    abort: false,
    reason: null,
    evidence: { cpuPercent: cpu, swapPagesPerSecond: swapInRate },
  };
}

export const k6EmergencyLimits = Object.freeze({
  unexpectedErrorRate: 0.15,
  p99Milliseconds: 5000,
});
export const memoryMiB = (bytes) => Math.round(bytes / mib);
