import { expect, signUpWithWorkspace, test } from './fixtures';

// In-app feedback (docs/launch/FEEDBACK.md): sent from any page; the owner sees it in Settings.
test('a user sends feedback from the header and the owner sees it in Settings', async ({
  page,
}) => {
  await signUpWithWorkspace(page, 'Feedback Stays');
  await page.goto('/bookings');
  await page.getByRole('button', { name: 'Send feedback' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send feedback' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('An idea').check();
  await dialog.getByRole('button', { name: '4 out of 5' }).click();
  await dialog.getByLabel('Your message').fill('Please add a weekly housekeeping view');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog.getByText('Thank you. We read every message.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).first().click();

  await page.goto('/settings');
  await expect(page.getByText('Please add a weekly housekeeping view')).toBeVisible();
});
