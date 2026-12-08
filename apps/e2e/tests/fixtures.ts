import { randomInt, randomUUID } from 'node:crypto';
import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test';

export const PASSWORD = 'correct horse battery';

/** A made-up client address per browser context, so sign-up rate limits do not collide. */
const fakeClientIp = () => `10.${randomInt(1, 250)}.${randomInt(1, 250)}.${randomInt(1, 250)}`;

export const test = base.extend({
  context: async ({ browser, contextOptions }, use) => {
    const context = await browser.newContext({
      ...contextOptions,
      extraHTTPHeaders: { 'X-Forwarded-For': fakeClientIp() },
    });
    await use(context);
    await context.close();
  },
});
export { expect };

export interface Account {
  email: string;
  workspaceId: string;
}

/** Sign up through the real pages and create a workspace. Leaves the page on the dashboard. */
export async function signUpWithWorkspace(page: Page, workspace = 'E2E Stays'): Promise<Account> {
  const email = `e2e-${randomUUID().slice(0, 12)}@example.test`;
  await page.goto('/signup');
  await page.getByLabel('Your name').fill('E2E Tester');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /create account/i }).click();
  await page.waitForURL(/onboarding/);
  await page.getByLabel(/business name|workspace name/i).fill(workspace);
  await page.getByRole('button', { name: /create workspace/i }).click();
  await page.waitForURL(/dashboard/);
  const me = await (await page.request.get('/api/v1/me')).json();
  return { email, workspaceId: me.currentWorkspace.id };
}

/** State-changing API calls from tests send the app's own Origin, as the browser would. */
export function apiPost(page: Page | { request: APIRequestContext }, path: string, data?: unknown) {
  const base = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
  return page.request.post(path, { headers: { Origin: base }, data: data ?? {} });
}

/** Demo properties (two properties, 11 units) and, optionally, demo bookings. */
export async function loadDemoData(page: Page, opts: { bookings?: boolean } = {}) {
  expect((await apiPost(page, '/api/v1/properties/sample')).ok()).toBeTruthy();
  if (opts.bookings) expect((await apiPost(page, '/api/v1/bookings/sample')).ok()).toBeTruthy();
}

/** Local date `offset` days from today in India (the demo properties' time zone). */
export function dayFromToday(offset: number): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  return new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000)
    .toISOString()
    .slice(0, 10);
}
