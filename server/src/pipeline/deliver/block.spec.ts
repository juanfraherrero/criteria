import {
  buildBlock,
  fitFor,
  rank,
  select,
  type DeliverableInsight,
} from './block.js';

const ins = (
  id: string,
  kind: DeliverableInsight['kind'],
  over: Partial<DeliverableInsight> = {},
): DeliverableInsight => ({
  id,
  kind,
  text: `text of ${id}`,
  evidence: 1,
  savingUsd: null,
  fresh: true,
  ...over,
});

const node = { nodeDepth: 2, nodeMembers: 5 };

describe('fitFor', () => {
  it('is strong at the strong threshold with enough members', () => {
    expect(fitFor({ similarity: 0.5, ...node })).toBe('strong');
  });

  it('downgrades to weak when the node has too few members', () => {
    expect(fitFor({ similarity: 0.9, nodeDepth: 1, nodeMembers: 2 })).toBe(
      'weak',
    );
  });

  it('is weak from the weak threshold up to the strong one', () => {
    expect(fitFor({ similarity: 0.35, ...node })).toBe('weak');
    expect(fitFor({ similarity: 0.4999, ...node })).toBe('weak');
  });

  it('is none below the weak threshold', () => {
    expect(fitFor({ similarity: 0.3499, ...node })).toBe('none');
  });

  it('honours custom thresholds', () => {
    expect(
      fitFor(
        { similarity: 0.7, nodeDepth: 1, nodeMembers: 2 },
        { strong: 0.7, minMembers: 2 },
      ),
    ).toBe('strong');
  });
});

describe('rank', () => {
  it('orders by evidence times saving, highest first', () => {
    const out = rank([
      ins('a', 'fact', { evidence: 2, savingUsd: 1 }),
      ins('b', 'fact', { evidence: 5, savingUsd: 1 }),
      ins('c', 'fact', { evidence: 1, savingUsd: 10 }),
    ]);
    expect(out.map((i) => i.id)).toEqual(['c', 'b', 'a']);
  });

  it('values an unmeasured saving at a small default', () => {
    const out = rank([
      ins('a', 'fact', { evidence: 1, savingUsd: 0.001 }),
      ins('b', 'fact', { evidence: 1, savingUsd: null }),
    ]);
    expect(out.map((i) => i.id)).toEqual(['b', 'a']);
  });

  it('puts stale insights last whatever their score', () => {
    const out = rank([
      ins('a', 'fact', { evidence: 100, savingUsd: 5, fresh: false }),
      ins('b', 'fact', { evidence: 1 }),
    ]);
    expect(out.map((i) => i.id)).toEqual(['b', 'a']);
  });

  it('breaks ties by id and does not mutate its input', () => {
    const input = [ins('b', 'fact'), ins('a', 'fact')];
    expect(rank(input).map((i) => i.id)).toEqual(['a', 'b']);
    expect(input.map((i) => i.id)).toEqual(['b', 'a']);
  });
});

describe('select', () => {
  const all = [
    ins('f', 'fact'),
    ins('a', 'ask'),
    ins('p', 'playbook', { steps: ['x'] }),
    ins('d', 'done'),
  ];

  it('keeps every kind on a strong fit', () => {
    expect(
      select(all, 'strong')
        .map((i) => i.id)
        .sort(),
    ).toEqual(['a', 'd', 'f', 'p']);
  });

  it('drops asks and playbooks on a weak fit', () => {
    expect(
      select(all, 'weak')
        .map((i) => i.kind)
        .sort(),
    ).toEqual(['done', 'fact']);
  });

  it('selects nothing without a fit', () => {
    expect(select(all, 'none')).toEqual([]);
  });

  it('caps the result after ranking', () => {
    const many = ['a', 'b', 'c', 'd'].map((id, n) =>
      ins(id, 'fact', { evidence: n + 1 }),
    );
    expect(select(many, 'strong', { maxItems: 2 }).map((i) => i.id)).toEqual([
      'd',
      'c',
    ]);
  });
});

