import {
  consensus,
  discriminative,
  doneSteps,
  lcs,
  normalizeCommand,
  normalizeStep,
  normalizeSteps,
  stepKey,
  type NormStep,
} from './pattern.js';

const n = (action: NormStep['action'], target = ''): NormStep => ({
  action,
  target,
});
const seq = (...keys: [NormStep['action'], string?][]) =>
  keys.map(([a, t]) => n(a, t));
const bash = (input: string) => normalizeStep({ tool: 'Bash', input });

describe('normalizeStep', () => {
  it('maps Read to read and Edit, Write and MultiEdit to edit, with relative paths and no line ranges', () => {
    expect(normalizeStep({ tool: 'Read', input: './src/a.ts:10-20' })).toEqual(
      n('read', 'src/a.ts'),
    );
    expect(normalizeStep({ tool: 'Edit', input: 'src/a.ts#L3-L9' })).toEqual(
      n('edit', 'src/a.ts'),
    );
    expect(normalizeStep({ tool: 'Write', input: 'b.ts' })).toEqual(
      n('edit', 'b.ts'),
    );
    expect(normalizeStep({ tool: 'MultiEdit', input: 'b.ts' })).toEqual(
      n('edit', 'b.ts'),
    );
  });

  it('maps Grep and Glob to a bare search', () => {
    expect(normalizeStep({ tool: 'Grep', input: 'foo src' })).toEqual(
      n('search'),
    );
    expect(normalizeStep({ tool: 'Glob', input: '**/*.ts' })).toEqual(
      n('search'),
    );
  });

  it('keeps the subcommand for make, npm, npx, go and git, and only the binary for others', () => {
    expect(bash('make check')).toEqual(n('run', 'make check'));
    expect(bash('npm test -- --watch')).toEqual(n('run', 'npm test'));
    expect(bash('npm run lint')).toEqual(n('run', 'npm run lint'));
    expect(bash('npx vitest run src/x')).toEqual(n('run', 'npx vitest'));
    expect(bash('go test ./...')).toEqual(n('run', 'go test'));
    expect(bash('git -C x status')).toEqual(n('run', 'git x'));
    expect(bash('./bin/criteria status')).toEqual(n('run', 'criteria'));
    expect(bash('FOO=1 pytest -q')).toEqual(n('run', 'pytest'));
  });

  it('looks past cd and pipes to the command that matters', () => {
    expect(bash('cd server && npm test')).toEqual(n('run', 'npm test'));
    expect(bash('make check | tail -5')).toEqual(n('run', 'make check'));
  });

  it('splits a command line into its commands and keeps every one', () => {
    const cmds = (input: string) =>
      normalizeCommand({ tool: 'Bash', input }).map(stepKey);
    expect(cmds('make setup && make check')).toEqual([
      'run make setup',
      'run make check',
    ]);
    expect(cmds('cd x; npm test || npm run lint | tee out')).toEqual([
      'run npm test',
      'run npm run lint',
      'run tee',
    ]);
    expect(cmds('make check | tail -5')).toEqual(['run make check']);
    expect(cmds('ls')).toEqual([]);
    expect(normalizeCommand({ tool: 'Read', input: 'a.ts' })).toEqual([
      n('read', 'a.ts'),
    ]);
    expect(
      normalizeSteps([{ tool: 'Bash', input: 'make setup && make check' }]),
    ).toEqual([n('run', 'make setup'), n('run', 'make check')]);
  });

  it('treats read-only shell commands as noise', () => {
    for (const c of [
      'head -5 a.txt',
      'tail -f log',
      'grep -rn foo src',
      'rg foo',
      'find . -name x',
      'wc -l a',
      'sed -n 1,5p a',
      "awk '{print}' a",
      'sort a',
      'uniq a',
      'diff a b',
      'git ls-files',
      'git log --oneline',
      'git status',
      'git diff HEAD',
      'git show abc',
    ])
      expect(bash(c), c).toBeNull();
    expect(bash('sed -i s/a/b/ f')).toEqual(n('run', 'sed'));
    expect(bash('git commit -m x')).toEqual(n('run', 'git commit'));
  });

  it('collapses consecutive duplicate steps', () => {
    const edit = { tool: 'Edit', input: 'src/v2/routes.js' };
    expect(
      normalizeSteps([
        edit,
        edit,
        { tool: 'Read', input: 'a' },
        edit,
        { tool: 'Bash', input: 'grep x' },
      ]),
    ).toEqual([
      n('edit', 'src/v2/routes.js'),
      n('read', 'a'),
      n('edit', 'src/v2/routes.js'),
    ]);
  });

  it('drops noise commands: ls, pwd, cat, echo, cd', () => {
    for (const c of ['ls -la', 'pwd', 'cat src/a.ts', 'echo hi', 'cd /tmp'])
      expect(bash(c)).toBeNull();
    expect(
      normalizeSteps([
        { tool: 'Bash', input: 'ls' },
        { tool: 'Bash', input: 'make check' },
      ]),
    ).toEqual([n('run', 'make check')]);
  });

  it('keeps other tools by name', () => {
    expect(normalizeStep({ tool: 'Task', input: 'x' })).toEqual(
      n('other', 'Task'),
    );
  });
});

