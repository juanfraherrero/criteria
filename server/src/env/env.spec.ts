import { loadEnv } from './env.js';

const valid = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/thought',
  INGEST_TOKEN: 'x'.repeat(32),
};

describe('loadEnv', () => {
  it('reads a valid environment, PORT defaulting to 3000', () => {
    expect(loadEnv(valid)).toEqual({ ...valid, PORT: 3000 });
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
