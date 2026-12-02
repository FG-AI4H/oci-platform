import { describe, expect, it } from 'vitest';
import { DEFAULT_LOCAL_USER, localIdentity } from './local-identity';

describe('localIdentity (#841)', () => {
  it('trims the user name', () => {
    expect(localIdentity({ user: '  lab-reader-c ', roles: 'annotator' })).toEqual({
      user: 'lab-reader-c',
      roles: 'annotator',
    });
  });

  it('trims and lower-cases each role, dropping empty entries', () => {
    expect(localIdentity({ user: 'a', roles: ' Annotator , host ,, ' })?.roles).toBe(
      'annotator,host',
    );
  });

  it('refuses a name made only of spaces', () => {
    expect(localIdentity({ user: '   ', roles: 'annotator' })).toBeNull();
  });

  it('signs in as the default local user when the name is left empty', () => {
    expect(localIdentity({ user: '', roles: '' })).toEqual({
      user: DEFAULT_LOCAL_USER,
      roles: 'host,admin',
    });
    expect(localIdentity({})).toEqual({ user: DEFAULT_LOCAL_USER, roles: 'host,admin' });
  });
});
