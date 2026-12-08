import { expect, test } from '@playwright/test';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, unlink } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const origin = 'http://127.0.0.1:3100';
const password = 'Browser-wellness-password-2026!';

async function startSimulatorTlsProxy(directory: string) {
  const key = join(directory, 'key.pem');
  const cert = join(directory, 'cert.pem');
  await promisify(execFile)('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-subj',
    '/CN=127.0.0.1',
    '-addext',
    'subjectAltName=IP:127.0.0.1',
    '-keyout',
    key,
    '-out',
    cert,
  ]);
  const server = createServer(
    { key: await readFile(key), cert: await readFile(cert) },
    (req, res) => {
      const upstream = httpRequest(
        {
          hostname: '127.0.0.1',
          port: 3101,
          path: req.url,
          method: req.method,
          headers: req.headers,
        },
        (response) => {
          res.writeHead(response.statusCode ?? 502, response.headers);
          response.pipe(res);
        },
      );
      upstream.on('error', () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      req.pipe(upstream);
    },
  );
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing simulator TLS port');
  return { server, cert, url: `https://127.0.0.1:${address.port}` };
}

test('authenticated wellness dashboard displays connected synthetic events and supports RTL on mobile', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/wellness');
  await expect(page).toHaveURL(/\/auth\/login/);

  const email = 'wellness-dashboard@example.com';
  expect(
    (
      await request.post('/api/auth/sign-up/email', {
        headers: { Origin: origin },
        data: { email, name: 'Wellness Browser User', password },
      })
    ).status(),
  ).toBe(202);
  const { token } = await (
    await request.get(`${process.env.E2E_CONTROL_URL}/token?email=${encodeURIComponent(email)}`)
  ).json();
  expect(
    (await request.get(`/api/auth/verify-email?token=${encodeURIComponent(token)}`)).status(),
  ).toBe(200);

  await page.goto('/auth/login?next=%2Fwellness');
  await page.getByLabel('Email address', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/welcome$/);
  // The dashboard follows the site language, chosen in the header menu and kept in a cookie.
  await page.context().addCookies([{ name: 'nasj_locale', value: 'fr', url: origin }]);
  await page.goto('/wellness');
  await expect(page).toHaveURL(/\/wellness$/);

  await expect(page.getByRole('heading', { name: 'Espace bien-être personnel' })).toBeVisible();
  await expect(page.getByText('Mode démonstration simulé (SIMULATED)')).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Aucune donnée enregistrée pour cette journée' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Résumé de la journée' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Aperçu sur 7 jours' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'État de l’appareil' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Préférences de rappel' })).toBeVisible();
  await expect(page.getByText('Désactivée (503)', { exact: true })).toBeVisible();

  await page.locator('input[type="checkbox"]').nth(0).check();
  await page.locator('input[type="checkbox"]').nth(1).check();
  const savedSettings = page.waitForResponse(
    (response) =>
      response.url().includes('/api/v1/wellness/me/settings') &&
      response.request().method() === 'PATCH',
  );
  await page.getByLabel(/Intervalle minimal entre rappels/).fill('50');
  await page.getByRole('button', { name: 'Enregistrer les préférences' }).click();
  expect((await savedSettings).status()).toBe(200);
  await expect(page.getByText('Préférences enregistrées.')).toBeVisible();

  await page.getByRole('button', { name: 'Créer un code d’appairage' }).click();
  const pairingChallenge = await page.locator('code').textContent();
  expect(pairingChallenge).toBeTruthy();
  const simulatorDir = process.env.IOT_SIMULATOR_DIR;
  expect(
    simulatorDir,
    'IOT_SIMULATOR_DIR must point to the installed NASJ simulator package',
  ).toBeTruthy();
  const credentialDir = await mkdtemp(join(tmpdir(), 'nasj-wellness-simulator-e2e-'));
  const credentialsFile = join(credentialDir, 'credentials.json');
  const queueFile = join(credentialDir, 'queue.json');
  let simulatorElapsedMs = 0;
  let simulatorResult:
    | {
        mode: string;
        generatedEvents: number;
        acceptedEvents: number;
        pendingEvents: number;
        elapsedMs: number;
        batchCount: number;
        retryCount: number;
        acceptedEventCount: number;
        maxRequestDurationMs: number;
        meanRequestDurationMs: number;
      }
    | undefined;
  let tls: Awaited<ReturnType<typeof startSimulatorTlsProxy>> | undefined;
  try {
    tls = await startSimulatorTlsProxy(credentialDir);
    const simulatorStartedAt = performance.now();
    const simulator = await promisify(execFile)('pnpm', ['integrate'], {
      cwd: simulatorDir,
      env: {
        ...process.env,
        NASJ_API_BASE_URL: tls.url,
        NODE_EXTRA_CA_CERTS: tls.cert,
        NASJ_APP_ORIGIN: origin,
        NASJ_SIMULATOR_DURATION_MS: String(43 * 60_000),
        NASJ_SIMULATOR_INTERVAL_MS: '10000',
        NASJ_PAIRING_CHALLENGE: pairingChallenge ?? '',
        NASJ_SIMULATOR_CREDENTIALS_FILE: credentialsFile,
        NASJ_SIMULATOR_QUEUE_FILE: queueFile,
      },
      maxBuffer: 2 * 1024 * 1024,
    });
    simulatorElapsedMs = Math.round(performance.now() - simulatorStartedAt);
    simulatorResult = JSON.parse(simulator.stdout) as NonNullable<typeof simulatorResult>;
    expect(simulatorResult.mode).toBe('authenticated_integration');
    expect(simulatorResult.generatedEvents).toBeGreaterThan(0);
    expect(simulatorResult.acceptedEvents).toBe(simulatorResult.generatedEvents);
    expect(simulatorResult.acceptedEventCount).toBe(simulatorResult.generatedEvents);
    expect(simulatorResult.pendingEvents).toBe(0);
    expect(simulatorResult.batchCount).toBeGreaterThan(0);
    expect(simulatorResult.retryCount).toBe(0);
    expect(simulatorResult.maxRequestDurationMs).toBeGreaterThanOrEqual(0);
  } finally {
    await Promise.all([
      unlink(credentialsFile).catch(() => undefined),
      unlink(queueFile).catch(() => undefined),
    ]);
    tls?.server.close();
    tls?.server.closeAllConnections();
    await rm(credentialDir, { recursive: true, force: true });
  }
  if (!simulatorResult) throw new Error('Simulator integration did not return metrics.');
  const workerStartedAt = performance.now();
  const worker = await request.post(`${process.env.E2E_CONTROL_URL}/drain-worker`);
  const workerDrainMs = Math.round(performance.now() - workerStartedAt);
  expect(worker.ok()).toBeTruthy();
  const persistenceEvidenceResponse = await request.get(
    `${process.env.E2E_CONTROL_URL}/wellness-evidence?email=${encodeURIComponent(email)}`,
  );
  expect(persistenceEvidenceResponse.ok()).toBeTruthy();
  const persistenceEvidence = await persistenceEvidenceResponse.json();
  expect(persistenceEvidence.eventCount).toBeGreaterThan(0);
  expect(persistenceEvidence.processedEventCount).toBe(persistenceEvidence.eventCount);
  expect(persistenceEvidence.summaryCount).toBeGreaterThan(0);
  expect(persistenceEvidence.summaryPersisted).toBe(true);
  expect(persistenceEvidence.processingDelay.observedCount).toBe(persistenceEvidence.eventCount);
  expect(persistenceEvidence.processingDelay.meanMs).toBeGreaterThanOrEqual(0);
  expect(persistenceEvidence.databaseSizeBytes).toBeGreaterThan(0);
  expect(persistenceEvidence.apiMemory.peakRssKiB).toBeGreaterThan(0);
  await test.info().attach('wellness-postgresql-persistence-evidence', {
    body: JSON.stringify(persistenceEvidence, null, 2),
    contentType: 'application/json',
  });
  await test.info().attach('wellness-pipeline-performance-evidence', {
    body: JSON.stringify(
      {
        simulatorMode: simulatorResult.mode,
        generatedEvents: simulatorResult.generatedEvents,
        acceptedEvents: simulatorResult.acceptedEventCount,
        eventDeliveryFailureRate: 0,
        retryCount: simulatorResult.retryCount,
        batchCount: simulatorResult.batchCount,
        simulatorReportedElapsedMs: Math.round(simulatorResult.elapsedMs),
        simulatorProcessElapsedMs: simulatorElapsedMs,
        meanTelemetryRequestMs: Math.round(simulatorResult.meanRequestDurationMs),
        maxTelemetryRequestMs: Math.round(simulatorResult.maxRequestDurationMs),
        workerDrainMs,
        ...persistenceEvidence,
      },
      null,
      2,
    ),
    contentType: 'application/json',
  });
  const browserSummary = await page.evaluate(async () => {
    const date = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Tunis',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const response = await fetch(`/api/v1/wellness/me/daily?date=${date}`, { cache: 'no-store' });
    return response.json();
  });
  expect(browserSummary.reminderCount).toBe(1);
  await page.reload();
  await expect(page.getByText('Mode démonstration simulé (SIMULATED)')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Historique des rappels' })).toBeVisible();
  await expect(page.getByText('Rappel affiché', { exact: true })).toBeVisible();

  await page.route('**/api/v1/wellness/me/daily**', (route) => route.abort());
  await page.getByRole('button', { name: 'Jour précédent', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Impossible de charger le résumé' }),
  ).toBeVisible();
  await page.unroute('**/api/v1/wellness/me/daily**');
  await page.getByRole('button', { name: 'Réessayer', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Résumé de la journée' })).toBeVisible();

  await page.locator('.language-trigger').click();
  await page.getByRole('button', { name: 'العربية', exact: true }).click();
  await expect(page.locator('main.workspace div[dir="rtl"][lang="ar"]')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'مساحة العافية الشخصية' })).toBeVisible();
  await expect(page.getByText('وضع المحاكاة التجريبي (SIMULATED)')).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath('wellness-dashboard-arabic-synthetic.png'),
    fullPage: true,
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.locator('.language-trigger').click();
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await expect(page.locator('main.workspace div[dir="ltr"][lang="en"]')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Personal wellness space' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '7-day overview' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Device status' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.getByLabel('Selected date (Africa/Tunis)', { exact: true }).fill('2000-01-01');
  await expect(
    page.getByRole('heading', { name: 'No activity recorded for this day' }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
