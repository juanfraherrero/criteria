import { adviceText, pickCategory } from './advise.logic.js';

const n = (category: string, similarity: number) => ({
  attemptId: `${category}-${similarity}`,
  category,
  similarity,
});

describe('pickCategory', () => {
  it('lets the neighbours above the threshold vote with their similarity', () => {
    expect(
      pickCategory(
        [n('ux', 0.8), n('tests', 0.7), n('tests', 0.65), n('ux', 0.3)],
        0.5,
      ),
    ).toEqual({ category: 'tests', similarity: 0.7 });
  });

  it('picks nothing when no neighbour is similar enough', () => {
    expect(pickCategory([n('ux', 0.2), n('tests', 0.1)], 0.5)).toBeNull();
    expect(pickCategory([], 0.5)).toBeNull();
  });
});

describe('adviceText', () => {
  it('marks the advice, puts repo facts before questions, and caps it', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      id: String(i),
      kind: i === 0 ? 'intent' : 'repo',
      text: `insight ${i}`,
    }));
    const text = adviceText('ux', many);
    const lines = text.split('\n');
    expect(lines[0]).toMatch(/^\[criteria\] What earlier ux tasks/);
    expect(lines).toHaveLength(1 + 8);
    expect(lines[1]).toBe('- insight 1');
    expect(text).not.toContain('insight 0'); // the 12th item fell past the cap
  });
});
