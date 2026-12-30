import { type Llm, LlmError, NoModelError } from '../../analysis/llm.js';
import type { Embedder } from '../../analysis/voyage.js';
import type {
  GroupingStore,
  NodeRow,
  SaveTrees,
  StoredTrees,
  TaskInput,
} from './grouping.repository.js';
import { GroupingService, taskText } from './grouping.service.js';
import type { GroupNode } from './tree.js';

// An in-memory store with the repository's semantics.
class FakeStore implements GroupingStore {
  inputs: TaskInput[] = [];
  vectors = new Map<string, { text: string; vector: number[] }>();
  saved: SaveTrees | null = null;
  version = 0;

  taskInputs() {
    return Promise.resolve(this.inputs);
  }
  taskEmbeddings(ids: string[]) {
    return Promise.resolve(
      new Map(
        ids.filter((i) => this.vectors.has(i)).map((i) => [i, this.vectors.get(i)!]),
      ),
    );
  }
  saveTaskEmbeddings(
    _model: string,
    rows: { attemptId: string; text: string; vector: number[] }[],
  ) {
    for (const r of rows) this.vectors.set(r.attemptId, r);
    return Promise.resolve();
  }
  loadTrees(): Promise<StoredTrees> {
    const trees = new Map<string, GroupNode>();
    const names = new Map<string, string | null>();
    const byId = new Map<string, GroupNode>();
    for (const n of this.saved?.nodes ?? []) {
      const node: GroupNode = {
        id: n.id,
        parentId: n.parentId,
        centroid: n.centroid,
        members: n.members,
        children: [],
        noFit: n.noFit,
      };
      byId.set(n.id, node);
      names.set(n.id, n.name);
      const parent = n.parentId ? byId.get(n.parentId) : undefined;
      if (parent) parent.children.push(node);
      else trees.set(n.category, node);
    }
    return Promise.resolve({ version: this.version, trees, names });
  }
  saveTrees(_repo: string, save: SaveTrees) {
    this.saved = save;
    this.version = save.version;
    return Promise.resolve();
  }
}

// Intents decide the vector: "export" points one way, "filter" another,
// "tests" a third, "blend" halfway between the first two.
const axis = (t: string) => {
  const v = [0, 0, 0, 0];
  if (t.includes('blend')) {
    v[0] = v[1] = Math.SQRT1_2;
  } else {
    v[/export/.test(t) ? 0 : /filter/.test(t) ? 1 : 2] = 1;
  }
  return v;
};

function setup(opts: { noEmbedder?: boolean; llm?: Llm } = {}) {
  const store = new FakeStore();
  const embed = vi.fn((texts: string[]) =>
    Promise.resolve(texts.map((t) => axis(t))),
  );
  const embedder: Embedder = { embed };
  const structured = vi.fn(() =>
    Promise.resolve({
      output: { name: 'Some name' } as never,
      usage: { model: 'm', inputTokens: 1, outputTokens: 1 },
    }),
  );
  const llm: Llm = opts.llm ?? { structured };
  const service = new GroupingService(
    store,
    llm,
    opts.noEmbedder ? null : embedder,
  );
  const add = (id: string, category: string, intent: string) =>
    store.inputs.push({
      attemptId: id,
      category,
      intent,
      prTitle: null,
      prBody: null,
    });
  return { store, service, embed, structured, add };
}

const req = { repo: 'a/b', minSplit: 10, minLeaf: 5 };

