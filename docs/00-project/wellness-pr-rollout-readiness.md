# Wellness PR qualification and rollout readiness

This runbook records a safe review and merge sequence for website #307/#308, AI #10,
and IoT #5. It does not authorize a merge, production migration, deployment, physical
telemetry, or model activation.

## Hosted E2E access to the private IoT repository

The website E2E checks out the exact IoT simulator commit
`2b396f17fb64caa267ab3e5b0b6616dbb8f72f29`. The workflow must retain this real
simulator dependency. Configure one of these owner-managed credentials in the
`wie-challenge/website` repository:

1. **Preferred: GitHub App.** Install an App only on `wie-challenge/iot`, grant it
   **Contents: read-only**, and configure repository variable `NASJ_IOT_APP_ID` plus
   secret `NASJ_IOT_APP_PRIVATE_KEY`. The workflow mints an installation token scoped
   to the `iot` repository and that permission. The token is short-lived, masked by the
   token action, removed from checkout git configuration, and revoked by the action's
   post step.
2. **Fallback: fine-grained token.** If an appropriate App cannot be installed, an
   owner may create `NASJ_IOT_READ_TOKEN`, restricted to the single `iot` repository
   with **Contents: read-only**. Set an expiration and rotate it through the normal
   owner-controlled process.

The workflow accepts only a complete App configuration or the fallback token. It
fails before checkout with a specific error when credentials are absent or the App
configuration is partial. Do not put token values in Actions variables, command-line
arguments, logs, artifacts, or Git. The website repository currently has no configured
IoT credential; hosted E2E therefore cannot pass until an owner performs this setup.
AI #10 also checks out this pinned IoT commit in its manually dispatched artifact-backed
qualification job. Configure the same least-privilege credential in `ai-backend` before
enabling that job; the default AI 3.12/3.14 checks do not need the IoT checkout.

## Review and merge order

All merges require completed required checks, independent review, and the relevant
authorization. Safe dependency order after those gates are satisfied:

1. **IoT #5** — simulator transfer evidence and disabled-by-default firmware sync
   policy. It supplies the exact simulator commit consumed by the website E2E. This
   PR does not qualify physical transport or authorize telemetry.
2. **AI #10** — dataset integrity, artifact retrieval hooks, qualification proposal,
   and synthetic monitoring. The artifact-backed job remains skipped until a trusted
   durable artifact URL and digest are configured. No model is approved by merging it.
3. **Website #308** — deployment diagnostics. It may be merged only after its checks
   and deployment-script review pass. It improves future failure localization; it does
   not prove the root cause of run `47706138435` is fixed.
4. **Website #307** — persistent wellness API, migration, processing and dashboard.
   Merge last, after hosted E2E passes with the real IoT checkout and after migration,
   consent, retention, backup and deployment approvals are recorded.

Website `main` pushes currently have `PRODUCTION_DEPLOY_ENABLED=true`. Merging either
website PR can start the production release/deployment workflow. Before a merge that
is not explicitly approved to deploy, an authorized repository owner must disable that
variable and verify that the deployment job is skipped. Restore it only for a separately
authorized, reviewed production release. Do not rely on the PR's draft state to prevent
a main-branch deployment.

## Production database migration controls for #307

The migration is additive: `20261206120000_wellness_persistence`. Its SQL was exercised
against disposable PostgreSQL 16 and 17 and the migration safety check verifies the
pre-existing schema and rows. That is not a production backup or an authorization to
apply it.

Before any production migration:

1. Record the approved code SHA, migration name, current schema/migration status, and
   the expected additive DDL. Confirm the active application release and that both the
   current and candidate application versions tolerate the expanded schema.
2. Follow the existing [production deployment recovery runbook](../07-operations/deployment.md):
   obtain a fresh off-host Neon recovery point, verify the encrypted local archive,
   and independently restore the off-host backup to an isolated PostgreSQL 16 instance.
   The protected `backup-before-migrate` hook must succeed for the exact candidate SHA.
3. Confirm the production database is still on its expected migration head and that
   the approved artifact and migration checksums match the reviewed PR. Take the
   authorized maintenance window and stop only the services required by the approved
   deployment procedure.
4. Apply the reviewed artifact's pending migrations once using the deployment's
   controlled `pnpm db:migrate` / Prisma `migrate deploy` path. Capture the command
   result without printing connection strings, credentials, or health-data payloads.
5. Verify `_prisma_migrations`, API readiness, dashboard no-data behavior, worker
   health, outbox backlog, and the exact active release SHA. Use synthetic fixtures only.
   Do not enable physical ingestion or model inference during this verification.

Prisma migrations are append-only. **Do not roll back by dropping these tables or
reversing the migration.** On application failure, use the existing blue/green code
rollback only if the previous application version is compatible with the expanded
schema. Preserve the migration and data, stop further deployment, and prepare a
reviewed forward-fix. Restoring a database backup is a separate, explicitly authorized
recovery decision with assessed data-loss implications; never do it automatically.

## Production-impact classification and explicit gates

| PR | Production impact if merged to protected main | Gate before merge/deploy |
|---|---|---|
| IoT #5 | No physical networking is enabled; repository release/deploy workflow must still be reviewed. | Required IoT checks; owner review; keep physical telemetry and model activation disabled. |
| AI #10 | MLOps code may enter the backend release path; no approved model or Kumo runtime is added. | Python 3.12/3.14 checks; configure artifact source before claiming artifact-backed qualification; owner/model approval remains separate. |
| Website #308 | Changes automatic deployment diagnostics on the website server path. | Hosted checks, deployment-script review, production deploy authorization; no claim of original failure resolution without server evidence. |
| Website #307 | Adds production database objects and API/dashboard paths; a main push can run the website deployment automatically. | Hosted PostgreSQL 16/17 and real browser E2E, approved backup/restore drill, reviewed migration and retention/consent governance, explicit production authorization. |

Physical collection, TinyML/Kumo inference, real-data retention periods and production
migration/deployment each require separate qualification and explicit authorization.
