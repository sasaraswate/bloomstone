import { apiPost, expect, loadDemoData, signUpWithWorkspace, test } from './fixtures';

test('reports show the key figures and export CSV', async ({ page }) => {
  await signUpWithWorkspace(page, 'Report Stays');
  await loadDemoData(page, { bookings: true });
  expect((await apiPost(page, '/api/v1/expenses/sample')).ok()).toBeTruthy();

  await page.goto('/reports');
  for (const label of ['Occupancy', 'ADR', 'RevPAR']) {
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
  }
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: /CSV/ }).first().click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);

  await page.goto('/reports/expenses');
  await expect(page.getByRole('table', { name: 'Expenses' })).toBeVisible();
});
