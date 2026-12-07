import { expect, test } from './fixtures';

test('pages and API responses carry security headers', async ({ page }) => {
  const res = await page.goto('/login');
  const h = res!.headers();
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(h['content-security-policy']).toContain("object-src 'none'");
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['x-frame-options']).toBe('DENY');
  expect(h['x-powered-by']).toBeUndefined();

  const api = await page.request.get('/api/v1/me');
  expect(api.status()).toBe(401);
  expect(api.headers()['x-content-type-options']).toBe('nosniff');

  const cross = await page.request.post('/api/v1/workspaces', {
    headers: { Origin: 'https://evil.example' },
    data: { name: 'x' },
  });
  expect(cross.status()).toBe(403);
});
