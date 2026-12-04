import { describe, expect, it } from 'vitest';
import { isValidTimeZone, loadEnv } from '../src/config/env.js';

describe('loadEnv', () => {
  it('applies safe defaults (India-first time zone, port 3001)', () => {
    const env = loadEnv({});
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3001);
    expect(env.DEFAULT_TIME_ZONE).toBe('Asia/Kolkata');
    expect(env.DATABASE_URL).toBeUndefined();
  });

  it('accepts a postgres URL and coerces PORT', () => {
    const env = loadEnv({ PORT: '8080', DATABASE_URL: 'postgresql://u:p@localhost:5432/db' });
    expect(env.PORT).toBe(8080);
    expect(env.DATABASE_URL).toBe('postgresql://u:p@localhost:5432/db');
  });

  it('rejects an invalid time zone', () => {
    expect(() => loadEnv({ DEFAULT_TIME_ZONE: 'Mars/Olympus' })).toThrow(/DEFAULT_TIME_ZONE/);
  });

  it('rejects a non-postgres database URL', () => {
    expect(() => loadEnv({ DATABASE_URL: 'mysql://localhost/db' })).toThrow(/DATABASE_URL/);
  });

  it('rejects an out-of-range port', () => {
    expect(() => loadEnv({ PORT: '70000' })).toThrow(/PORT/);
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() => loadEnv({ NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
  });
});

const PROD = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://a:b@db:5432/x',
  AUTH_DATABASE_URL: 'postgresql://c:d@db:5432/x',
  AUTH_SECRET: 'q3W8z1Lr5Tn0Yp6Kc2Vb9Hx4Mf7Gd8Js1Aa2Bb3Cc4',
  APP_PUBLIC_URL: 'https://app.example.com',
};

describe('loadEnv production and logging rules', () => {
  it('requires DATABASE_URL in production', () => {
    expect(() => loadEnv({ NODE_ENV: 'production' })).toThrow(
      /DATABASE_URL: is required in production/,
    );
    expect(loadEnv(PROD).NODE_ENV).toBe('production');
  });

  it('requires auth configuration, https and a real secret in production', () => {
    expect(() => loadEnv({ ...PROD, AUTH_DATABASE_URL: undefined })).toThrow(/AUTH_DATABASE_URL/);
    expect(() => loadEnv({ ...PROD, AUTH_SECRET: undefined })).toThrow(/AUTH_SECRET/);
    expect(() => loadEnv({ ...PROD, AUTH_SECRET: 'dev-only-' + 'x'.repeat(40) })).toThrow(
      /placeholder/,
    );
    expect(() => loadEnv({ ...PROD, AUTH_SECRET: 'short' })).toThrow(/AUTH_SECRET/);
    expect(() => loadEnv({ ...PROD, APP_PUBLIC_URL: 'http://app.example.com' })).toThrow(/https/);
  });

  it('never logs emails in production; logs them by default in development', () => {
    expect(() => loadEnv({ ...PROD, EMAIL_TRANSPORT: 'log' })).toThrow(/EMAIL_TRANSPORT/);
    expect(loadEnv(PROD).EMAIL_TRANSPORT).toBe('none');
    expect(loadEnv({}).EMAIL_TRANSPORT).toBe('log');
  });

  it('defaults to no trusted proxies, rate limiting on and a 30-day trial', () => {
    const env = loadEnv({});
    expect([env.TRUST_PROXY, env.RATE_LIMIT_ENABLED, env.TRIAL_DAYS]).toEqual([0, true, 30]);
    expect(() => loadEnv({ TRUST_PROXY: '-1' })).toThrow(/TRUST_PROXY/);
  });

  it('parses WEB_ORIGINS as a list of URLs', () => {
    expect(
      loadEnv({ WEB_ORIGINS: 'https://app.example.com, http://localhost:3000' }).WEB_ORIGINS,
    ).toEqual(['https://app.example.com', 'http://localhost:3000']);
    expect(() => loadEnv({ WEB_ORIGINS: 'not a url' })).toThrow(/WEB_ORIGINS/);
    expect(() => loadEnv({ WEB_ORIGINS: 'app:3000' })).toThrow(/WEB_ORIGINS/);
    expect(() => loadEnv({ WEB_ORIGINS: 'https://app.example.com/path' })).toThrow(/WEB_ORIGINS/);
  });

  it('defaults to JSON logs at info level', () => {
    const env = loadEnv({});
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.LOG_PRETTY).toBe(false);
    expect(loadEnv({ LOG_PRETTY: 'true' }).LOG_PRETTY).toBe(true);
    expect(() => loadEnv({ LOG_LEVEL: 'loud' })).toThrow(/LOG_LEVEL/);
  });
});

describe('isValidTimeZone', () => {
  it.each(['Asia/Kolkata', 'UTC', 'Europe/London', 'America/New_York'])('accepts %s', (tz) => {
    expect(isValidTimeZone(tz)).toBe(true);
  });
});
