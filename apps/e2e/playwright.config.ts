import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests (docs/TESTING.md). They drive a RUNNING web app and API, which must be
 * started first (CI does this in the e2e job). Every test signs up its own user and
 * workspace, so tests are independent and can run against a database that already has
 * data. The API must trust one proxy hop (TRUST_PROXY=1) so each test's own
 * X-Forwarded-For address gets its own sign-up rate limit.
 */
export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } },
      testIgnore: /mobile\.spec/,
    },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /mobile\.spec/ },
  ],
});
