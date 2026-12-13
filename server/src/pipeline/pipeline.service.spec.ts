import { PipelineService } from './pipeline.service.js';

describe('PipelineService', () => {
  it('groups first, then extracts with the same repo and minCount, and returns both', async () => {
    const order: string[] = [];
    const grouping = {
      run: vi.fn(async () => {
        order.push('grouping');
        return { repo: 'a/b', categories: [] };
      }),
    };
    const extract = {
      run: vi.fn(async () => {
        order.push('extract');
        return { repo: 'a/b', nodes: [] };
      }),
    };
    const service = new PipelineService(grouping as never, extract as never);
    const req = {
      repo: 'a/b',
      minSplit: 3,
      minLeaf: 2,
      minCount: 3,
      force: true,
    };
    const res = await service.run(req);
    expect(order).toEqual(['grouping', 'extract']);
    expect(grouping.run).toHaveBeenCalledWith(req);
    expect(extract.run).toHaveBeenCalledWith({
      repo: 'a/b',
      minCount: 3,
      force: true,
    });
    expect(res).toEqual({
      repo: 'a/b',
      categories: [],
      extract: { repo: 'a/b', nodes: [] },
    });
  });
});
