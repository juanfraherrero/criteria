import { loadEnv } from './env.js';

const valid = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/criteria',
};

describe('loadEnv', () => {
  it('reads a valid environment, PORT defaulting to 3000', () => {
    expect(loadEnv(valid)).toMatchObject({ ...valid, PORT: 3000 });
  });

  it('stops on a non-Postgres or missing URL, or the removed INGEST_TOKEN, saying which', () => {
    expect(() => loadEnv({ ...valid, INGEST_TOKEN: 'x'.repeat(32) })).toThrow(
      /INGEST_TOKEN is no longer supported/,
    );
    expect(loadEnv({ ...valid, INGEST_TOKEN: '' })).toMatchObject(valid);
    expect(() => loadEnv({ ...valid, DATABASE_URL: 'mysql://x' })).toThrow(
      /DATABASE_URL/,
    );
    expect(() => loadEnv({})).toThrow(/DATABASE_URL/);
  });
});

describe('loadEnv, advise fit thresholds', () => {
  it('are optional numbers, unset when empty', () => {
    expect(loadEnv(valid).ADVISE_FIT_STRONG).toBeUndefined();
    expect(
      loadEnv({ ...valid, ADVISE_FIT_STRONG: '', ADVISE_FIT_WEAK: '' })
        .ADVISE_FIT_WEAK,
    ).toBeUndefined();
    expect(
      loadEnv({ ...valid, ADVISE_FIT_STRONG: '0.55', ADVISE_FIT_WEAK: '0.4' }),
    ).toMatchObject({ ADVISE_FIT_STRONG: 0.55, ADVISE_FIT_WEAK: 0.4 });
    expect(() => loadEnv({ ...valid, ADVISE_FIT_WEAK: '2' })).toThrow(
      /ADVISE_FIT_WEAK/,
    );
  });
});

describe('loadEnv, viewer settings', () => {
  const hash = 'scrypt:32768:8:1:c2FsdA:aGFzaA';
  it('turns the viewer on with both settings, and treats empty values as unset', () => {
    expect(
      loadEnv({
        ...valid,
        UI_PASSWORD_HASH: hash,
        UI_SESSION_SECRET: 'k'.repeat(32),
      }),
    ).toMatchObject({
      UI_PASSWORD_HASH: hash,
    });
    expect(
      loadEnv({ ...valid, UI_PASSWORD_HASH: '', UI_SESSION_SECRET: '' })
        .UI_PASSWORD_HASH,
    ).toBeUndefined();
  });

  it('refuses one without the other, a short secret, or a hash it did not make', () => {
    expect(() => loadEnv({ ...valid, UI_PASSWORD_HASH: hash })).toThrow(
      /UI_SESSION_SECRET/,
    );
    expect(() =>
      loadEnv({ ...valid, UI_PASSWORD_HASH: hash, UI_SESSION_SECRET: 'short' }),
    ).toThrow(/UI_SESSION_SECRET/);
    expect(() =>
      loadEnv({
        ...valid,
        UI_PASSWORD_HASH: 'plain',
        UI_SESSION_SECRET: 'k'.repeat(32),
      }),
    ).toThrow(/UI_PASSWORD_HASH/);
  });
});

describe('loadEnv, GITHUB_OWNER_TOKENS', () => {
  it('is empty when unset or empty', () => {
    expect(loadEnv(valid).GITHUB_OWNER_TOKENS).toEqual({});
    expect(
      loadEnv({ ...valid, GITHUB_OWNER_TOKENS: '' }).GITHUB_OWNER_TOKENS,
    ).toEqual({});
  });

  it('parses owner=token pairs, lowercasing owners', () => {
    expect(
      loadEnv({
        ...valid,
        GITHUB_OWNER_TOKENS: 'Joaco-gavernet=ghp_x, acme=ghp_y',
      }).GITHUB_OWNER_TOKENS,
    ).toEqual({ 'joaco-gavernet': 'ghp_x', acme: 'ghp_y' });
  });

  it('refuses a malformed entry without echoing the token', () => {
    expect(() =>
      loadEnv({ ...valid, GITHUB_OWNER_TOKENS: 'ghp_secretvalue' }),
    ).toThrow(/GITHUB_OWNER_TOKENS: entry 1/);
    try {
      loadEnv({ ...valid, GITHUB_OWNER_TOKENS: 'ghp_secretvalue' });
    } catch (e) {
      expect(String(e)).not.toContain('ghp_secretvalue');
    }
  });
});

describe('loadEnv, analysis keys', () => {
  it('starts without the analysis keys, and treats empty values as unset', () => {
    const env = loadEnv({
      ...valid,
      ANTHROPIC_API_KEY: '',
      VOYAGE_API_KEY: '',
      GITHUB_TOKEN: '',
    });
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.VOYAGE_API_KEY).toBeUndefined();
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(
      loadEnv({ ...valid, ANTHROPIC_API_KEY: 'k'.repeat(40) })
        .ANTHROPIC_API_KEY,
    ).toBe('k'.repeat(40));
  });

  it('refuses a key too short to be real, naming it', () => {
    expect(() => loadEnv({ ...valid, VOYAGE_API_KEY: 'x' })).toThrow(
      /VOYAGE_API_KEY/,
    );
  });
});
