import assert from 'node:assert/strict';
import test from 'node:test';
import { orchestrateExecution } from './execution.js';

const report = (overrides = {}) => ({
  revision: 'abc123',
  dirty: false,
  capturedAt: new Date().toISOString(),
  candidate: { cleanCommittedHead: true },
  productionIsolation: { productionTargetConfigured: false },
  cgroup: { version: 2, cpuQuota: 4, memoryMaxBytes: 8 * 1024 ** 3 },
  docker: { cgroupVersion: { stdout: '2' } },
  resourceBudgets: {
    valid: true,
    apiCpu: 3,
    databaseCpu: 1,
    k6Cpu: 1,
    apiMemoryMb: 4096,
    databaseMemoryMb: 2048,
    k6MemoryMb: 1024,
    totalCpu: 5,
    totalMemoryBytes: 7 * 1024 ** 3,
  },
  cpu: { logical: 8, loadAverage: [0, 0, 0] },
  memoryBytes: { MemAvailable: 32 * 1024 ** 3 },
  disk: { availableBytes: 100 * 1024 ** 3 },
  containers: [],
  swapActivity: { pagesIn: 0, pagesOut: 0 },
  campaign: { selectedTier: 'initial' },
  qualification: { eligible: true, reasons: [] },
  ...overrides,
});
const base = { profile: 'smoke', advanced: false, target: null };
function deps(events, result = report()) {
  return {
    revision: 'abc123',
    now: () => Date.now(),
    preflight: async () => {
      events.push('preflight');
      return result;
    },
    applyLimits: async () => {
      events.push('limits');
      return 'limits';
    },
    initialize: async () => {
      events.push('initialize');
      return 'resources';
    },
    execute: async () => {
      events.push('execute');
      return 'done';
    },
    cleanup: async (resources) => {
      events.push(`cleanup:${resources ?? 'none'}`);
    },
  };
}

for (const profile of ['smoke', 'load'])
  test(`${profile} skips advanced preflight and still initializes its mocked services`, async () => {
    const events = [];
    assert.equal(await orchestrateExecution({ ...base, profile }, {}, deps(events)), 'done');
    assert.deepEqual(events, ['limits', 'initialize', 'execute', 'cleanup:resources']);
  });

test('advanced execution without approval rejects before preflight or service startup', async () => {
  const events = [];
  await assert.rejects(
    orchestrateExecution({ ...base, advanced: true }, {}, deps(events)),
    /approval/,
  );
  assert.deepEqual(events, []);
});

test('approval cannot override failed qualification and no service starts', async () => {
  const events = [];
  const failed = report({ qualification: { eligible: false, reasons: ['low headroom'] } });
  await assert.rejects(
    orchestrateExecution(
      { ...base, advanced: true },
      { PERF_APPROVE_ADVANCED: 'yes' },
      deps(events, failed),
    ),
    /did not qualify/,
  );
  assert.deepEqual(events, ['preflight']);
});

for (const malformed of [
  null,
  {},
  report({ qualification: null }),
  report({ qualification: { eligible: 'true', reasons: [] } }),
])
  test('missing or malformed qualification fails closed', async () => {
    const events = [];
    await assert.rejects(
      orchestrateExecution(
        { ...base, advanced: true },
        { PERF_APPROVE_ADVANCED: 'yes' },
        deps(events, malformed),
      ),
    );
    assert.deepEqual(events, ['preflight']);
  });

test('qualified and approved execution applies limits before mocked API and k6 startup, then cleans up', async () => {
  const events = [];
  assert.equal(
    await orchestrateExecution(
      { ...base, advanced: true },
      { PERF_APPROVE_ADVANCED: 'yes' },
      deps(events),
    ),
    'done',
  );
  assert.deepEqual(events, ['preflight', 'limits', 'initialize', 'execute', 'cleanup:resources']);
});

test('dirty and stale candidate reports cannot authorize startup', async () => {
  for (const altered of [
    report({ dirty: true }),
    report({ candidate: { cleanCommittedHead: false } }),
    report({ revision: 'other' }),
    report({ capturedAt: 'not-a-date' }),
    report({ capturedAt: new Date(Date.now() - 6 * 60 * 1000).toISOString() }),
    report({ capturedAt: new Date(Date.now() + 1000).toISOString() }),
  ]) {
    const events = [];
    await assert.rejects(
      orchestrateExecution(
        { ...base, advanced: true },
        { PERF_APPROVE_ADVANCED: 'yes' },
        deps(events, altered),
      ),
    );
    assert.deepEqual(events, ['preflight']);
  }
});

test('eligible flag cannot override missing headroom, swap activity or active containers', async () => {
  for (const unsafe of [
    report({ memoryBytes: { MemAvailable: undefined } }),
    report({ swapActivity: { pagesIn: 1, pagesOut: 0 } }),
    report({ containers: [{ Names: 'unrelated' }] }),
  ]) {
    const events = [];
    await assert.rejects(
      orchestrateExecution(
        { ...base, advanced: true },
        { PERF_APPROVE_ADVANCED: 'yes' },
        deps(events, unsafe),
      ),
      /headroom or isolation/,
    );
    assert.deepEqual(events, ['preflight']);
  }
});

test('external and production targets reject before preflight or service startup', async () => {
  for (const [campaign, env] of [
    [{ ...base, target: 'https://example.com' }, { PERF_APPROVE_ADVANCED: 'yes' }],
    [base, { PRODUCTION_PERF_ORIGIN: 'https://nasj.example' }],
  ]) {
    const events = [];
    await assert.rejects(orchestrateExecution(campaign, env, deps(events)));
    assert.deepEqual(events, []);
  }
});

test('resource limit initialization failure invokes cleanup and never starts services', async () => {
  const events = [];
  const broken = deps(events);
  broken.applyLimits = async () => {
    events.push('limits');
    throw new Error('cgroup unavailable');
  };
  await assert.rejects(orchestrateExecution(base, {}, broken), /cgroup unavailable/);
  assert.deepEqual(events, ['limits']);
});

test('service initialization failure cleans partial resources and never starts k6', async () => {
  const events = [];
  const broken = deps(events);
  broken.initialize = async () => {
    events.push('initialize');
    throw new Error('database startup failed');
  };
  await assert.rejects(orchestrateExecution(base, {}, broken), /database startup failed/);
  assert.deepEqual(events, ['limits', 'initialize', 'cleanup:none']);
});
