import { dayFromToday, expect, loadDemoData, signUpWithWorkspace, test } from './fixtures';

// Pilot defect D-01: existing bookings are imported from a CSV, checked first, all-or-nothing.
test('existing bookings import from CSV: checked, refused with row numbers, then imported', async ({
  page,
}) => {
  await signUpWithWorkspace(page, 'Import Stays');
  await loadDemoData(page);
  await page.goto('/bookings');
  await page.getByRole('link', { name: 'Import bookings' }).click();
  await expect(page.getByRole('heading', { name: 'Import existing bookings' })).toBeVisible();

  const header =
    'property_code,unit_code,check_in,check_out,status,guest_name,adults,channel,external_booking_id,room_revenue';
  const good = [
    `DEMO-GOA,G-101,${dayFromToday(30)},${dayFromToday(33)},confirmed,E2E Import Guest,2,airbnb,HME2E001,12000`,
    `DEMO-GOA,G-102,${dayFromToday(30)},${dayFromToday(32)},,E2E Import Guest Two,1,direct,,`,
  ];
  const file = (rows: string[]) => ({
    name: 'bookings.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from([header, ...rows].join('\n') + '\n'),
  });

  // An overlapping row: the whole file is refused and the row named.
  await page
    .locator('#csv-file')
    .setInputFiles(
      file([
        ...good,
        `DEMO-GOA,G-101,${dayFromToday(31)},${dayFromToday(32)},confirmed,E2E Overlap,1,direct,,`,
      ]),
    );
  await expect(page.getByText('The file has 1 problem. Nothing was imported.')).toBeVisible();
  await expect(page.getByRole('cell', { name: /These dates overlap booking BK-/ })).toBeVisible();

  await page.locator('#csv-file').setInputFiles(file(good));
  await expect(page.getByText('The file is valid (2 rows)')).toBeVisible();
  await page.getByRole('button', { name: 'Import now' }).click();
  await expect(page.getByText('Imported 2 bookings; 0 already here.')).toBeVisible();

  await page.goto('/bookings?view=all&q=HME2E001');
  await expect(page.getByText('E2E Import Guest', { exact: true })).toBeVisible();
});
