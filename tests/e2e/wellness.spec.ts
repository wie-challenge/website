import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:3100';
const password = 'Browser-wellness-password-2026!';

test('authenticated wellness dashboard loads live simulator data and supports RTL on mobile', async ({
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
  await page.goto('/wellness');
  await expect(page).toHaveURL(/\/wellness$/);

  await expect(page.getByRole('heading', { name: 'Espace bien-être personnel' })).toBeVisible();
  await expect(page.getByText('Mode démonstration simulé (SIMULATED)')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Résumé de la journée' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Aperçu sur 7 jours' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'État de l’appareil' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Préférences de rappel (démonstration)' }),
  ).toBeVisible();
  await expect(page.getByText('Désactivée (503)', { exact: true })).toBeVisible();

  const savedSettings = page.waitForResponse(
    (response) =>
      response.url().includes('/api/v1/wellness/me/settings') &&
      response.request().method() === 'PATCH',
  );
  await page.getByLabel(/Intervalle minimal entre rappels/).fill('50');
  await page.getByRole('button', { name: 'Enregistrer les préférences' }).click();
  expect((await savedSettings).status()).toBe(200);
  await expect(
    page.getByText('Préférences enregistrées dans votre espace de démonstration.'),
  ).toBeVisible();

  await page.route('**/api/v1/wellness/me/daily**', (route) => route.abort());
  await page.getByRole('button', { name: 'Jour précédent', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Impossible de charger le résumé' }),
  ).toBeVisible();
  await page.unroute('**/api/v1/wellness/me/daily**');
  await page.getByRole('button', { name: 'Réessayer', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Résumé de la journée' })).toBeVisible();

  await page.getByRole('button', { name: 'العربية', exact: true }).click();
  await expect(page.locator('div[dir="rtl"][lang="ar"]')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'مساحة العافية الشخصية' })).toBeVisible();
  await expect(page.getByText('وضع المحاكاة التجريبي (SIMULATED)')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.getByRole('button', { name: 'English', exact: true }).click();
  await expect(page.locator('div[dir="ltr"][lang="en"]')).toBeVisible();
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
