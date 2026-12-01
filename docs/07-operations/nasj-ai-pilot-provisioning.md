# NASJ AI pilot provisioning gate

This deployment-availability runbook supplements the synthetic AI pilot instructions. It
does not authorize production changes, live replies, or unattended AI deployment.

## Current decision

AI-P1 contract qualification is accepted. AI-P2 capacity remains **unqualified** because the
website latency and readiness gates failed. The matched no-assistant deployment control
also failed readiness, which makes the current website cutover a likely contributor but
does not prove an AI resource bottleneck. Do not provision RabbitMQ in production, enable
`ASSISTANT_LIVE_ENABLED`, set `INFRA_WORKFLOW_ENABLED`, merge D6, or select an inference
provider.

## Before any capacity decision

Use the standalone [deployment availability qualification](deployment-availability-qualification.md)
workstream, [P2.1 prototype evidence](ai-p2.1-executable-prototype-evidence.md), and
[P2.2/P2.3 native qualification evidence](ai-p2.2-p2.3-native-qualification-evidence.md).
The executable prototype remains disposable and is not production qualified. The initial
four native load cases have now been run once each. Both deployment-and-backup cases failed
the website p95 limit, and assistant load added a further 12.8% p95 over the matched
deployment control. Do not start the 20-trial matrix until the latency impact is diagnosed
and corrected and the release-bound backup path is qualified. The existing D5 attestation,
artifact digest, replay protection, exact-release
authorization, migration approval and verified backup requirements remain mandatory. A
blue-green prototype is not a replacement for those gates or for the existing production
deployment helper.

The 2026-11-26 exploratory rate-matched follow-up is recorded in the [P2.2/P2.3 evidence](ai-p2.2-p2.3-native-qualification-evidence.md#2026-11-26-rate-matched-optimization-follow-up). One 36-request/s steady trial showed no assistant p95 increment. The attempted backup trials did not overlap the measured arrivals consistently and are not valid backup/load evidence. A separate overlapping cutover run returned 15 HTTP 429 responses after traffic switched and exceeded the p95 threshold. These single trials used a database that was not reset between scenarios and do not qualify capacity. Do not apply the experimental CPUWeight/IOWeight profile or advance to the 20-trial matrix based on them.

A later 60-second repeat did overlap the local encrypted nightly backup with the 36-request/s workload and 30 assistant streams; it completed without errors or drops at 8.00 ms website p95. This is one exploratory sample on the evolving database, not release-bound off-host backup qualification or a repeated deployment acceptance result. See the evidence addendum before drawing conclusions.

Run five matched trials for each of the four required scenarios: steady website; steady
website plus assistant load; deployment and backup without assistant load; and deployment,
backup plus assistant load. Use the same FelCloud-equivalent 2-vCPU/3,936-MiB guest, data,
request mix/rate, backup/restore procedure, warmup and duration. Report every trial and
preserve the original acceptance thresholds: zero readiness failures, zero OOM, zero failed
PostgreSQL probes, successful backup and isolated restore, and website p95 no more than 10%
above the matched steady baseline. Report assistant overhead against the matched deployment
and backup control. Do not qualify on averages if any trial fails a gate.

Before provisioning, retain raw logs and exact tested source/artifact digests; verify rollback,
reboot recovery, migration authorization, worker singleton ownership, streaming connection
drain and resource-exhaustion behavior. A local package smoke test or hosted CI result does
not replace those guest trials.

When and only when the availability correction passes the independent review and every
trial-level gate passes, request the separate AI-P2 acceptance decision. This document does
not record that approval.

### Disposable qualification resource checks

Before restoring the fixture or starting a trial, hold the workspace and guest-wide
qualification locks, check available bytes and inodes on the release and database
filesystems, and inspect `rabbitmq-diagnostics -q alarms`. Record the values with the
trial. The disposable controller also refuses deployment below 5 GiB free or 10,000 free
inodes on its release filesystem, or when broker alarm status is unhealthy or unavailable.
Its check is a minimum guard; release extraction must also have enough room for the actual
archive. These checks do not change RabbitMQ's disk or memory thresholds.

If space is insufficient, preserve the current, candidate, rollback and pending releases,
backup archives and evidence. The existing deployment helper intentionally retains failed
and staged releases. Under the qualification and controller locks, an operator may remove
only a specifically identified synthetic release after checking all controller state,
pending markers, active links and D5 current/previous references, and verifying that its
matching archive remains intact. Record the identity, archive digest and checks. Do not
apply disposable cleanup to production paths.

An alarm may block AMQP publication even when the broker process is running. Record alarm
state and connection states, including blocked publishers, alongside bounded request and
publisher-confirmation outcomes. Wait for alarm clearance and verify a later assistant
request before resuming trials. Never treat an injected fault response as a normal workload
success; a cancelled or interrupted load run retains its `.partial` evidence and
`incomplete` status and does not count toward the matrix.

In the disposable fault test, stopping RabbitMQ also stopped the dependent assistant
worker; restarting RabbitMQ alone did not restart it. For a tested recovery, start the
broker and worker, wait until the assistant queue reports a consumer, and verify a
subsequent assistant stream. A systemd `active` state alone does not prove that the
consumer is registered. Apply service actions only within the operator's approved scope.
