import { sessionId, uuidV5 } from './ids.js';

describe('ids', () => {
  it('makes a valid, stable UUIDv5', () => {
    const id = uuidV5('x');
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(uuidV5('x')).toBe(id);
  });

  it('gives a session one ID per installation and agent', () => {
    const i = '11111111-1111-4111-8111-111111111111';
    expect(sessionId(i, 'claude', 's1')).toBe(sessionId(i, 'claude', 's1'));
    expect(sessionId(i, 'claude', 's1')).not.toBe(sessionId(i, 'codex', 's1'));
    expect(sessionId(i, 'claude', 's1')).not.toBe(
      sessionId('22222222-2222-4222-8222-222222222222', 'claude', 's1'),
    );
  });
});
