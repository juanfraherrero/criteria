import { describe, expect, it } from 'vitest';
import { pickByWords } from './advise.lexical.js';

const nodes = [
  {
    id: 'g_auth',
    category: 'feature',
    name: 'Login and sessions',
    texts: ['Run the auth migrations before the login tests.'],
  },
  {
    id: 'g_ui',
    category: 'ui',
    name: 'Table styling',
    texts: ['The table component reads its columns from props.'],
  },
  { id: 'g_empty', category: 'tests', name: 'Login tests', texts: [] },
];

describe('pickByWords', () => {
  it('picks the group sharing the most words with the prompt', () => {
    const p = pickByWords('add a remember-me option to the login sessions', nodes);
    expect(p?.id).toBe('g_auth');
    expect(p!.shared).toBeGreaterThanOrEqual(2);
  });

  it('needs two shared words and a share of the prompt', () => {
    expect(pickByWords('login', nodes)).toBeNull();
    expect(
      pickByWords(
        'login sessions payments refunds invoices taxes currency rounding receipts ledger exports webhooks retries queues',
        nodes,
      ),
    ).toBeNull();
  });

  it('skips groups without insights and prompts without words', () => {
    expect(pickByWords('fix the login tests', nodes)?.id).toBe('g_auth');
    expect(pickByWords('the and of', nodes)).toBeNull();
  });
});
