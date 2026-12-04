import { describe, expect, it } from 'vitest';
import { redact, REDACTED } from '../src/db/audit.js';

describe('redact', () => {
  it('masks sensitive keys at any depth, including inside arrays', () => {
    expect(
      redact({
        password: 'p',
        accessToken: 't',
        api_key: 'k',
        'X-Api-Key': 'k2',
        clientSecret: 's',
        credentials: { user: 'u' },
        authorization: 'Bearer x',
        guestPin: '1234',
        list: [{ refreshToken: 'r', ok: 1 }],
        name: 'Sea View 1BHK',
      }),
    ).toEqual({
      password: REDACTED,
      accessToken: REDACTED,
      api_key: REDACTED,
      'X-Api-Key': REDACTED,
      clientSecret: REDACTED,
      credentials: REDACTED,
      authorization: REDACTED,
      guestPin: REDACTED,
      list: [{ refreshToken: REDACTED, ok: 1 }],
      name: 'Sea View 1BHK',
    });
  });

  it('keeps non-sensitive values and serialises dates', () => {
    const d = new Date('2026-12-04T00:00:00.000Z');
    expect(redact({ at: d, n: 1, s: 'x', nil: null })).toEqual({
      at: '2026-12-04T00:00:00.000Z',
      n: 1,
      s: 'x',
      nil: null,
    });
  });

  it('does not mutate its input', () => {
    const input = { token: 'abc' };
    redact(input);
    expect(input.token).toBe('abc');
  });
});
