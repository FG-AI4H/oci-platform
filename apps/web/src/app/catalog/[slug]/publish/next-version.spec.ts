import { describe, expect, it } from 'vitest';
import { FIRST_VERSION, proposeNextVersion } from './next-version';

describe('proposeNextVersion', () => {
  it('proposes 1.0.0 for a dataset that has no published version', () => {
    expect(proposeNextVersion(null)).toBe('1.0.0');
    expect(FIRST_VERSION).toBe('1.0.0');
  });

  it('bumps the patch segment of the latest version', () => {
    expect(proposeNextVersion('1.0.0')).toBe('1.0.1');
    expect(proposeNextVersion('2.3.9')).toBe('2.3.10');
  });

  it('falls back to the first version when the latest is not semver', () => {
    expect(proposeNextVersion('v1')).toBe('1.0.0');
  });
});
