import { expect, loadDemoData, signUpWithWorkspace, test } from './fixtures';

test('the calendar shows stays and opens a booking from a bar', async ({ page }) => {
  await signUpWithWorkspace(page, 'Calendar Stays');
  await loadDemoData(page, { bookings: true });
  await page.goto('/calendar?view=month');
  await expect(page.getByRole('region', { name: 'Reservation calendar' })).toBeVisible();
  const bar = page.getByRole('button', { name: /Rohan Kulkarni \(Demo\)/ }).first();
  await expect(bar).toBeVisible();
  await bar.click();
  const panel = page.getByRole('dialog');
  await expect(panel.getByRole('link', { name: 'Open booking' })).toBeVisible();
  await expect(panel.getByText(/DEMO-/).first()).toBeVisible();
});
