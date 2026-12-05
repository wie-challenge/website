import { integer, loopbackOrigin, maximumVUs } from './environments.js';
import { breakpoint } from '../profiles/breakpoint.js';
import { load } from '../profiles/load.js';
import { smoke } from '../profiles/smoke.js';
import { soak } from '../profiles/soak.js';
import { spike } from '../profiles/spike.js';
import { stress } from '../profiles/stress.js';

const profiles = { smoke, load, stress, spike, soak, breakpoint };
const datasets = new Set(['small', 'medium', 'large']);
const workloadNames = new Set(['read', 'marketplace', 'commercial', 'inventory']);

function duration(value, name, fallback, maximumSeconds) {
  if (value === undefined || value === '') return fallback;
  const match = /^(\d+)(s|m|h)$/.exec(value);
  if (!match) throw new Error(`${name} must use seconds, minutes, or hours`);
  const amount = Number(match[1]);
  const seconds = amount * { s: 1, m: 60, h: 3600 }[match[2]];
  if (seconds > maximumSeconds) throw new Error(`${name} exceeds its maximum duration`);
  return `${amount}${match[2]}`;
}

function seconds(value) {
  const match = /^(\d+)(s|m|h)$/.exec(value);
  return Number(match[1]) * { s: 1, m: 60, h: 3600 }[match[2]];
}

function stages(value, maxAllocatedVUs) {
  if (!value) return null;
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('PERF_PROGRESSIVE_STAGES must be a JSON array');
  }
  if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > 12)
    throw new Error('PERF_PROGRESSIVE_STAGES must contain 1 to 12 stages');
  let previous = 0;
  return parsed.map((stage, index) => {
    if (
      !stage ||
      !Number.isInteger(stage.vus) ||
      stage.vus < previous ||
      stage.vus > maxAllocatedVUs
    )
      throw new Error(`PERF_PROGRESSIVE_STAGES[${index}].vus must increase within the allocation`);
    const stageDuration = duration(
      stage.duration,
      `PERF_PROGRESSIVE_STAGES[${index}].duration`,
      '',
      3600,
    );
    if (!stageDuration || seconds(stageDuration) < 10)
      throw new Error('Each progressive stage must last at least 10 seconds');
    previous = stage.vus;
    return { target: stage.vus, duration: stageDuration };
  });
}

