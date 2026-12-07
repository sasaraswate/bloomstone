import { expect, loadDemoData, signUpWithWorkspace, test } from './fixtures';

test('demo pricing rules load and produce recommended prices', async ({ page }) => {
  await signUpWithWorkspace(page, 'Pricing Stays');
  await loadDemoData(page);
  await page.goto('/pricing/rules');
  await page.getByRole('button', { name: 'Load demo rules' }).click();
  await expect(page.getByText(/Demo pricing loaded/)).toBeVisible();
  await expect(page.getByText('Weekend nights (Fri, Sat)')).toBeVisible();

  await page.goto('/pricing');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  // The calendar shows money for the coming nights.
  await expect(page.getByText(/₹[\d,]+/).first()).toBeVisible();
});
