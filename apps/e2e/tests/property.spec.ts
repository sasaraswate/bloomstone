import { expect, signUpWithWorkspace, test } from './fixtures';

test('guided setup creates a property with its units', async ({ page }) => {
  await signUpWithWorkspace(page, 'Setup Stays');
  await page.goto('/properties');
  await page.getByRole('link', { name: 'Start guided setup' }).click();

  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Enter a name (at least 2 characters)')).toBeVisible();

  await page.getByLabel('Property name').fill('Dapoli Seaside Villas');
  await page.getByLabel('Property code').fill('dapoli');
  await page.getByLabel('City / town').fill('Dapoli');
  await page.getByLabel('State').fill('Maharashtra');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByLabel('Time zone')).toHaveValue('Asia/Kolkata');
  await page.getByRole('button', { name: 'Continue' }).click();

  await page.getByLabel('How many').fill('3');
  await page.getByLabel('Code prefix').fill('D-');
  await page.getByLabel('Name prefix').fill('Villa');
  await page.getByLabel(/Minimum rate/).fill('2500');
  await page.getByLabel(/Base rate/).fill('3500');
  await page.getByLabel(/Maximum rate/).fill('7000');
  await page.getByRole('button', { name: /Add 3 units/ }).click();
  await expect(page.getByText('Units to create (3)')).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: /Create property and 3 units/ }).click();

  await expect(page.getByText('Property created with 3 units.')).toBeVisible();
  await expect(page.getByRole('table').getByText('D-101', { exact: true })).toBeVisible();
});
