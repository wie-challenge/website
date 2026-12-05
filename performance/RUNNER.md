# Disposable performance runner

This runbook prepares a private, disposable Linux runner. It does not provision
cloud resources, copy production credentials, expose services publicly, or stop
other host workloads. Run it on an isolated VM or dedicated machine with no
other Docker containers. The first campaign is synthetic and must not use real
Ollama inference or financial transactions.

## Host requirements

- Ubuntu Server 24.04 LTS (or an equivalent systemd Linux distribution).
- Node.js **24.20.0**, pnpm **11.3.0**, Python 3, Git, and Docker Engine with the
  Compose v2 plugin.
- Unified cgroup v2. Docker must also report cgroup v2.
- A user systemd manager with delegated cgroup controllers (`systemctl --user
  show-environment` succeeds and `systemd-run --user --scope` is available).
- For the currently enforced advanced policy: at least 8 logical CPUs, 32 GiB
  available RAM at preflight, 100 GiB free disk, no active Docker containers,
  no resource pressure, and a locally cached pinned k6 image.

Install the base packages on the disposable host:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git jq python3 python3-venv build-essential
```

Install Docker Engine and its Compose plugin from the official Docker apt
repository for the selected distribution. Do not use an unpinned convenience
installer on a shared machine. Add the dedicated runner account to the Docker
group, then log out and back in. Verify that Docker uses cgroup v2:

```bash
docker info --format '{{.CgroupVersion}}'
```

Install the pinned JavaScript toolchain:

```bash
curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
. "$HOME/.nvm/nvm.sh"
nvm install 24.20.0
nvm use 24.20.0
corepack enable
corepack prepare pnpm@11.3.0 --activate
node --version
pnpm --version
```

## Checkout and build

Use the exact reviewed candidate SHA recorded in the qualification report. Do
not substitute a moving branch name. For the Phase 3A baseline, the SHA is
`8a8f3b2f8ac639630be916cd9a5e065c814c7d3c`.

```bash
git clone <private-repository-url> nasj
cd nasj
git checkout --detach 8a8f3b2f8ac639630be916cd9a5e065c814c7d3c
test "$(git rev-parse HEAD)" = 8a8f3b2f8ac639630be916cd9a5e065c814c7d3c
test -z "$(git status --porcelain)"
pnpm install --frozen-lockfile
pnpm db:generate
pnpm --filter @nasj/contracts build
docker pull grafana/k6:1.5.0
docker pull postgres:16.11-alpine
# Only when the optional timeout broker scenario is enabled:
docker pull rabbitmq:4.2-alpine
```

The Phase 3C launcher commit has its own final SHA after local review; use that
exact SHA when qualifying Phase 3C rather than the Phase 3A SHA above.

## Network isolation

Keep the VM private and deny unsolicited inbound traffic at the VM firewall and
network boundary. The launcher binds API, web, database, SMTP capture and broker
ports to loopback or Docker-assigned loopback ports. k6 uses host networking so
it can reach those loopback endpoints; campaign targets are restricted to
explicit `http://127.0.0.1:<port>` origins. Do not set production target
variables or provide production credentials. Restrict runner egress to the
repository, package registries and image registry during setup; disable public
egress for the actual measurement window if the private registry and cached
dependencies make that practical.

## Enforce runner resource limits

The native launcher process, NestJS, Next.js and any in-process/background job
work share one bounded systemd scope. PostgreSQL and k6 run in separate Docker
containers with their own CPU and memory caps. Optional RabbitMQ is also
container-capped (defaults: 1 CPU and 1 GiB); advanced runs that enable it must
set explicit `PERF_BROKER_CPUS` and `PERF_BROKER_MEMORY_MB` budgets. Do not
claim limits are active unless preflight reports finite cgroup v2 CPU and
memory limits and Docker reports cgroup v2.

Example initial *operator-selected* budgets (not NASJ capacity findings):

```bash
export PERF_API_CPUS=3
export PERF_API_MEMORY_MB=4096
export PERF_DB_CPUS=1
export PERF_DB_MEMORY_MB=2048
export PERF_K6_CPUS=1
export PERF_K6_MEMORY_MB=1024
# Set both only when PERF_ASSISTANT=timeout.
export PERF_BROKER_CPUS=1
export PERF_BROKER_MEMORY_MB=1024
```

