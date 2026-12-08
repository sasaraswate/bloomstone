import AxeBuilder from '@axe-core/playwright';
import { expect, loadDemoData, signUpWithWorkspace, test } from './fixtures';

/** Automated accessibility basics (WCAG 2.1 A/AA rules axe can check). Serious and critical fail. */
async function audit(page: import('@playwright/test').Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return result.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map(
      (v) => `${path}: ${v.id} (${v.impact}) ×${v.nodes.length}: ${v.nodes[0]?.target.join(' ')}`,
    );
}

test('signed-out pages have no serious accessibility problems', async ({ page }) => {
  const problems = [...(await audit(page, '/login')), ...(await audit(page, '/signup'))];
  expect(problems).toEqual([]);
});

test('main app pages have no serious accessibility problems', async ({ page }) => {
  test.setTimeout(120_000);
  await signUpWithWorkspace(page, 'A11y Stays');
  await loadDemoData(page, { bookings: true });
  const problems: string[] = [];
  for (const path of [
    '/dashboard',
    '/properties',
    '/bookings',
    '/bookings/new',
    '/bookings/import',
    '/calendar',
    '/pricing',
    '/pricing/rules',
    '/reports',
    '/reports/expenses',
    '/housekeeping',
    '/settings',
    '/settings/billing',
  ]) {
    problems.push(...(await audit(page, path)));
  }
  expect(problems).toEqual([]);
});
