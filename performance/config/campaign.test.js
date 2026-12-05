import assert from 'node:assert/strict';
import test from 'node:test';
import { k6Scenario, parseCampaign } from './campaign.js';

test('legacy smoke and four-VU load defaults remain unchanged', () => {
  assert.deepEqual(k6Scenario(parseCampaign('smoke', {})), {
    executor: 'shared-iterations',
    iterations: 1,
    maxDuration: '30s',
    vus: 1,
  });
  assert.deepEqual(k6Scenario(parseCampaign('load', {})), {
    executor: 'constant-vus',
    vus: 4,
    duration: '30s',
  });
});

test('legacy advanced profile stage shapes and durations remain unchanged', () => {
  assert.deepEqual(k6Scenario(parseCampaign('stress', {})), {
    executor: 'ramping-vus',
    startVUs: 1,
    stages: [
      { duration: '15s', target: 5 },
      { duration: '25s', target: 11 },
      { duration: '30s', target: 15 },
      { duration: '15s', target: 0 },
    ],
  });
  assert.deepEqual(k6Scenario(parseCampaign('spike', {})), {
    executor: 'ramping-vus',
    startVUs: 1,
    stages: [
      { duration: '15s', target: 2 },
      { duration: '1s', target: 20 },
      { duration: '20s', target: 20 },
      { duration: '1s', target: 2 },
      { duration: '15s', target: 2 },
    ],
  });
  assert.deepEqual(k6Scenario(parseCampaign('soak', {})), {
    executor: 'constant-vus',
    vus: 5,
    duration: '60m',
  });
  assert.deepEqual(k6Scenario(parseCampaign('breakpoint', {})), {
    executor: 'ramping-vus',
    startVUs: 1,
    stages: [
      { duration: '30s', target: 6 },
      { duration: '30s', target: 12 },
      { duration: '30s', target: 18 },
      { duration: '30s', target: 24 },
      { duration: '30s', target: 30 },
      { duration: '30s', target: 30 },
    ],
  });
});

test('bounded warm-up, measurement, cooldown and closed VUs become explicit k6 stages', () => {
  const config = parseCampaign('load', {
    PERF_VUS: '4',
    PERF_WARMUP_DURATION: '5m',
    PERF_MEASURE_DURATION: '20m',
    PERF_COOLDOWN_DURATION: '5m',
  });
  assert.equal(config.advanced, true);
  assert.deepEqual(k6Scenario(config), {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '5m', target: 4 },
      { duration: '20m', target: 4 },
      { duration: '5m', target: 0 },
    ],
  });
});

test('progressive stages and arrival rates are validated and advanced even under load profile', () => {
  const staged = parseCampaign('load', {
    PERF_PROGRESSIVE_STAGES: '[{"vus":2,"duration":"30s"},{"vus":8,"duration":"1m"}]',
  });
  assert.equal(staged.advanced, true);
  assert.deepEqual(k6Scenario(staged).stages, [
    { target: 2, duration: '30s' },
    { target: 8, duration: '1m' },
  ]);
  const arrival = parseCampaign('load', { PERF_ARRIVAL_RATE: '5', PERF_MAX_ALLOCATED_VUS: '12' });
  assert.equal(arrival.advanced, true);
  assert.deepEqual(k6Scenario(arrival), {
    executor: 'constant-arrival-rate',
    rate: 5,
    timeUnit: '1s',
    preAllocatedVUs: 4,
    maxVUs: 12,
    duration: '30s',
  });
});

test('dataset and workload selection are part of campaign configuration', () => {
  const config = parseCampaign('load', {
    PERF_DATASET: 'medium',
    PERF_JOURNEYS: 'marketplace,commercial,inventory',
  });
  assert.equal(config.advanced, true);
  assert.equal(config.dataset, 'medium');
  assert.deepEqual(config.workload, ['marketplace', 'commercial', 'inventory']);
});

test('fixture population and max-VU overrides are advanced configurations', () => {
  assert.equal(parseCampaign('smoke', { PERF_DATASET_USERS: '20' }).advanced, true);
  assert.equal(parseCampaign('load', { PERF_MAX_VUS: '3' }).advanced, true);
  assert.throws(() => parseCampaign('smoke', { PERF_DATASET_USERS: '201' }));
});

test('campaign bounds reject oversized duration, VUs, allocation, stages, dataset and workloads', () => {
  for (const env of [
    { PERF_MEASURE_DURATION: '5h' },
    { PERF_MEASURE_DURATION: '0s' },
    { PERF_VUS: '31' },
    { PERF_MAX_ALLOCATED_VUS: '31' },
    { PERF_DATASET: 'unbounded' },
    { PERF_JOURNEYS: 'marketplace,external' },
    { PERF_PROGRESSIVE_STAGES: '[{"vus":8,"duration":"10s"},{"vus":4,"duration":"10s"}]' },
    { PERF_PROGRESSIVE_STAGES: '[{"vus":31,"duration":"10s"}]' },
    {
      PERF_PROGRESSIVE_STAGES:
        '[{"vus":1,"duration":"1h"},{"vus":2,"duration":"1h"},{"vus":3,"duration":"1h"},{"vus":4,"duration":"1h"},{"vus":5,"duration":"1h"},{"vus":6,"duration":"1h"}]',
    },
  ])
    assert.throws(() => parseCampaign('load', env));
});

test('arrival and progressive configurations reject ignored phase durations', () => {
  assert.throws(() =>
    parseCampaign('load', { PERF_ARRIVAL_RATE: '5', PERF_WARMUP_DURATION: '1m' }),
  );
  assert.throws(() =>
    parseCampaign('load', {
      PERF_PROGRESSIVE_STAGES: '[{"vus":2,"duration":"20s"}]',
      PERF_COOLDOWN_DURATION: '1m',
    }),
  );
});

test('external and production targets reject during side-effect-free parsing', () => {
  assert.throws(() => parseCampaign('load', { PERF_TARGET_URL: 'https://example.com' }));
  assert.throws(() => parseCampaign('load', { PRODUCTION_PERF_ORIGIN: 'https://nasj.example' }));
  assert.throws(() => parseCampaign('smoke', { PERF_MODEL_ENABLED: 'yes' }));
});
