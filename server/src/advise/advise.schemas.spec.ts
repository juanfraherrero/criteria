import { adviseRequestSchema } from './advise.schemas.js';

const base = {
  installationId: 'i',
  agent: 'claude',
  sessionId: 's',
  prompt: 'add a button',
};

describe('adviseRequestSchema', () => {
  it('defaults the mode to ask', () => {
    expect(adviseRequestSchema.parse(base).mode).toBe('ask');
  });

  it.each(['ask', 'assume'])('accepts mode %s', (mode) => {
    expect(adviseRequestSchema.parse({ ...base, mode }).mode).toBe(mode);
  });

  it('rejects any other mode', () => {
    expect(
      adviseRequestSchema.safeParse({ ...base, mode: 'guess' }).success,
    ).toBe(false);
  });
});
