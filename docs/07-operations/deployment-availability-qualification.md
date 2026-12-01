# Deployment availability correction qualification

Status: **disposable executable prototype implemented and initially exercised; not qualified for production or AI-P2**. See [AI-P2.1 executable prototype evidence](ai-p2.1-executable-prototype-evidence.md).

This workstream is separate from website PR #270 and AI backend PR #3. The production
`scripts/deploy/deploy.sh`, D5 artifact/attestation verification, release authorization,
migration approval, backup hook, and automatic CD remain unchanged. Do not activate this
prototype in production until it has independent review and the complete disposable
acceptance matrix passes.

## Root cause

The accepted matched run used the same deployment and backup without assistant load and
still recorded 4 failed API readiness probes and 1 failed website probe. Failures occurred
during API restart. This points to the existing stop-then-start cutover as a contributor;
it does not establish that the assistant or its resources caused the failures. The prior
measurements used a synthetic website fixture and a single run per scenario, so they do
not qualify either the website or a correction.

## Prototype architecture

Keep the current systemd, Nginx, versioned release directories, and D5 artifact flow.
After the normal D5 process has independently verified the exact artifact, provenance,
authorization, schema compatibility, and any required verified backup/migration approval:

1. Under the existing deployment lock, select the inactive slot (blue/green) and allocate
   private API and web ports. Start both candidate services from the immutable release;
   leave current Nginx routes and the old services untouched.
2. Poll candidate API readiness (including PostgreSQL) and web readiness on loopback.
   Reject a candidate that does not become ready before the fixed deadline.
3. Prepare an Nginx route include for both candidate ports. Atomically switch the include
   symlink, run `nginx -t`, and restore the old include if validation fails.
4. Reload Nginx gracefully only after explicit release authorization and candidate
   readiness. Verify public web and API probes. On any failure, restore the prior include,
   validate it, reload, and verify the previous release.
5. Stop the single worker before changing its release, then start and verify exactly one
   worker after the traffic switch. Do not start a second worker during candidate warmup.
6. Keep old API/web services alive until Nginx's pre-reload worker PIDs have exited or a
   bounded drain deadline expires. On drain timeout, preserve both releases and require
   operator review; do not force-kill active streams. Retain the prior release for rollback.

The deployment state must be durable before each externally visible transition. On restart,
the recovery unit takes the deployment lock, inspects the recorded phase and live Nginx
route, and either finishes verification or restores the last known-good route. Ambiguous
state fails closed for subsequent deployments. No database rollback is attempted. Schema
changes must remain expand-contract compatible with both releases; migrations keep the D5
authorization and fresh backup gates.

The executable prototype uses one-shot recovery on boot, regenerates volatile slot
environment files from retained immutable releases, and keeps old API/web units until old
Nginx worker PIDs exit or the bounded drain deadline expires. The prototype was exercised
with packaged NASJ releases. It did not include an application SSE endpoint or a long-running
stream in this initial phase, so streaming completion remains unqualified.

## Capacity decision

Do not infer that two simultaneous application releases fit FelCloud from the initial
2-vCPU, 3,936-MiB trial. The executable prototype measured dual-release cgroup peaks, but
only one matched steady baseline and a small number of cutover/fault runs exist; there is no
five-trial distribution or AI workload. The AI-P2 gate therefore remains failed.
If measured overlap exceeds the safety reserve, evaluate serial prewarming of static web
assets, deferring the worker restart until after route verification, or a short bounded
maintenance cutover with a readiness-preserving edge response. None is qualified here.

## Required qualification and report

Use one disposable Ubuntu 24.04 guest with 2 vCPU and 3,936 MiB RAM, the same database
snapshot, request mix/rate, backup operation, load duration, and warmup for all scenarios.
Collect five trials each for steady website, steady website plus assistant load, deployment
and backup without assistant load, and deployment/backup plus assistant load. Restore the
same pinned synthetic PostgreSQL fixture before every comparable trial. Preserve the
original zero-failed-readiness, zero-OOM, zero-failed-PostgreSQL-probe, verified-backup/
restore, and website-p95-within-10%-of-matched-baseline gates. Do not average away a failed
trial.

For the current synthetic navigation mix, keep scheduled request arrivals and the six test
actors fixed. Public homepage requests use a separate bounded queue and carry no actor cookie;
they do not acquire an authenticated actor lock. Authenticated endpoints and assistant
requests retain per-actor serialization. Do not change offered rate, routes, deadlines, or
accounting to improve a latency result. Record scheduled-arrival-to-completion latency,
driver queue wait, HTTP time to response headers, HTTP body time, and per-route p50/p95/p99.
Keep scheduled-arrival-to-completion latency as the acceptance metric.

Each trial must include website p50/p95/p99, readiness failures and exact cutover duration,
stream completions/interruption, PostgreSQL latency/connections, CPU, memory and I/O
pressure, queue depth/oldest age, broker/worker usage, backup and isolated restore result.
Report the assistant increment against the matching deployment-and-backup control.

The five-second 25 ms cutover number is an exploratory diagnostic only. It does not replace
the 10% full-window p95 gate or retroactively qualify a trial. Report aligned five-second
route distributions separately and retain the raw request rows and phase telemetry.

Fault injection must cover API/web startup and readiness, invalid Nginx config, process
interruption at every persisted phase, long-running streams, worker singleton ownership,
duplicate/stale artifact, automatic rollback, reboot recovery, migration authorization,
backup-hook failure, resource exhaustion, and known-good accessibility. Record raw per-trial
data and exact source/artifact digests. Hosted CI must run on the dedicated availability
branch; it does not replace guest qualification.

## Runbook boundary

AI provisioning remains synthetic only. Keep `ASSISTANT_LIVE_ENABLED=false`, keep
`INFRA_WORKFLOW_ENABLED` unset, leave D6 unmerged, and do not provision RabbitMQ in
production or choose an inference provider. AI-P2 approval still requires the repeated
capacity qualification. Do not mix deployment helpers into PR #270 or PR #3.
