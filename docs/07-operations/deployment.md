# Production deployment and recovery

GitHub Actions runs quality, security, integration, browser and build checks. A successful
main build packages the application with its locked dependencies and smoke-tests the extracted
release with disposable PostgreSQL 16. The deployment job uses the same artifact ID and
SHA-256. The server runs the existing systemd services and does not build from source.

GitHub requires the aggregate `required` check on main, including for administrators.
Maintainers can review and merge their own pull requests after CI passes. Force pushes and
deletion are disabled. Keep `PRODUCTION_DEPLOY_ENABLED` unset through qualification. The production
Environment restricts deployment to main and holds the dedicated SSH credentials and endpoint
variables. Verify the digest from the reviewed build before authorizing deployment.

## Server preparation

Verify an off-host Neon PostgreSQL recovery point by restoring it to an isolated PostgreSQL 16
instance. Keep encrypted archive history on the dedicated local backup filesystem. Schedule the cutover after that drill. Preserve the existing database, Nginx, TLS,
systemd units and runtime configuration. Use the verified template in
[deploy.conf.example](../../deploy/deploy.conf.example). Never overwrite existing secrets with
template values.

Install the following files from the reviewed revision as root-owned, mode 0755:

- `scripts/deploy/deploy.sh` at `/usr/local/sbin/nasj-deploy`.
- `scripts/deploy/extract-release.py` at `/usr/local/libexec/nasj-extract-release.py`.
- `scripts/deploy/ssh-command.sh` at `/usr/local/libexec/nasj-ssh-command`.

Create root-owned `/etc/nasj` mode 0711 and put the root-owned deploy config there at mode
0600. Create root-owned `/etc/nasj/releases`, `/etc/nasj/approvals`, `/var/lib/nasj-deploy`
and `/var/lib/nasj-deploy/logs` at mode 0700. Create `/srv/nasj-releases` at mode 0755 on the
same filesystem as `/srv`. Copy existing runtime and migration credentials privately
to the configured paths with mode 0640 and separate runtime and migration groups. The runtime
database role needs read access to migration history and must lack schema ownership.

Use a dedicated SSH user and the public half of the Actions key. Keep its authorized keys
in a root-owned path. Prefix the key with
`restrict,command="/usr/local/libexec/nasj-ssh-command"`. Disable password login, TTY and
forwarding for that user in sshd. The only sudo permission is
`nasj-deploy ALL=(root) NOPASSWD: NOSETENV: /usr/local/sbin/nasj-deploy *`, with
`env_reset`. Validate with `visudo -c` and `sshd -t`. Test restricted key behavior and
administrator access before the cutover.

## Adoption and release

Hold the lock at `/var/lib/nasj-deploy/deploy.lock`. Confirm the previous release path,
then stop the worker, API and web. Move the existing real `/srv/nasj` directory to an
unused path under `/srv/nasj-releases` and link `/srv/nasj` to it. Start API and web,
verify local API and web readiness plus public HTTPS readiness, then start and verify
the worker. If adoption fails, restore the original directory path and restart the
original services before proceeding.

Authorize the exact reviewed artifact by writing `sha256:ARTIFACT_SHA256` into
`/etc/nasj/releases/FULL_SHA`. Once the host and governance checks are complete, set
`PRODUCTION_DEPLOY_ENABLED=true` for eligible main runs. For attested retries, check eligibility of the original producing attempt before
reusing an available artifact.

For pending migrations, additionally record
`expand-contract PREVIOUS_FULL_SHA sha256:ARTIFACT_SHA256` in
`/etc/nasj/approvals/FULL_SHA`. Review compatibility with both app versions. Install
a root-owned executable `/etc/nasj/backup-before-migrate` that accepts the candidate SHA
and succeeds only after creating a fresh verified off-host Neon recovery point for that release.
It also verifies the encrypted archive on the dedicated local filesystem. A missing or failed
hook blocks migration even if the local archive succeeded. Deployment never reverses database migrations.