The `PERF_API_*` budget represents the aggregate native scope, including API,
web and local jobs. Start the launcher and its children under a single bounded
scope. The example below caps that scope at 4 CPUs and 8 GiB; Docker separately
caps PostgreSQL and k6 using the exported budgets above:

```bash
systemd-run --user --scope --collect --unit=nasj-performance \
  --property=CPUQuota=400% \
  --property=MemoryMax=8G \
  --property=MemorySwapMax=0 \
  --same-dir --wait --pipe \
  bash -lc 'pnpm exec tsx --tsconfig apps/api/tsconfig.json performance/scripts/run.ts smoke'
```

For an advanced run, use a clean committed candidate and explicitly set
`PERF_APPROVE_ADVANCED=yes` in the scoped command environment. Adjust the scope
and container budgets together, leaving host reserve; preflight rejects
missing, overcommitted, or unenforced limits. The launcher does not configure
systemd or alter host-wide policy itself.

## Preflight, smoke, and artifacts

Run the read-only host preflight first. It reports the candidate, headroom,
active containers, swap counters, cgroups, budgets, Docker and k6 image state.
It must report `qualification.eligible: true` before an advanced run can start.
Then run only the bounded smoke and review its result:

```bash
python3 performance/scripts/preflight.py
pnpm exec tsx --tsconfig apps/api/tsconfig.json performance/scripts/run.ts smoke --dry-run
pnpm exec tsx --tsconfig apps/api/tsconfig.json performance/scripts/run.ts smoke
```

The dry run performs configuration and, for advanced campaigns, qualification
checks, but starts no database, API, web, broker or k6 services. The smoke uses
synthetic identities and disabled/mock payment providers. Inspect the printed
report path under `.local/performance/`; retain `preflight.json`,
`fixture.json`, `k6-timeseries.json`, `resources.jsonl`, `abort.json` when
present, query/invariant reports and the final console log with the exact SHA.
Do not publish artifacts if they contain local environment details.

## Cleanup

The launcher removes only containers named for that run, stops its own web/API
and mail capture processes, deletes its temporary fixture and Next build
directory, and leaves the evidence directory in place. After reviewing and
archiving evidence, remove only that run's report directory and delete the
disposable VM. Do not use broad `docker system prune`, `docker stop`, or
host-wide process-kill commands.

## Qualification tiers under consideration

NASJ has no measured capacity results for medium/large fixtures or model
inference, so these are sizing hypotheses, not authorizations or measured
requirements:

| Tier | Candidate host and headroom | Workload envelope | Status |
|---|---|---|---|
| Initial isolated | 16 GiB physical RAM, at least 12 GiB available at preflight, 8 logical CPUs, at least 100 GiB free disk; no swap-in, competing containers or sustained host pressure; runner cgroup at least as large as aggregate configured budgets, with 4 GiB host reserve | Small dataset, closed workload up to 4 VUs, mock-only integrations | Not enabled; requires a clean-runner smoke and repeated resource samples |
| Extended capacity | 32 GiB physical RAM, at least 24 GiB available, at least 12 logical CPUs, 100 GiB free disk; same isolation and reserve rules | Medium dataset, bounded progressive or arrival workloads up to 15 VUs | Not enabled; medium fixture seeding and campaign measurements are absent |
| Model-enabled | At least 64 GiB physical RAM and 48 GiB available, separately bounded model service and explicit model budget, plus the isolation above | Synthetic/local model workload only after inference limits and telemetry are qualified | Not enabled; real Ollama inference is excluded from the initial campaign |

These values are conservative engineering proposals, not NASJ-derived
requirements. Until dedicated-runner evidence supports a tier policy, the
launcher keeps the stricter existing requirement of 32 GiB *available* RAM for
all advanced campaigns, at least 8 logical CPUs, 100 GiB disk, zero active
Docker containers and finite enforced cgroup limits. This intentionally means
a 16 GiB host is not currently eligible. Any tier implementation must account
for dataset and selected workload, the sum of native/database/k6 budgets,
measured available headroom plus host reserve, enforced cgroups, no swap-in,
competing processes, disk headroom, clean candidate integrity and loopback-only
targets; no tier may bypass these checks.