describe('buildBlock', () => {
  const insights = [
    ins('f1', 'fact', { text: 'Tests live next to the code.', evidence: 3 }),
    ins('f2', 'fact', { text: 'Use pnpm, not npm.', evidence: 2 }),
    ins('p1', 'playbook', {
      text: 'add endpoint',
      steps: ['Add the route', 'Add a spec'],
    }),
    ins('d1', 'done', { text: 'Run npm run lint.' }),
    ins('a1', 'ask', { text: 'Which environment is this for?' }),
  ];
  const base = {
    nodeName: 'Add an API endpoint',
    attempts: 7,
    fit: 'strong' as const,
    insights,
  };

  it('renders the exact text of a strong fit in ask mode', () => {
    expect(buildBlock({ ...base, mode: 'ask' })?.text).toBe(
      [
        '[criteria] Similar to "Add an API endpoint" (7 earlier attempts in this repository; verify if something looks off).',
        '',
        'Repo facts:',
        '- Tests live next to the code.',
        '- Use pnpm, not npm.',
        '',
        'Path that worked:',
        '1. Add the route',
        '2. Add a spec',
        '',
        'Before finishing:',
        '- Run npm run lint.',
        '',
        'If the developer did not say it:',
        '- ask the developer before starting: Which environment is this for?',
      ].join('\n'),
    );
  });

  it('renders the exact text of a strong fit in assume mode', () => {
    expect(buildBlock({ ...base, mode: 'assume' })?.text).toBe(
      [
        '[criteria] Similar to "Add an API endpoint" (7 earlier attempts in this repository; verify if something looks off).',
        '',
        'Repo facts:',
        '- Tests live next to the code.',
        '- Use pnpm, not npm.',
        '',
        'Path that worked:',
        '1. Add the route',
        '2. Add a spec',
        '',
        'Before finishing:',
        '- Run npm run lint.',
        '',
        'If the developer did not say it:',
        '- assume the most reasonable answer and state it: Which environment is this for?',
      ].join('\n'),
    );
  });

  it('renders the extractor\'s playbook and done insights cleanly, with no repeated header', () => {
    const out = buildBlock({
      nodeName: 'Add an API endpoint',
      attempts: 7,
      fit: 'strong',
      mode: 'ask',
      insights: [
        ins('p', 'playbook', {
          text: 'Path of 4 good attempts',
          steps: ['read src/a.ts', 'edit src/a.ts', 'run make check'],
        }),
        ins('d', 'done', { text: 'run make setup, then run make check' }),
      ],
    });
    expect(out?.text).toBe(
      [
        '[criteria] Similar to "Add an API endpoint" (7 earlier attempts in this repository; verify if something looks off).',
        '',
        'Path that worked:',
        '1. read src/a.ts',
        '2. edit src/a.ts',
        '3. run make check',
        '',
        'Before finishing:',
        '- run make setup, then run make check',
      ].join('\n'),
    );
  });

  it('returns null when the fit is none', () => {
    expect(buildBlock({ ...base, fit: 'none', mode: 'ask' })).toBeNull();
  });

  it('returns null when nothing is deliverable', () => {
    expect(buildBlock({ ...base, insights: [], mode: 'ask' })).toBeNull();
  });

  it('leaves asks and the playbook out on a weak fit', () => {
    const out = buildBlock({ ...base, fit: 'weak', mode: 'ask' });
    expect(out?.text).not.toContain('Path that worked:');
    expect(out?.text).not.toContain('If the developer did not say it:');
    expect(out?.kinds).toEqual(['fact', 'fact', 'done']);
  });

  it('omits empty sections', () => {
    const out = buildBlock({
      ...base,
      insights: [ins('d1', 'done', { text: 'Run lint.' })],
      mode: 'ask',
    });
    expect(out?.text.split('\n')).toEqual([
      '[criteria] Similar to "Add an API endpoint" (7 earlier attempts in this repository; verify if something looks off).',
      '',
      'Before finishing:',
      '- Run lint.',
    ]);
  });

  it('reports insight ids and kinds in output order', () => {
    const out = buildBlock({ ...base, mode: 'ask' });
    expect(out?.insightIds).toEqual(['f1', 'f2', 'p1', 'd1', 'a1']);
    expect(out?.kinds).toEqual(['fact', 'fact', 'playbook', 'done', 'ask']);
  });

  it('honours maxItems and reports only what was rendered', () => {
    const out = buildBlock({ ...base, mode: 'ask' }, { maxItems: 2 });
    expect(out?.insightIds).toEqual(['f1', 'f2']);
  });
});
