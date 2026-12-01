#!/usr/bin/env python3
"""Run one pinned, fixed-fixture qualification workload on the disposable guest."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import pathlib
import shlex
import subprocess
import sys
import time

ROOT = pathlib.Path('/home/ashenix/Projects/nasj')
Q = ROOT / '.qualification.Do1qD0'
E = Q / 'investigation-qual-20261126'
REPO = ROOT / '.worktrees/nasj-deployment-availability'
RUN, SCENARIO = sys.argv[1:3]
OUT = E / 'trials' / RUN
OUT.mkdir(mode=0o700, parents=True, exist_ok=False)
SSH = ['ssh', '-i', str(Q / 'guest-v2/admin'), '-p', '22224', '-o',
       f'UserKnownHostsFile={Q}/guest-v2/known_hosts', '-o',
       'StrictHostKeyChecking=yes', 'ubuntu@127.0.0.1']


def sha(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def remote(command, timeout=30):
    return subprocess.run(SSH + [command], capture_output=True, text=True,
                          timeout=timeout, check=False)


manifest_path = E / f'{RUN}.manifest.json'
manifest = json.loads(manifest_path.read_text())
release_path = E / manifest['local_candidate_archive']
local_pins = {
    'controller_script_sha256': E / 'matrix-r3-controller.py',
    'candidate_release_sha256': release_path,
    'workload_script_sha256': REPO / 'scripts/deploy/qualify-native-load.py',
    'http_request_helper_sha256': REPO / 'scripts/deploy/qualify_http_request.py',
    'assistant_worker_sha256': ROOT / '.worktrees/ai-pilot-worker/src/nasj_ai/assistant_v1/worker.py',
    'assistant_provider_sha256': ROOT / '.worktrees/ai-pilot-worker/src/nasj_ai/assistant_v1/providers.py',
    'accounts_sha256': Q / 'ai-p2.2-build/package/load-accounts.json',
    'database_fixture_sha256': E / 'approved-dependency-release/upgraded-fixture.dump',
    'fixture_restore_script_sha256': E / 'restore-upgraded-fixture.sh',
    'scheduling_configuration_sha256': E / 'combined-baseline-scheduling.json',
    'resource_policy_script_sha256': REPO / 'scripts/deploy/qualification-resource-policy.py',
    'trial_operation_sha256': E / 'combined-guest-operation.py',
    'host_operation_sha256': pathlib.Path(__file__),
    'measurement_script_sha256': REPO / 'scripts/deploy/measure-blue-green.py',
}
if manifest['run_id'] != RUN or any(sha(path) != manifest[key]
                                    for key, path in local_pins.items()):
    raise RuntimeError('a local qualification input does not match its manifest')

mode = manifest['mode']
assistant = manifest['assistant'] is True
deploy = manifest['deploy'] is True
backup_required = manifest['backup'] is True
if mode not in ('steady', 'deployment') or deploy != backup_required:
    raise RuntimeError('unsupported matrix scenario')

measurement_path = f'/var/lib/nasj-bluegreen/qualification-runs/{RUN}.measurement.json'
remote_manifest = f'/var/lib/nasj-bluegreen/qualification-runs/{RUN}.manifest.json'
remote_archive = manifest['candidate_release_path']
archive_check = remote(f'sudo sha256sum {shlex.quote(remote_archive)}', timeout=30)
if (archive_check.returncode or not archive_check.stdout.split()
        or archive_check.stdout.split()[0] != manifest['candidate_release_sha256']):
    raise RuntimeError('staged candidate archive differs from the pinned digest')
subprocess.run(['scp', '-i', str(Q / 'guest-v2/admin'), '-P', '22224', '-o',
                f'UserKnownHostsFile={Q}/guest-v2/known_hosts', '-o',
                'StrictHostKeyChecking=yes', str(manifest_path),
                f'ubuntu@127.0.0.1:/tmp/{RUN}.manifest.json'], check=True,
               stdout=subprocess.DEVNULL)
install = remote(
    f'sudo install -o root -g root -m 0600 /tmp/{RUN}.manifest.json {remote_manifest} '
    f'&& rm /tmp/{RUN}.manifest.json', timeout=30)
if install.returncode:
    raise RuntimeError('could not install pinned guest manifest')

restore = remote('sudo flock -n /run/nasj-bluegreen/qualification.lock '
                 '/var/lib/nasj-bluegreen/restore-upgraded-fixture.sh', timeout=120)
(OUT / 'fixture-restore.log').write_text(restore.stdout + restore.stderr)
if restore.returncode:
    raise RuntimeError('fixed fixture restore failed')

measurement_command = shlex.join([
    'sudo', 'python3',
    '/var/lib/nasj-bluegreen/qualification-runs/inputs/measure-blue-green.py',
    '/etc/nasj-bluegreen/config.json', measurement_path,
    '--run-id', RUN, '--manifest', remote_manifest, '--',
    'sudo', 'python3',
    '/var/lib/nasj-bluegreen/qualification-runs/inputs/combined-guest-operation.py',
    RUN,
])
monitor = subprocess.Popen(SSH + [measurement_command],
                           stdout=(OUT / 'monitor.stdout').open('w'),
                           stderr=(OUT / 'monitor.stderr').open('w'))
load = backup = None
backup_result = None
executor = ThreadPoolExecutor(max_workers=1)

def record_end(process):
    return process.wait(timeout=350), time.time()

result = {'run_id': RUN, 'scenario': SCENARIO,
          'mode': mode, 'assistant': assistant, 'deploy': deploy,
          'backup': backup_required, 'candidate': manifest['candidate_release']}
try:
    for _ in range(120):
        ready = remote(f'sudo test -e /run/nasj-bluegreen/{RUN}.ready')
        if ready.returncode == 0:
            break
        if monitor.poll() is not None:
            raise RuntimeError('measurement monitor exited before readiness')
        time.sleep(0.25)
    else:
        raise RuntimeError('measurement monitor did not become ready')

    args = [sys.executable,
            str(REPO / 'scripts/deploy/qualify-native-load.py'),
            '--base-url', 'http://127.0.0.1:18088',
            '--origin-url', 'https://localhost',
            '--accounts', str(Q / 'ai-p2.2-build/package/load-accounts.json'),
            '--output', str(OUT / 'requests.jsonl'),
            '--duration-seconds', '300', '--concurrency', '4',
            '--rate-matched', '--offered-rps', '36', '--seed', '2703',
            '--request-deadline-seconds', '60', '--drain-deadline-seconds', '70']
    if assistant:
        args += ['--assistant-every', '1', '--assistant-concurrency', '4',
                 '--assistant-offered-rps', '0.5']
    result['workload_start'] = time.time()
    load = subprocess.Popen(args, stdout=(OUT / 'load-report.json').open('w'),
                            stderr=(OUT / 'load-stderr.log').open('w'))

    if deploy:
        time.sleep(10)
        result['backup_start'] = time.time()
        backup = subprocess.Popen(
            SSH + [f'sudo timeout -k 5 290 {manifest["backup_hook_path"]} {manifest["candidate_release"]}'],
            stdout=(OUT / 'backup.stdout').open('w'),
            stderr=(OUT / 'backup.stderr').open('w'))
        backup_result = executor.submit(record_end, backup)
        time.sleep(10)
        result['deployment_start'] = time.time()
        deployment = remote(
            f'sudo python3 {manifest["controller_script_path"]} '
            f'/etc/nasj-bluegreen/config.json deploy {manifest["candidate_release"]}',
            timeout=120)
        result['deployment_exit'] = deployment.returncode
        result['deployment_finish'] = time.time()
        (OUT / 'deployment.log').write_text(deployment.stdout + deployment.stderr)

    result['load_exit'] = load.wait(timeout=400)
    result['workload_finish'] = time.time()
    report = json.loads((OUT / 'load-report.json').read_text())
    result['workload_start'] = report['started_epoch']
    result['load_window_end'] = result['workload_start'] + 300
    if backup is not None:
        result['backup_exit'], result['backup_finish'] = backup_result.result(timeout=60)
        offload = remote(
            'sudo cat /var/lib/nasj-backup/latest /var/lib/nasj-backup/latest-offsite',
            timeout=30)
        receipts = [json.loads(line) for line in offload.stdout.splitlines() if line.strip()]
        if offload.returncode or len(receipts) != 2:
            raise RuntimeError('local and off-site backup receipts unavailable')
        local_receipt, offsite_receipt = receipts
        archive = '/srv/nasj-backups/archives/' + local_receipt['key']
        checksum = remote(f'sudo sha256sum {shlex.quote(archive)}', timeout=30)
        archive_sha = checksum.stdout.split()[0] if checksum.returncode == 0 else None
        result['backup_receipt_match'] = (
            local_receipt['id'] == offsite_receipt['id']
            and local_receipt['release'] == offsite_receipt['release'] == manifest['candidate_release']
            and local_receipt['sha256'] == offsite_receipt['sha256'] == archive_sha
            and local_receipt['bytes'] == offsite_receipt['bytes']
            and local_receipt['evidence'] == offsite_receipt['evidence']
            and f"NASJ_BACKUP_READY id={offsite_receipt['id']} release={manifest['candidate_release']}"
                in (OUT / 'backup.stdout').read_text()
        )
        result['backup_lifecycle_inside_window'] = (
            result['workload_start'] <= result['backup_start']
            and result['backup_finish'] <= result['load_window_end']
        )
        result['backup_receipts'] = {'local': local_receipt, 'offsite': offsite_receipt,
                                     'archive_sha256': archive_sha}
    else:
        result.update(backup_exit=0, backup_lifecycle_inside_window=True,
                      backup_receipt_match=True)

    result['request_accounting'] = report['rate_matched']
    measurement_ok = result['load_exit'] == 0 and report['error_count'] == 0
    count_ok = (report['rate_matched']['offered_total']
                == report['rate_matched']['accepted_total']
                == report['rate_matched']['completed_total'] == 10800
                and report['rate_matched']['failed_total'] == 0
                and report['rate_matched']['dropped_total'] == 0
                and report['rate_matched']['cancelled_total'] == 0)
    assistant_ok = (report['assistant_streams'] == report['assistant_completed']
                    == (150 if assistant else 0))
    operational_ok = result['backup_exit'] == 0 and result['backup_lifecycle_inside_window']
    if deploy:
        operational_ok = operational_ok and result['deployment_exit'] == 0
        operational_ok = operational_ok and result['workload_start'] <= result['deployment_start'] <= result['load_window_end']
        operational_ok = operational_ok and result['deployment_finish'] <= result['load_window_end']
    remote(f'sudo touch /run/nasj-bluegreen/{RUN}.'
           + ('done' if measurement_ok and count_ok and assistant_ok and operational_ok
              and result['backup_receipt_match'] else 'failed'))
    result['monitor_exit'] = monitor.wait(timeout=40)
    measurement = remote(f'sudo cat {measurement_path}', timeout=30)
    (OUT / 'measurement.json').write_text(measurement.stdout)
    payload = json.loads(measurement.stdout) if measurement.returncode == 0 else {}
    summary = payload.get('summary', {})
    result['measurement_valid'] = (
        payload.get('qualification_valid') is True
        and summary.get('failed_readiness_probes') == {'api': 0, 'web': 0}
        and summary.get('postgres_probe_failures') == 0
        and summary.get('assistant_queue_probe_failures') == 0
    )
    result['website_p95_ms'] = report['latency_ms']['website_p95']
    if deploy and result['measurement_valid']:
        state = payload['state']
        operational_ok = operational_ok and (
            state['last_result'] == 'deployed' and state['candidate_sha'] == manifest['candidate_release']
            and state['route_changed'] and state['phase'] == 'complete'
            and state['candidate_api_ready_seconds'] > 0 and state['candidate_web_ready_seconds'] > 0
            and state['drain_seconds'] >= 0 and len(set(state['releases'].values())) == 2
        )
        baseline = manifest['matched_control_website_p95_ms']
        result['website_p95_regression_percent'] = (result['website_p95_ms'] / baseline - 1) * 100
        operational_ok = operational_ok and result['website_p95_ms'] <= baseline * 1.1
    result['complete'] = (measurement_ok and count_ok and assistant_ok and operational_ok
                          and result['backup_receipt_match']
                          and result['monitor_exit'] == 0 and result['measurement_valid'])
except Exception as error:
    result['error'] = type(error).__name__
    result['details'] = str(error)
    if load and load.poll() is None:
        load.wait(timeout=400)
    if backup_result is not None:
        result['backup_exit'], result['backup_finish'] = backup_result.result(timeout=350)
    if monitor.poll() is None:
        remote(f'sudo touch /run/nasj-bluegreen/{RUN}.failed')
        result['monitor_exit'] = monitor.wait(timeout=40)
finally:
    executor.shutdown()
    result['local_pins_unchanged'] = all(sha(path) == manifest[key]
                                         for key, path in local_pins.items())
    result['complete'] = result.get('complete', False) and result['local_pins_unchanged']
    (OUT / 'operation.json').write_text(json.dumps(result, sort_keys=True, indent=2) + '\n')
print(json.dumps({'run_id': RUN, 'scenario': SCENARIO,
                  'complete': result.get('complete', False),
                  'error': result.get('error'),
                  'load_exit': result.get('load_exit'),
                  'backup_exit': result.get('backup_exit'),
                  'deployment_exit': result.get('deployment_exit'),
                  'local_pins_unchanged': result['local_pins_unchanged']}, sort_keys=True), flush=True)
if not result.get('complete'):
    raise SystemExit(1)
