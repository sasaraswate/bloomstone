import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { sampleCalendar } from './sample-calendar.js';

/**
 * Writes docs/samples/pricing-90-days.csv from the demo data:
 *   pnpm --filter @bloomstone/api pricing:sample [YYYY-MM-DD] [UNIT-CODE]
 */
const today = process.argv[2] ?? new Date().toISOString().slice(0, 10);
if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('date must be YYYY-MM-DD');
const out = resolve(import.meta.dirname, '../../../../docs/samples/pricing-90-days.csv');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, sampleCalendar(today, process.argv[3] ?? 'G-101'));
process.stdout.write(`wrote ${out}\n`);
