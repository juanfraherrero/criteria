import {
  displayPrefix,
  hashSecret,
  looksLikeApiToken,
  newApiToken,
  newUserCode,
  normalizeUserCode,
} from './tokens.js';
import { RateLimiter } from './rate-limit.js';

describe('API tokens', () => {
  it('are crt_ and 40 base62 characters, all different', () => {
    const tokens = new Set(Array.from({ length: 100 }, newApiToken));
    expect(tokens.size).toBe(100);
    for (const t of tokens) expect(looksLikeApiToken(t)).toBe(true);
    expect(looksLikeApiToken('x'.repeat(44))).toBe(false);
  });

  it('are stored as a SHA-256 and shown by a short prefix', () => {
    const t = newApiToken();
    expect(hashSecret(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSecret(t)).toBe(hashSecret(t));
    expect(displayPrefix(t)).toBe(t.slice(0, 10));
  });
});

describe('user codes', () => {
  it('are XXXX-XXXX without vowels and read back however they are typed', () => {
    const code = newUserCode();
    expect(code).toMatch(/^[B-DF-HJ-NP-TV-XZ]{4}-[B-DF-HJ-NP-TV-XZ]{4}$/);
    expect(normalizeUserCode(code.toLowerCase().replace('-', ' '))).toBe(code);
    expect(normalizeUserCode('AAAA-AAAA')).toBeNull();
    expect(normalizeUserCode('BCD')).toBeNull();
  });
});

describe('RateLimiter', () => {
  it('allows max hits per window and key', () => {
    const l = new RateLimiter(2, 1000);
    expect([l.allow('a', 0), l.allow('a', 1), l.allow('a', 2)]).toEqual([
      true,
      true,
      false,
    ]);
    expect(l.allow('b', 2)).toBe(true);
    expect(l.allow('a', 1001)).toBe(true);
  });
});
