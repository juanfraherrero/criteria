import {
  LoginLimiter,
  hashPassword,
  isPasswordHash,
  issueSession,
  readSession,
  sessionIsValid,
  verifyPassword,
} from './auth.js';

const secret = 's'.repeat(32);
const who = {
  organizationId: '11111111-2222-3333-4444-555555555555',
  userId: '66666666-7777-8888-9999-000000000000',
};

describe('master password', () => {
  it('verifies the right password against its hash and refuses others', async () => {
    const hash = await hashPassword('correct horse battery staple');
    expect(isPasswordHash(hash)).toBe(true);
    expect(hash).not.toContain('$'); // survives .env files and compose interpolation
    await expect(
      verifyPassword('correct horse battery staple', hash),
    ).resolves.toBe(true);
    await expect(
      verifyPassword('correct horse battery stapler', hash),
    ).resolves.toBe(false);
    await expect(verifyPassword('x', 'not-a-hash')).resolves.toBe(false);
  });
});

describe('viewer session', () => {
  it('accepts a cookie it signed until it expires', () => {
    const now = 1_000_000;
    const hour = 60 * 60 * 1000;
    for (const rememberMe of [false, true]) {
      const { token, maxAge } = issueSession(secret, who, rememberMe, now);
      expect(maxAge).toBe(rememberMe ? 30 * 24 * hour : 12 * hour);
      expect(sessionIsValid(secret, token, now + maxAge - 1)).toBe(true);
      expect(sessionIsValid(secret, token, now + maxAge)).toBe(false);
    }
  });

  it('refuses a cookie signed with another secret, tampered with, or missing', () => {
    const { token, maxAge } = issueSession(secret, who);
    expect(sessionIsValid('o'.repeat(32), token)).toBe(false);
    const [, org, user, mac] = token.split('.');
    expect(
      sessionIsValid(secret, `${Date.now() + 10 * maxAge}.${org}.${user}.${mac}`),
    ).toBe(
      false,
    );
    expect(sessionIsValid(secret, undefined)).toBe(false);
    expect(sessionIsValid(secret, 'garbage')).toBe(false);
  });

  it('carries the organization and the user, or no user for the master password', () => {
    expect(readSession(secret, issueSession(secret, who).token)).toEqual(who);
    const admin = { organizationId: who.organizationId, userId: null };
    expect(readSession(secret, issueSession(secret, admin).token)).toEqual(admin);
  });

  it('refuses a cookie whose organization or user was swapped', () => {
    const { token } = issueSession(secret, who);
    const [exp, , user, mac] = token.split('.');
    const other = '99999999-2222-3333-4444-555555555555';
    expect(readSession(secret, `${exp}.${other}.${user}.${mac}`)).toBeNull();
    const [e2, org, , mac2] = token.split('.');
    expect(readSession(secret, `${e2}.${org}.-.${mac2}`)).toBeNull();
  });
});

describe('LoginLimiter', () => {
  it('blocks an address after 5 failures, until the window passes', () => {
    const l = new LoginLimiter(5, 1000);
    for (let i = 0; i < 5; i++) l.fail('a', 0);
    expect(l.blocked('a', 10)).toBe(true);
    expect(l.blocked('b', 10)).toBe(false);
    expect(l.blocked('a', 1001)).toBe(false);
  });
});
