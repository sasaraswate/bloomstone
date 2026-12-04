import { describe, expect, it } from 'vitest';
import { parseWebEnv } from '../lib/env.server';

describe('parseWebEnv', () => {
  it('defaults API_INTERNAL_URL for local development', () => {
    expect(parseWebEnv({}).API_INTERNAL_URL).toBe('http://localhost:3001');
  });
  it('rejects a malformed API_INTERNAL_URL', () => {
    expect(() => parseWebEnv({ API_INTERNAL_URL: 'api:3001' })).toThrow(/API_INTERNAL_URL/);
    expect(() => parseWebEnv({ API_INTERNAL_URL: 'file:///etc/passwd' })).toThrow(
      /API_INTERNAL_URL/,
    );
    expect(parseWebEnv({ API_INTERNAL_URL: 'http://api:3001' }).API_INTERNAL_URL).toBe(
      'http://api:3001',
    );
  });
});
