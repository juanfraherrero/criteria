import { describe, expect, it } from 'vitest';
import { devicePage } from './pages.js';

// The pages' inline helpers, run against a stub root.
function showFrom(html: string) {
  const line = html.split('\n').find((l) => l.startsWith('const show ='));
  if (!line) throw new Error('no show helper in the page');
  const shown: unknown[][] = [];
  const root = { replaceChildren: (...kids: unknown[]) => shown.push(kids) };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const show = new Function('root', `${line}; return show;`)(root) as (
    ...kids: unknown[]
  ) => void;
  return { show, shown };
}

describe('pages', () => {
  it('leaves out sections that do not apply instead of printing "null"', () => {
    const { show, shown } = showFrom(devicePage('nonce'));
    show('title', null, false, 'form');
    expect(shown).toEqual([['title', 'form']]);
  });
});
