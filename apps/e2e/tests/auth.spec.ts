import { PASSWORD, expect, signUpWithWorkspace, test } from './fixtures';

test.describe('sign-up and sign-in', () => {
  test('a new user signs up, creates a workspace, signs out and back in', async ({ page }) => {
    const { email } = await signUpWithWorkspace(page, 'Auth Stays');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(/login/);

    // Protected pages send a signed-out visitor to sign-in.
    await page.goto('/bookings');
    await page.waitForURL(/login/);

    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('not the password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL(/login/);

    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'));
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  });

  test('session cookies are HttpOnly and SameSite', async ({ page, context }) => {
    await signUpWithWorkspace(page, 'Cookie Stays');
    const session = (await context.cookies()).find((c) => /session_token/.test(c.name));
    expect(session, 'session cookie').toBeTruthy();
    expect(session!.httpOnly).toBe(true);
    expect(session!.sameSite).toBe('Lax');
  });
});
