import { describe, expect, it } from 'vitest';
import { safeNextPath } from './safe-redirect';

describe('safeNextPath (open-redirect protection)', () => {
  it('keeps same-site relative paths', () => {
    expect(safeNextPath('/settings')).toBe('/settings');
    expect(safeNextPath('/invite/abc?x=1')).toBe('/invite/abc?x=1');
  });

  it('rejects absolute, protocol-relative and odd URLs', () => {
    for (const bad of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      'javascript:alert(1)',
      'settings',
      '/\nfoo',
      '',
    ]) {
      expect(safeNextPath(bad), bad).toBe('/dashboard');
    }
    expect(safeNextPath(undefined, '/onboarding')).toBe('/onboarding');
  });
});
