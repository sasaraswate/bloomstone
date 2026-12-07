#!/usr/bin/env node
/**
 * Modest MVP load test (docs/TESTING.md). No dependencies: Node 22's fetch.
 *
 *   node scripts/load/load-test.mjs [--users 20] [--seconds 60] [--base http://localhost:3000]
 *
 * Each virtual user signs up, creates a workspace with the demo data (2 properties,
 * 11 units, demo bookings), then repeats a typical session through the web app's
 * same-origin API proxy: /me, bookings list, a booking, the month calendar, the pricing
 * calendar, the 30-day report, and creates a booking every 5th round. ~1 s think time
 * between requests. NEVER point this at production: it creates accounts and data.
 *
 * The API must trust one proxy hop (TRUST_PROXY=1) so each user's X-Forwarded-For gets its
 * own sign-up limit; the per-user API limit (300/min) still applies.
 */
import { randomUUID } from 'node:crypto';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const BASE = arg('base', process.env.E2E_BASE_URL ?? 'http://localhost:3000');
const USERS = Number(arg('users', 20));
const SECONDS = Number(arg('seconds', 60));
const THINK_MS = Number(arg('think', 1000));
if (/bloomstone\.(in|com|app)/.test(BASE) && !process.env.I_KNOW) {
  console.error('Refusing to load-test what looks like a production host.');
  process.exit(2);
}

const samples = new Map(); // name -> [ms]
const errors = new Map(); // name -> count
const record = (name, ms, ok) => {
  if (!samples.has(name)) samples.set(name, []);
  samples.get(name).push(ms);
  if (!ok) errors.set(name, (errors.get(name) ?? 0) + 1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

class User {
  constructor(n) {
    this.n = n;
    this.cookies = new Map();
    this.ip = `10.77.${Math.floor(n / 250)}.${(n % 250) + 1}`;
  }
  async req(name, method, path, body, { measure = true } = {}) {
    const headers = {
      'X-Forwarded-For': this.ip,
      Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
    };
    if (method !== 'GET') {
      headers.Origin = BASE;
      headers['Content-Type'] = 'application/json';
    }
    const t0 = performance.now();
    let res;
    try {
      res = await fetch(BASE + path, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'manual',
      });
    } catch (e) {
      if (measure) record(name, performance.now() - t0, false);
      throw e;
    }
    const text = await res.text();
    const ms = performance.now() - t0;
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      this.cookies.set(kv.slice(0, i), kv.slice(i + 1));
    }
    if (measure) record(name, ms, res.status < 400 || res.status === 409);
    return { status: res.status, json: () => JSON.parse(text) };
  }
  async setup() {
    const email = `load-${randomUUID().slice(0, 10)}@example.test`;
    const s = await this.req(
      'setup',
      'POST',
      '/api/v1/auth/sign-up/email',
      { name: `Load ${this.n}`, email, password: 'correct horse battery' },
      { measure: false },
    );
    if (s.status !== 200) throw new Error(`sign-up ${s.status}`);
    const w = await this.req(
      'setup',
      'POST',
      '/api/v1/workspaces',
      { name: `Load Stays ${this.n}` },
      { measure: false },
    );
    if (w.status !== 201) throw new Error(`workspace ${w.status}`);
    await this.req('setup', 'POST', '/api/v1/properties/sample', {}, { measure: false });
    await this.req('setup', 'POST', '/api/v1/bookings/sample', {}, { measure: false });
    this.units = (
      await this.req('setup', 'GET', '/api/v1/units', null, { measure: false }).then((r) =>
        r.json(),
      )
    ).items.map((u) => u.id);
    this.bookings = (
      await this.req('setup', 'GET', '/api/v1/bookings?view=all', null, { measure: false }).then(
        (r) => r.json(),
      )
    ).items.map((b) => b.id);
  }
  async session(deadline) {
    let round = 0;
    while (Date.now() < deadline) {
      round++;
      const steps = [
        () => this.req('GET /me', 'GET', '/api/v1/me'),
        () => this.req('GET /bookings', 'GET', '/api/v1/bookings'),
        () =>
          this.req(
            'GET /bookings/:id',
            'GET',
            `/api/v1/bookings/${this.bookings[round % this.bookings.length]}`,
          ),
        () =>
          this.req(
            'GET /calendar (month)',
            'GET',
            `/api/v1/calendar?from=${day(-3)}&to=${day(28)}`,
          ),
        () =>
          this.req(
            'GET /pricing/calendar',
            'GET',
            `/api/v1/pricing/calendar?unitId=${this.units[round % this.units.length]}&from=${day(0)}&to=${day(41)}`,
          ),
        () =>
          this.req(
            'GET /reports (30 days)',
            'GET',
            `/api/v1/reports?from=${day(-30)}&to=${day(0)}`,
          ),
      ];
      if (round % 5 === 0) {
        const offset = 90 + this.n * 3 + round * 4;
        steps.push(() =>
          this.req('POST /bookings', 'POST', '/api/v1/bookings', {
            unitId: this.units[round % this.units.length],
            checkIn: day(offset),
            checkOut: day(offset + 2),
            guest: { fullName: `Load Guest ${this.n}-${round}` },
          }),
        );
      }
      for (const step of steps) {
        if (Date.now() >= deadline) break;
        await step().catch(() => {});
        await sleep(THINK_MS * (0.5 + Math.random()));
      }
    }
  }
}

const pct = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0;
};

console.log(`Load test: ${USERS} users for ${SECONDS} s against ${BASE}`);
const users = Array.from({ length: USERS }, (_, i) => new User(i));
const t0 = Date.now();
await Promise.all(users.map((u) => u.setup()));
console.log(
  `setup (sign-up + workspace + demo data for ${USERS} users): ${((Date.now() - t0) / 1000).toFixed(1)} s`,
);
const start = Date.now();
await Promise.all(users.map((u) => u.session(start + SECONDS * 1000)));
const elapsed = (Date.now() - start) / 1000;

let total = 0;
let failed = 0;
const rows = [];
for (const [name, arr] of samples) {
  total += arr.length;
  failed += errors.get(name) ?? 0;
  rows.push([
    name,
    arr.length,
    errors.get(name) ?? 0,
    pct(arr, 50),
    pct(arr, 95),
    pct(arr, 99),
    Math.max(...arr),
  ]);
}
const pad = (v, n) => String(v).padStart(n);
console.log(
  `\n${'request'.padEnd(24)}${pad('count', 7)}${pad('errors', 8)}${pad('p50 ms', 9)}${pad('p95 ms', 9)}${pad('p99 ms', 9)}${pad('max ms', 9)}`,
);
for (const r of rows) {
  console.log(
    `${r[0].padEnd(24)}${pad(r[1], 7)}${pad(r[2], 8)}${pad(r[3].toFixed(0), 9)}${pad(r[4].toFixed(0), 9)}${pad(r[5].toFixed(0), 9)}${pad(r[6].toFixed(0), 9)}`,
  );
}
console.log(
  `\ntotal ${total} requests in ${elapsed.toFixed(0)} s = ${(total / elapsed).toFixed(1)} req/s; errors ${failed} (${((failed / Math.max(1, total)) * 100).toFixed(2)}%)`,
);
process.exit(failed / Math.max(1, total) > 0.01 ? 1 : 0);
