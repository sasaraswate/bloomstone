import { readFileSync } from 'node:fs';
import { todayIn } from '../../src/bookings/dates.js';

export const TZ = 'Asia/Kolkata';
export const today = todayIn(TZ);
/** YYYY-MM-DD, n days from today in the property time zone. */
export const day = (n: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Read a fixture and replace {{D+n}} / {{D-n}} with compact dates (YYYYMMDD). */
export function fixture(name: string): string {
  const raw = readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
  return raw.replace(/\{\{D([+-]\d+)\}\}/g, (_, n: string) => day(Number(n)).replaceAll('-', ''));
}
