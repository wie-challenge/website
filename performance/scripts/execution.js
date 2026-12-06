import { loopbackOrigin } from '../config/environments.js';
import { advancedGate } from './advanced-gate.js';

const MAX_QUALIFICATION_AGE_MS = 5 * 60 * 1000;

export function validateQualification(report, expectedRevision, now = Date.now()) {
  if (!report || typeof report !== 'object')
    throw new Error('Preflight report is missing or malformed.');
  if (
    report.revision !== expectedRevision ||
    report.dirty !== false ||
    report.candidate?.cleanCommittedHead !== true
  )
    throw new Error('Preflight candidate revision is dirty or stale.');
  const captured = Date.parse(report.capturedAt);
  if (!Number.isFinite(captured) || captured > now || now - captured > MAX_QUALIFICATION_AGE_MS)
    throw new Error('Preflight report is missing, malformed, or stale.');
  if (report.productionIsolation?.productionTargetConfigured !== false)
    throw new Error('Preflight detected an unauthorized production target.');
  const budgets = report.resourceBudgets;
  const requiredBudgets = [
    budgets?.apiCpu,
    budgets?.databaseCpu,
    budgets?.k6Cpu,
    budgets?.apiMemoryMb,
    budgets?.databaseMemoryMb,
    budgets?.k6MemoryMb,
    budgets?.totalCpu,
    budgets?.totalMemoryBytes,
  ];
  if (
    budgets?.valid !== true ||
    requiredBudgets.some((value) => !Number.isFinite(value) || value <= 0) ||
    report.cgroup?.version !== 2 ||
    !(report.cgroup.cpuQuota > 0) ||
    !(report.cgroup.memoryMaxBytes > 0) ||
    report.cgroup.cpuQuota < budgets.apiCpu ||
    report.cgroup.memoryMaxBytes < budgets.apiMemoryMb * 1024 ** 2 ||
    report.docker?.cgroupVersion?.stdout !== '2'
  )
    throw new Error('Preflight did not verify enforceable resource limits.');
  const availableMemory = report.memoryBytes?.MemAvailable;
  const logicalCpus = report.cpu?.logical;
  const freeDisk = report.disk?.availableBytes;
  if (
    !Number.isFinite(availableMemory) ||
    !Number.isFinite(logicalCpus) ||
    !Number.isFinite(freeDisk) ||
    !Array.isArray(report.cpu?.loadAverage) ||
    !Number.isFinite(report.cpu.loadAverage[0]) ||
    !Array.isArray(report.containers) ||
    !Number.isFinite(report.swapActivity?.pagesIn) ||
    !Number.isFinite(report.swapActivity?.pagesOut) ||
    budgets.totalCpu > Math.max(1, logicalCpus - 2) ||
    budgets.totalMemoryBytes > availableMemory * 0.6 ||
    availableMemory < 32 * 1024 ** 3 ||
    logicalCpus < (report.campaign?.selectedTier === 'extended' ? 12 : 8) ||
    freeDisk < 100 * 1024 ** 3 ||
    report.cpu.loadAverage?.[0] > logicalCpus * 0.3 ||
    report.containers?.length !== 0 ||
    report.swapActivity?.pagesIn !== 0 ||
    report.swapActivity?.pagesOut !== 0
  )
    throw new Error('Preflight host headroom or isolation evidence is malformed or insufficient.');
  if (
    report.qualification?.eligible !== true ||
    !Array.isArray(report.qualification.reasons) ||
    report.qualification.reasons.length
  )
    throw new Error('Preflight did not qualify this runner.');
  return report;
}

export function validateTargets(campaign, env) {
  if (campaign.target) loopbackOrigin(campaign.target);
  if (env.PERF_TARGET_URL && !campaign.target)
    throw new Error('Performance target was not validated.');
  if (env.PRODUCTION_PERF_ORIGIN || env.PERF_PRODUCTION_ORIGIN)
    throw new Error('Production targets are prohibited by this launcher.');
}

export async function authorizeExecution(campaign, env, deps) {
  validateTargets(campaign, env);
  if (campaign.advanced && env.PERF_APPROVE_ADVANCED !== 'yes')
    throw new Error('Explicit PERF_APPROVE_ADVANCED=yes approval is required.');

  let qualification = null;
  if (campaign.advanced) {
    qualification = validateQualification(
      await deps.preflight(),
      deps.revision,
      deps.now?.() ?? Date.now(),
    );
  }
  const gate = advancedGate({
    approved: !campaign.advanced || env.PERF_APPROVE_ADVANCED === 'yes',
    qualification: campaign.advanced
      ? qualification?.qualification
      : { eligible: true, reasons: [] },
  });
  if (!gate.allowed) throw new Error(gate.reasons.join(' '));

  const limits = await deps.applyLimits(campaign, qualification);
  return { qualification, limits };
}

export async function orchestrateExecution(campaign, env, deps) {
  const authorization = await authorizeExecution(campaign, env, deps);
  let resources;
  try {
    resources = await deps.initialize(authorization.limits, campaign);
    return await deps.execute(resources, campaign);
  } finally {
    await deps.cleanup(resources, campaign);
  }
}
