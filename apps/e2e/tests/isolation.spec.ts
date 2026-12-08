import { apiPost, expect, loadDemoData, signUpWithWorkspace, test } from './fixtures';

test('one workspace never sees another workspace’s data', async ({ browser, page }) => {
  const a = await signUpWithWorkspace(page, 'Alpha Stays');
  await loadDemoData(page, { bookings: true });
  const props = (await (await page.request.get('/api/v1/properties')).json()).items as {
    id: string;
    name: string;
  }[];
  const bookings = (await (await page.request.get('/api/v1/bookings?view=all')).json()).items as {
    id: string;
  }[];
  expect(props.length).toBeGreaterThan(0);
  expect(bookings.length).toBeGreaterThan(0);

  // A second, unrelated user in a separate browser session.
  const ctxB = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '10.250.1.2' } });
  const pageB = await ctxB.newPage();
  await signUpWithWorkspace(pageB, 'Beta Stays');

  // Their own lists are empty.
  expect((await (await pageB.request.get('/api/v1/properties')).json()).items).toEqual([]);

  // Direct links to the other workspace's records find nothing.
  await pageB.goto(`/properties/${props[0]!.id}`);
  await expect(pageB.getByText(props[0]!.name)).toHaveCount(0);
  expect((await pageB.request.get(`/api/v1/properties/${props[0]!.id}`)).status()).toBe(404);
  expect((await pageB.request.get(`/api/v1/bookings/${bookings[0]!.id}`)).status()).toBe(404);

  // Naming the other workspace explicitly is refused: membership is checked by the server.
  const forced = await pageB.request.get('/api/v1/properties', {
    headers: { 'X-Tenant-Id': a.workspaceId },
  });
  expect(forced.status()).toBe(403);
  const forcedWrite = await apiPost(pageB, '/api/v1/properties/sample');
  expect(
    (await (await pageB.request.get('/api/v1/properties')).json()).items.length,
  ).toBeGreaterThan(0);
  expect(forcedWrite.ok()).toBeTruthy();
  // Loading demo data in B did not touch A.
  expect((await (await page.request.get('/api/v1/properties')).json()).items.length).toBe(
    props.length,
  );
  await ctxB.close();
});
