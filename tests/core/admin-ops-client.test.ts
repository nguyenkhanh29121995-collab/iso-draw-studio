import { describe, expect, it } from 'vitest';
import { hostAllowed, checkHost, GitError } from '../../src/state/dbGit';
import { maintenanceActive } from '../../src/state/config';

describe('Git host allowlist', () => {
  it('allows any host when the list is empty', () => {
    expect(hostAllowed({ provider: 'github' }, [])).toBe(true);
  });
  it('matches the host, its sub-domains and a host with a port', () => {
    const hosts = ['gitlab.mybank.vn', 'github.com'];
    expect(hostAllowed({ provider: 'github' }, hosts)).toBe(true);
    expect(hostAllowed({ provider: 'gitlab', baseUrl: 'https://gitlab.mybank.vn' }, hosts)).toBe(true);
    expect(hostAllowed({ provider: 'gitlab', baseUrl: 'https://gitlab.mybank.vn:8443/' }, hosts)).toBe(true);
    expect(hostAllowed({ provider: 'gitlab', baseUrl: 'https://ci.gitlab.mybank.vn' }, hosts)).toBe(true);
    expect(hostAllowed({ provider: 'gitlab' }, hosts)).toBe(false); // gitlab.com
    expect(hostAllowed({ provider: 'gitlab', baseUrl: 'https://evilgitlab.mybank.vn.attacker.io' }, hosts)).toBe(false);
    expect(() => checkHost({ provider: 'gitlab', repo: 'a/b', branch: 'main', path: 'x.dbml' }, hosts)).toThrow(GitError);
  });
});

describe('maintenance window', () => {
  const m = { enabled: true, message: '', startsAt: 1000, endsAt: 2000, active: false };
  it('is on only inside the window', () => {
    expect(maintenanceActive(m, 500)).toBe(false);
    expect(maintenanceActive(m, 1500)).toBe(true);
    expect(maintenanceActive(m, 2500)).toBe(false);
    expect(maintenanceActive({ ...m, startsAt: 0, endsAt: 0 }, 1)).toBe(true);
    expect(maintenanceActive({ ...m, enabled: false }, 1500)).toBe(false);
  });
});