describe('lcs', () => {
  it('returns the longest common subsequence of two normalised sequences', () => {
    const a = seq(
      ['read', 'a'],
      ['search'],
      ['edit', 'a'],
      ['run', 'make check'],
    );
    const b = seq(
      ['edit', 'a'],
      ['read', 'a'],
      ['edit', 'a'],
      ['run', 'make check'],
    );
    expect(lcs(a, b).map(stepKey)).toEqual([
      'read a',
      'edit a',
      'run make check',
    ]);
  });

  it('is empty when nothing is shared', () => {
    expect(lcs(seq(['read', 'a']), seq(['read', 'b']))).toEqual([]);
    expect(lcs([], seq(['read', 'b']))).toEqual([]);
  });
});

describe('consensus', () => {
  const core = [
    ['read', 'src/v2/routes.js'],
    ['edit', 'src/v2/routes.js'],
    ['edit', 'spec/api.spec.js'],
    ['run', 'make check'],
  ] as [NormStep['action'], string][];

  it('recovers the ordered core of 3 sessions from the noise around it', () => {
    const s1 = seq(
      ['search'],
      core[0],
      ['read', 'README.md'],
      core[1],
      core[2],
      core[3],
    );
    const s2 = seq(
      core[0],
      ['read', 'package.json'],
      core[1],
      ['search'],
      core[2],
      core[3],
    );
    const s3 = seq(['run', 'npm test'], core[0], core[1], core[2], core[3], [
      'run',
      'git status',
    ]);
    const c = consensus([s1, s2, s3]);
    expect(c.map((x) => stepKey(x.step))).toEqual([
      'read src/v2/routes.js',
      'edit src/v2/routes.js',
      'edit spec/api.spec.js',
      'run make check',
    ]);
    expect(c.every((x) => x.support === 1)).toBe(true);
  });

  it('keeps a step 2 of 3 sessions share with its support, and drops it above the bar', () => {
    const a = seq(['read', 'x'], ['edit', 'x'], ['run', 'make check']);
    const b = seq(['read', 'x'], ['edit', 'x'], ['run', 'make check']);
    const c = seq(['read', 'x'], ['run', 'make check']);
    const out = consensus([a, b, c]);
    const edit = out.find((x) => stepKey(x.step) === 'edit x');
    expect(edit?.support).toBeCloseTo(2 / 3);
    expect(
      consensus([a, b, c], { minSupport: 0.9 }).map((x) => stepKey(x.step)),
    ).toEqual(['read x', 'run make check']);
  });

  it('returns nothing for no sequences', () => {
    expect(consensus([])).toEqual([]);
  });
});

describe('doneSteps', () => {
  it('returns the steps most sequences end with', () => {
    const a = seq(['edit', 'a'], ['run', 'make check']);
    const b = seq(['edit', 'b'], ['run', 'make check'], ['run', 'git status']);
    const c = seq(['edit', 'c'], ['run', 'npm test']);
    const out = doneSteps([a, b, c]);
    expect(out.map((x) => stepKey(x.step))).toEqual(['run make check']);
    expect(out[0].support).toBeCloseTo(2 / 3);
  });

  it('prefers the run steps of the last 5 steps, over a trailing edit', () => {
    const a = seq(
      ['run', 'make setup'],
      ['edit', 'a'],
      ['edit', 'b'],
      ['edit', 'c'],
      ['run', 'make check'],
      ['edit', 'd'],
    );
    expect(doneSteps([a, a]).map((d) => stepKey(d.step))).toEqual([
      'run make check',
    ]);
    const b = seq(['run', 'make setup'], ['run', 'make check']);
    expect(doneSteps([b, b]).map((d) => stepKey(d.step))).toEqual([
      'run make setup',
      'run make check',
    ]);
  });

  it('falls back to the last 3 steps of any kind without run steps', () => {
    const a = seq(['edit', 'a'], ['edit', 'b'], ['edit', 'c'], ['edit', 'd']);
    expect(doneSteps([a, a]).map((d) => stepKey(d.step)).sort()).toEqual([
      'edit b',
      'edit c',
      'edit d',
    ]);
    const old = seq(['run', 'make check'], ['edit', 'a'], ['edit', 'b'], ['edit', 'c'], ['edit', 'd'], ['edit', 'e']);
    expect(doneSteps([old, old]).map((d) => stepKey(d.step))).not.toContain(
      'run make check',
    );
  });
});

describe('discriminative', () => {
  it('keeps steps more frequent in good sequences than in bad ones', () => {
    const check = n('run', 'make check');
    const read = n('read', 'a');
    const good = [
      seq(['read', 'a'], ['run', 'make check']),
      seq(['read', 'a'], ['run', 'make check']),
    ];
    const bad = [seq(['read', 'a']), seq(['read', 'a'], ['run', 'make check'])];
    const out = discriminative(good, bad, [check, read]);
    expect(out).toEqual([{ step: check, good: 1, bad: 0.5 }]);
  });

  it('treats a step missing from every bad sequence as rate 0', () => {
    const s = n('run', 'make check');
    expect(discriminative([[s]], [], [s])).toEqual([
      { step: s, good: 1, bad: 0 },
    ]);
  });
});
