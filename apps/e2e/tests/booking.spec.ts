import { dayFromToday, expect, loadDemoData, signUpWithWorkspace, test } from './fixtures';

test('a booking is created, double booking is refused, and it can be cancelled', async ({
  page,
}) => {
  await signUpWithWorkspace(page, 'Booking Stays');
  await loadDemoData(page);

  await page.goto('/bookings/new');
  const unit = await page.locator('#bk-unit option', { hasText: 'G-102' }).getAttribute('value');
  await page.locator('#bk-unit').selectOption(unit!);
  await page.getByLabel('Check-in').fill(dayFromToday(40));
  await page.getByLabel('Check-out').fill(dayFromToday(43));
  await expect(page.getByText('3 nights')).toBeVisible();
  await page.getByLabel('Full name').fill('Test Guest Sharma');
  await page.getByLabel('Phone (optional)').fill('+91 98000 55555');
  await page.getByRole('button', { name: 'Create booking' }).click();
  await expect(page.getByRole('heading', { name: 'Test Guest Sharma' })).toBeVisible();
  const detailUrl = page.url();

  // Same unit, overlapping nights: refused by the database.
  await page.goto('/bookings/new');
  await page.locator('#bk-unit').selectOption(unit!);
  await page.getByLabel('Check-in').fill(dayFromToday(41));
  await page.getByLabel('Check-out').fill(dayFromToday(42));
  await page.getByLabel('Full name').fill('Second Guest');
  await page.getByRole('button', { name: 'Create booking' }).click();
  await expect(page.locator('[role=alert]').filter({ hasText: 'overlap' })).toBeVisible();

  await page.goto(detailUrl);
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await page.getByLabel('Reason').fill('Plans changed');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText('Cancelled', { exact: true }).first()).toBeVisible();
});

test('two bookings racing for the same nights: exactly one wins', async ({ page }) => {
  await signUpWithWorkspace(page, 'Race Stays');
  await loadDemoData(page);
  const units = (await (await page.request.get('/api/v1/units')).json()).items as { id: string }[];
  const body = (n: number) => ({
    unitId: units[0]!.id,
    checkIn: dayFromToday(60),
    checkOut: dayFromToday(62),
    guest: { fullName: `Racer ${n}` },
  });
  const base = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
  const results = await Promise.all(
    [1, 2, 3, 4, 5].map((n) =>
      page.request.post('/api/v1/bookings', { headers: { Origin: base }, data: body(n) }),
    ),
  );
  const codes = results.map((r) => r.status()).sort();
  expect(codes.filter((c) => c === 201)).toHaveLength(1);
  expect(codes.filter((c) => c === 409)).toHaveLength(4);
});