## Deployment log retention

The helper opens a unique root-only log (0600) in
`/var/lib/nasj-deploy/logs` while holding the deployment lock. The state and
log directories must both be root:root 0700; symlinks and writable parents
are rejected. The log path is fixed, so it needs no `deploy.conf` change.
Keep any historical `/var/log/nasj-deploy` logs in place.

Each capture is limited to 1 MiB. The helper blocks new deployments once
the log directory reaches 59 MiB or 1,019 entries, reserving room for the
next attempt within a 64 MiB and 1,024-entry budget. There is no automatic
deletion. If the budget is reached, archive selected historical logs to
protected storage under the deployment lock, verify the archive before
moving any originals, and retry only after review. Never move the lock,
pending marker, or other deployment state into the log directory.

## Recovery

The deploy helper attempts application rollback on restart, readiness or worker failure.
Inspect protected deployment logs in `/var/lib/nasj-deploy/logs` and the three service journals, and verify HTTPS
readiness and worker status. A failed rollback or interrupted switch requires an operator.
Under the deployment lock, inspect `/var/lib/nasj-deploy/pending` for previous and candidate
paths. If there is no pending marker, use the recorded `previous` path and check it
against the live symlink. Confirm the rollback target is under `/srv/nasj-releases`
and compatible with the current schema. Stop the worker, atomically replace the live link
using a temporary symlink beside it, restart API and web, and verify local and public
readiness before starting the worker. Reconcile the current and previous state files and
archive the pending marker only after verification. Investigate migration state separately
when failure occurred during migration.

See [infrastructure qualification](infrastructure-qualification.md) for the audit, Ansible, backup, and cutover procedures.

### Automatic delivery evidence

For an attested production release, record the protected-main commit, CI run
and attempt, immutable artifact ID and bundle SHA-256. Check the active release
and public readiness before closing the deployment record.

Record the SSH credential preflight result and the previous release target
when qualifying a change to automatic delivery.

The 27 November 2026 production release and its migration backup/postflight
evidence are recorded in [the deployment evidence record](../engineering/evidence/production-deployment-2026-11-27/README.md).

### Attested deployment transaction and retry rules

The installed `nasj-deploy` helper is administrator-managed. A release does not
replace or upgrade the helper before it executes; installing a helper requires a
separate, reviewed host-maintenance action.

The attested flow verifies the release attestation first, then checks release and
migration authorization, schema compatibility, and the required backup. It
revalidates the protected main HEAD, durably writes the D5 transaction, atomically
publishes the provenance claim, and only then starts a migration or activation.
The claim is built in a private temporary directory, its digest is synchronized,
and the completed directory is atomically renamed into place before synchronizing
the claims directory. A published claim is never automatically deleted.

When production reports `MIGRATION_AUTHORIZATION_REQUIRED`, verify the active
release SHA on the host and take the candidate SHA and bundle digest from the
verified release job. Record the approval as a regular `root:root` file with mode
`0600`. The verifier accepts an artifact only while its producing attempt is
in progress or after that attempt succeeds. A failed deploy can mark the
producing attempt failed even though the required CI and release jobs passed.
If the candidate has no claim or pending transaction, rerun the full workflow
and record approval for the newly attested digest before the deploy job runs.
If a different bundle was staged for the same SHA, hold the deployment lock
and retain the old bundle and approval outside the candidate path before
recording the new approval.

Older helpers could publish the claim before checking migration authorization.
If a failed candidate has a claim and no pending transaction, preserve the claim,
install the reviewed helper through the maintenance procedure below, and use a
new protected-main SHA with an approval for its newly attested bundle.

