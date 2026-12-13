import { loadEnv } from './env.js';

const valid = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/thought',
  INGEST_TOKEN: 'x'.repeat(32),
};

describe('loadEnv', () => {
  it('reads a valid environment, PORT defaulting to 3000', () => {
    expect(loadEnv(valid)).toMatchObject({ ...valid, PORT: 3000 });
  });

  it('stops on a short token or a non-Postgres URL, saying which', () => {
    expect(() => loadEnv({ ...valid, INGEST_TOKEN: 'short' })).toThrow(
      /INGEST_TOKEN/,
    );
    expect(() => loadEnv({ ...valid, DATABASE_URL: 'mysql://x' })).toThrow(
      /DATABASE_URL/,
    );
    expect(() => loadEnv({ INGEST_TOKEN: valid.INGEST_TOKEN })).toThrow(
      /DATABASE_URL/,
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
