import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bookingImportTemplate } from '../src/bookings/booking-csv.js';
import { competitorTemplate } from '../src/market/competitor-csv.js';
import { PropertiesService } from '../src/properties/properties.service.js';

/**
 * The data-migration templates in docs/launch/templates are the same files the app offers for
 * download (docs/launch/DATA_MIGRATION.md). Regenerate with UPDATE_TEMPLATES=1.
 */
const DIR = join(import.meta.dirname, '../../../docs/launch/templates');
const templates: Record<string, () => string> = {
  'bloomstone-inventory-template.csv': () =>
    PropertiesService.prototype.csvTemplate.call(null as never),
  'bloomstone-bookings-template.csv': bookingImportTemplate,
  'bloomstone-competitor-rates-template.csv': competitorTemplate,
};

describe('data-migration templates', () => {
  for (const [file, make] of Object.entries(templates)) {
    it(`${file} matches the app's download`, async () => {
      const path = join(DIR, file);
      if (process.env.UPDATE_TEMPLATES === '1') {
        const { writeFileSync } = await import('node:fs');
        writeFileSync(path, make());
      }
      expect(readFileSync(path, 'utf8')).toBe(make());
    });
  }
});