| Interruption point | Durable evidence | Safe next step |
| --- | --- | --- |
| Before D5 transaction | No pending marker and no claim | Correct the preflight failure. Check the producing attempt's eligibility before reusing its artifact. Attestation, authorization, backup and main HEAD are checked again. |
| After D5 persistence, before claim publication | D5 pending; no published claim | Stop automatic deployment. Use D5 recovery with explicit migration classification and backup comparison. If recovery proves no effect and clears D5, retry only after authorization checks pass. |
| During claim staging, before atomic rename | D5 pending; an unpublished `.claim-*` staging directory may remain | Treat as pending D5 recovery. Staging directories do not authorize a release. Do not delete or promote one manually. |
| During/after atomic claim publication | D5 pending; claim may be absent or complete for the exact digest | Use D5 recovery and inspect the claim. Never remove it. If migration is reconciled as no-effect while the claim remains consumed, issue a newly authorized release SHA for a retry. |
| After claim, before/during migration | D5 `migration_running`; exact claim retained | Explicitly classify as never-started, rolled-back, post-backup writes, partial, or completed. Compare against the release-bound backup; retain D5 on ambiguity. Do not rerun Prisma directly. |
| Migration complete, before activation | D5 `migration_complete`; claim retained | Require explicit `completed_unrecorded` recovery authorization and verify the candidate schema before resuming activation. |
| During blue-green activation | D5 `activating`; claim retained; route and services may be mixed | Run the blue-green recovery guard under the D5 lock. It reconciles a ready candidate or restores the old slot, retaining pending state if any postcondition is ambiguous. |
| Healthy same-SHA delivery | Matching claim, current pointer, release digest, and healthy app/worker | Idempotent no-op. A consumed SHA that is not the exact healthy current release is rejected as replay. |

The recovery tool may clear a transaction only after its evidence-specific checks
and explicit operator classification. A retry with a consumed claim is not
permitted merely because recovery found no migration effect; use a new approved
artifact SHA instead.

### Production helper installation and rollback

Do not assume that a newly merged release updates the running helper. The helper
is outside the application archive. Install it only after review/merge and a
separate production maintenance authorization; do not combine installation with
the next deployment invocation.

For the reviewed helper from this PR, verify the source file against the approved
commit and checksum before connecting to production:

```sh
sha256sum scripts/deploy/deploy.sh
bash -n scripts/deploy/deploy.sh
```

The expected SHA-256 for the reviewed helper source is
`d8d3d36111716859d106059f0ef449ec6f3c018271f4aff84e0822f419f8e41d`. On the
server, a root-authorized operator should acquire
`/var/lib/nasj-deploy/deploy.lock`, confirm there is no
`/var/lib/nasj-deploy/pending`, and verify the currently healthy release and
services. The deployment SSH user cannot perform this installation. The operator
should then:

1. Copy the existing `/usr/local/sbin/nasj-deploy` to a root-only backup outside
   the application release tree; record its SHA-256 and verify it is the known
   installed version (`090bd2c35c294eb5ebb24448833e8fa5e68bd905f0aff69936030995641b6d19`).
2. Copy the reviewed helper to a temporary file in `/usr/local/sbin`, set
   `root:root` ownership and mode `0755`, and verify its checksum equals the
   approved PR source checksum.
3. Run `bash -n` on the staged file, atomically rename it to
   `/usr/local/sbin/nasj-deploy`, then `sync -f /usr/local/sbin`.
4. Verify the installed checksum and `root:root` mode `0755` with `sha256sum`
   and `stat`. Run no deployment as part of installation.

This requires a separately authorized root filesystem write to exactly
`/usr/local/sbin/nasj-deploy`; the SSH deployment user and release transport
credential do not authorize helper installation. It does not require restarting
application services. If verification fails before any deployment starts,
restore the recorded prior helper through a same-directory temporary file and
atomic rename, verify the prior checksum and `root:root` mode `0755`, and leave
the application services untouched. If a deployment has started or D5 state is
pending, do not roll the helper back until an operator has reconciled that
transaction and authorized the helper rollback.
