import { expect, loadDemoData, signUpWithWorkspace, test } from './fixtures';

const PAGES = [
  '/dashboard',
  '/properties',
  '/bookings',
  '/calendar',
  '/pricing',
  '/reports',
  '/housekeeping',
  '/settings/billing',
];

test('main pages fit a phone screen and navigation works', async ({ page }) => {
  test.setTimeout(120_000);
  await signUpWithWorkspace(page, 'Mobile Stays');
  await loadDemoData(page, { bookings: true });
  const overflowing: string[] = [];
  for (const path of PAGES) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    if (wide > 1) overflowing.push(`${path} (+${wide}px)`);
  }
  expect(overflowing).toEqual([]);

  // The navigation is reachable on a small screen.
  await page.goto('/dashboard');
  await page
    .getByRole('button', { name: /menu|navigation/i })
    .first()
    .click();
  await page.getByRole('link', { name: 'Bookings' }).first().click();
  await page.waitForURL(/bookings/);
});