describe('GroupingService', () => {
  it('without an embedder, makes one named group per category and keeps it while its members do', async () => {
    const t = setup({ noEmbedder: true });
    for (let i = 0; i < 3; i++) t.add(`u${i}`, 'ux', `export ${i}`);
    t.add('t0', 'tests', 'tests 0');
    const res = await t.service.run(req);
    expect(t.embed).not.toHaveBeenCalled();
    expect(res.categories).toEqual([
      { category: 'tests', attempts: 1, nodes: 1, depth: 0 },
      { category: 'ux', attempts: 3, nodes: 1, depth: 0 },
    ]);
    const nodes = t.store.saved!.nodes;
    expect(nodes.map((n) => [n.category, n.depth, n.parentId, n.members])).toEqual([
      ['tests', 0, null, ['t0']],
      ['ux', 0, null, ['u0', 'u1', 'u2']],
    ]);
    expect(nodes.every((n) => n.name === 'Some name')).toBe(true);
    expect(nodes[0].centroid.every((x) => x === 0)).toBe(true);
    expect(t.store.saved!.model).toBeNull();

    // Same members: same id and name, nobody asked again; a new member renames.
    const ids = nodes.map((n) => n.id);
    t.structured.mockClear();
    await t.service.run(req);
    expect(t.store.saved!.nodes.map((n) => n.id)).toEqual(ids);
    expect(t.structured).not.toHaveBeenCalled();
    t.add('u3', 'ux', 'export 3');
    await t.service.run(req);
    expect(t.store.saved!.nodes.map((n) => n.id)).toEqual(ids);
    expect(t.structured).toHaveBeenCalledTimes(1);
  });

  it('leaves names empty when there is no model to ask, and fails on any other model error', async () => {
    const none = setup({
      noEmbedder: true,
      llm: { structured: () => Promise.reject(new NoModelError('no key')) },
    });
    none.add('u0', 'ux', 'export 0');
    await none.service.run(req);
    expect(none.store.saved!.nodes[0].name).toBeNull();

    const broken = setup({
      noEmbedder: true,
      llm: { structured: () => Promise.reject(new LlmError('refusal')) },
    });
    broken.add('u0', 'ux', 'export 0');
    await expect(broken.service.run(req)).rejects.toThrow('refusal');
  });

  it('trains the classifier only with two labels of 3 or more examples', async () => {
    const t = setup();
    for (let i = 0; i < 3; i++) t.add(`u${i}`, 'ux', `export ${i}`);
    for (let i = 0; i < 2; i++) t.add(`t${i}`, 'tests', `tests ${i}`);
    await t.service.run(req);
    expect(t.store.saved!.model).toBeNull();

    t.add('t2', 'tests', 'tests 2');
    await t.service.run(req);
    expect(t.store.saved!.model?.labels).toEqual(['tests', 'ux']);
  });

  it('keeps the Haiku label when the classifier is unsure and flags a new category', async () => {
    const t = setup();
    for (let i = 0; i < 4; i++) t.add(`u${i}`, 'ux', `export ${i}`);
    for (let i = 0; i < 4; i++) t.add(`d${i}`, 'data', `filter ${i}`);
    // Halfway between both labels, each with a label seen once: the
    // classifier cannot tell and Haiku's rare labels survive.
    for (let i = 0; i < 5; i++) t.add(`b${i}`, `misc${i}`, `blend ${i}`);
    const res = await t.service.run({ ...req, minSplit: 100 });
    expect(res.unsureRate).toBeGreaterThan(0.3);
    expect(res.alarms.newCategory).toBe(true);
    const counts = Object.fromEntries(
      res.categories.map((c) => [c.category, c.attempts]),
    );
    expect(counts).toEqual({
      ux: 4,
      data: 4,
      misc0: 1,
      misc1: 1,
      misc2: 1,
      misc3: 1,
      misc4: 1,
    });
  });

  it('does not flag a new category when the classifier is sure', async () => {
    const t = setup();
    for (let i = 0; i < 4; i++) t.add(`u${i}`, 'ux', `export ${i}`);
    for (let i = 0; i < 4; i++) t.add(`d${i}`, 'data', `filter ${i}`);
    const res = await t.service.run(req);
    expect(res.unsureRate).toBe(0);
    expect(res.alarms.newCategory).toBe(false);
  });

  it('embeds a task text only when it changed', async () => {
    const t = setup();
    for (let i = 0; i < 4; i++) t.add(`u${i}`, 'ux', `export ${i}`);
    await t.service.run(req);
    expect(t.embed).toHaveBeenCalledTimes(1);
    expect(t.embed.mock.calls[0][0]).toHaveLength(4);

    await t.service.run(req);
    expect(t.embed).toHaveBeenCalledTimes(1);

    t.store.inputs[0].intent = 'export changed';
    await t.service.run(req);
    expect(t.embed).toHaveBeenCalledTimes(2);
    expect(t.embed.mock.calls[1][0]).toEqual([
      taskText(t.store.inputs[0]),
    ]);
  });

  it('keeps node ids and names across a rebuild, and names only changed nodes', async () => {
    const t = setup();
    for (let i = 0; i < 6; i++) t.add(`u${i}`, 'ux', `export ${i}`);
    for (let i = 0; i < 6; i++) t.add(`d${i}`, 'ux', `filter ${i}`);
    const ids = (n: NodeRow[]) => n.map((x) => x.id).sort();

    const first = await t.service.run(req);
    expect(first.categories).toEqual([
      { category: 'ux', attempts: 12, nodes: 3, depth: 1 },
    ]);
    const before = t.store.saved!.nodes;
    expect(t.store.saved!.version).toBe(1);
    expect(t.structured).toHaveBeenCalledTimes(3);
    expect(before.every((n) => n.name === 'Some name')).toBe(true);

    await t.service.run(req);
    expect(ids(t.store.saved!.nodes)).toEqual(ids(before));
    expect(t.store.saved!.version).toBe(2);
    expect(t.structured).toHaveBeenCalledTimes(3); // nothing changed

    // One more export task: the same nodes, only the changed ones renamed.
    t.add('u6', 'ux', 'export 6');
    await t.service.run(req);
    expect(ids(t.store.saved!.nodes)).toEqual(ids(before));
    expect(t.store.saved!.nodes.every((n) => n.name)).toBe(true);
    expect(t.structured).toHaveBeenCalledTimes(5); // root + export node
  });

  it('puts every attempt in each node on its path', async () => {
    const t = setup();
    for (let i = 0; i < 6; i++) t.add(`u${i}`, 'ux', `export ${i}`);
    for (let i = 0; i < 6; i++) t.add(`d${i}`, 'ux', `filter ${i}`);
    await t.service.run(req);
    const nodes = t.store.saved!.nodes;
    const root = nodes.find((n) => n.parentId === null)!;
    expect(root.members).toHaveLength(12);
    const leaves = nodes.filter((n) => n.parentId === root.id);
    expect(leaves.map((l) => l.members.length)).toEqual([6, 6]);
    expect(leaves.every((l) => l.depth === 1)).toBe(true);
  });
});
