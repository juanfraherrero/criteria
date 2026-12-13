import { withoutNul } from './sanitize.js';

describe('withoutNul', () => {
  it('replaces U+0000 in strings and keys, at any depth', () => {
    expect(
      withoutNul({
        a: 'x\u0000y',
        'k\u0000': [1, { b: '\u0000' }],
        n: null,
        t: true,
      }),
    ).toEqual({ a: 'x�y', 'k�': [1, { b: '�' }], n: null, t: true });
  });

  it('leaves the text "\\u0000" (a backslash, then u0000) alone', () => {
    expect(withoutNul({ s: '\\u0000' })).toEqual({ s: '\\u0000' });
  });
});
