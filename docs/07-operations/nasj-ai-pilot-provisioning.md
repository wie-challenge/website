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
