import assert from 'node:assert/strict';
import test from 'node:test';
import { createAbortState, evaluateOperationalAbort } from './operational-abort.js';

function sample(overrides = {}) {
  return {
    host: {
      cpus: [{ user: 100, nice: 0, sys: 20, idle: 880, irq: 0 }],
      freeMemory: 8 * 1024 ** 3,
      swapPagesIn: 1000,
      oomKills: 0,
    },
    restartCountTotal: 0,
    databaseConnectionUtilization: 0.1,
    postgresLockWaits: 0,
    readiness: { ok: true },
    outboxPending: 0,
    ...overrides,
  };
}

test('resource aborts require sustained samples for pressure signals', () => {
  const state = createAbortState({ consecutiveSamples: 3, cpuPct: 80 });
  const first = sample();
  evaluateOperationalAbort(state, first, 1000);
  for (let index = 1; index <= 3; index++) {
    const busy = sample({
      host: {
        ...first.host,
        cpus: [
          {
            user: 100 + index * 100,
            nice: 0,
            sys: 20 + index * 30,
            idle: 880 + index * 20,
            irq: 0,
          },
        ],
      },
    });
    const result = evaluateOperationalAbort(state, busy, 1000 + index * 5000);
    assert.equal(result.abort, index === 3);
  }
});

test('memory, swap, connections, locks, readiness and outbox use sustained thresholds', () => {
  for (const [field, value, reason] of [
    ['memory', 1, 'memory-low'],
    ['connections', 0.95, 'postgres-connections'],
    ['locks', 8, 'postgres-lock-waits'],
    ['readiness', false, 'readiness-failed'],
    ['outbox', 6000, 'outbox-backlog'],
  ]) {
    const state = createAbortState({ consecutiveSamples: 2 });
    evaluateOperationalAbort(state, sample(), 0);
    const make = () => {
      const x = sample();
      if (field === 'memory') x.host.freeMemory = value * 1024 ** 3;
      if (field === 'connections') x.databaseConnectionUtilization = value;
      if (field === 'locks') x.postgresLockWaits = value;
      if (field === 'readiness') x.readiness.ok = value;
      if (field === 'outbox') x.outboxPending = value;
      return x;
    };
    assert.equal(evaluateOperationalAbort(state, make(), 5000).abort, false);
    assert.equal(evaluateOperationalAbort(state, make(), 10000).reason, reason);
  }
});

test('swap-in rate is sustained and OOM or service restart aborts immediately', () => {
  const state = createAbortState({ consecutiveSamples: 2 });
  const first = sample();
  evaluateOperationalAbort(state, first, 1000);
  for (let index = 1; index <= 2; index++) {
    const swapping = sample({
      host: { ...first.host, swapPagesIn: first.host.swapPagesIn + index * 2000 },
    });
    const result = evaluateOperationalAbort(state, swapping, 1000 + index * 5000);
    assert.equal(result.abort, index === 2);
  }

  const oom = createAbortState();
  evaluateOperationalAbort(oom, sample(), 1000);
  assert.equal(
    evaluateOperationalAbort(oom, sample({ host: { ...first.host, oomKills: 1 } }), 6000).reason,
    'oom-kill',
  );

  const restart = createAbortState();
  evaluateOperationalAbort(restart, sample(), 1000);
  assert.equal(
    evaluateOperationalAbort(restart, sample({ restartCountTotal: 1 }), 6000).reason,
    'service-restart',
  );
});