export function parseCampaign(profileName, env = process.env) {
  const base = profiles[profileName];
  if (!base) throw new Error('Unknown performance profile');
  if (env.PERF_MODEL_ENABLED === 'yes')
    throw new Error('Model-enabled campaigns are not supported in this phase');
  const dataset = env.PERF_DATASET || 'small';
  if (!datasets.has(dataset)) throw new Error('Unknown performance dataset');
  const datasetUsers = integer(env.PERF_DATASET_USERS, 'PERF_DATASET_USERS', 0, 1, 200);
  const maxAllocatedVUs = integer(
    env.PERF_MAX_ALLOCATED_VUS,
    'PERF_MAX_ALLOCATED_VUS',
    maximumVUs,
    1,
    maximumVUs,
  );
  const vus = integer(env.PERF_VUS ?? env.PERF_MAX_VUS, 'PERF_VUS', base.vus, 1, maxAllocatedVUs);
  const arrivalRate = integer(env.PERF_ARRIVAL_RATE, 'PERF_ARRIVAL_RATE', 0, 1, 100);
  const warmup = duration(env.PERF_WARMUP_DURATION, 'PERF_WARMUP_DURATION', '0s', 1800);
  const cooldown = duration(env.PERF_COOLDOWN_DURATION, 'PERF_COOLDOWN_DURATION', '0s', 1800);
  const defaultMeasurement =
    base.duration ??
    (base.stages ? `${Math.ceil(base.stages.reduce((n, [d]) => n + seconds(d), 0))}s` : '30s');
  const measurement = duration(
    env.PERF_MEASURE_DURATION ?? env.PERF_DURATION,
    'PERF_MEASURE_DURATION',
    defaultMeasurement,
    14400,
  );
  const measurementCustomized = Boolean(env.PERF_MEASURE_DURATION || env.PERF_DURATION);
  if (seconds(measurement) < 1)
    throw new Error('PERF_MEASURE_DURATION must be at least one second');
  const progressiveStages = stages(env.PERF_PROGRESSIVE_STAGES, maxAllocatedVUs);
  if (vus > maxAllocatedVUs) throw new Error('PERF_VUS exceeds PERF_MAX_ALLOCATED_VUS');
  if (arrivalRate && profileName !== 'load')
    throw new Error('Arrival-rate mode requires the load profile');
  if (progressiveStages && arrivalRate)
    throw new Error('Progressive stages cannot be combined with arrival-rate mode');
  if (progressiveStages && (env.PERF_MEASURE_DURATION || env.PERF_DURATION))
    throw new Error('Progressive stages define their own measurement duration');
  const totalDuration =
    seconds(warmup) +
    seconds(measurement) +
    seconds(cooldown) +
    (progressiveStages || []).reduce((total, stage) => total + seconds(stage.duration), 0);
  if (totalDuration > 18000) throw new Error('Campaign duration exceeds the five-hour maximum');
  if (arrivalRate && (seconds(warmup) || seconds(cooldown)))
    throw new Error('Arrival-rate campaigns currently use measurement duration only');
  if (progressiveStages && (seconds(warmup) || seconds(cooldown)))
    throw new Error('Progressive stages define their own campaign duration');
  const workload = (env.PERF_JOURNEYS || 'read').split(',').map((name) => name.trim());
  if (workload.length === 0 || workload.some((name) => !workloadNames.has(name)))
    throw new Error('PERF_JOURNEYS contains an unsupported workload');
  const target = env.PERF_TARGET_URL || null;
  if (target) loopbackOrigin(target);
  if (env.PRODUCTION_PERF_ORIGIN || env.PERF_PRODUCTION_ORIGIN)
    throw new Error('Production performance targets are not authorized by the isolated launcher');
  const custom = Boolean(
    env.PERF_WARMUP_DURATION ||
      env.PERF_COOLDOWN_DURATION ||
      env.PERF_MEASURE_DURATION ||
      env.PERF_DURATION ||
      env.PERF_VUS ||
      env.PERF_MAX_VUS ||
      env.PERF_ARRIVAL_RATE ||
      env.PERF_PROGRESSIVE_STAGES ||
      env.PERF_MAX_ALLOCATED_VUS ||
      env.PERF_DATASET_USERS ||
      (dataset !== 'small' && env.PERF_DATASET) ||
      env.PERF_JOURNEYS,
  );
  const advanced =
    !['smoke', 'load'].includes(profileName) ||
    custom ||
    vus > 4 ||
    dataset !== 'small' ||
    arrivalRate > 0 ||
    Boolean(progressiveStages);
  return {
    profile: profileName,
    dataset,
    datasetUsers,
    vus,
    maxAllocatedVUs,
    warmup,
    measurement,
    measurementCustomized,
    cooldown,
    arrivalRate,
    progressiveStages,
    workload,
    target,
    advanced,
  };
}

export function k6Scenario(campaign) {
  if (
    campaign.profile === 'smoke' &&
    !campaign.progressiveStages &&
    !campaign.arrivalRate &&
    !seconds(campaign.warmup) &&
    !seconds(campaign.cooldown) &&
    campaign.measurement === '30s'
  )
    return { ...smoke, vus: campaign.vus };
  if (campaign.arrivalRate)
    return {
      executor: 'constant-arrival-rate',
      rate: campaign.arrivalRate,
      timeUnit: '1s',
      preAllocatedVUs: campaign.vus,
      maxVUs: campaign.maxAllocatedVUs,
      duration: campaign.measurement,
    };
  const base = profiles[campaign.profile];
  if (
    base.stages &&
    !campaign.progressiveStages &&
    !campaign.measurementCustomized &&
    !seconds(campaign.warmup) &&
    !seconds(campaign.cooldown)
  )
    return {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: base.stages.map(([stageDuration, fraction]) => ({
        duration: stageDuration,
        target: Math.ceil(campaign.vus * fraction),
      })),
    };
  if (campaign.progressiveStages)
    return { executor: 'ramping-vus', startVUs: 0, stages: campaign.progressiveStages };
  const stages = [];
  if (seconds(campaign.warmup) > 0)
    stages.push({ duration: campaign.warmup, target: campaign.vus });
  stages.push({ duration: campaign.measurement, target: campaign.vus });
  if (seconds(campaign.cooldown) > 0) stages.push({ duration: campaign.cooldown, target: 0 });
  return stages.length === 1
    ? { executor: 'constant-vus', vus: campaign.vus, duration: campaign.measurement }
    : { executor: 'ramping-vus', startVUs: 0, stages };
}
