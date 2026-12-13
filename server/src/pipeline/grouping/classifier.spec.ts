import { describe, expect, it } from 'vitest';
import {
  isUnsure,
  predict,
  train,
  unsureRate,
  type Example,
} from './classifier.js';

const BASES: Record<string, number[]> = {
  bug: [1, 0, 0],
  feature: [0, 1, 0],
  refactor: [0, 0, 1],
};

function examples(): Example[] {
  return Object.entries(BASES).flatMap(([label, base]) =>
    Array.from({ length: 8 }, (_, i) => ({
      label,
      vector: base.map((x, d) => x + 0.1 * Math.sin(i * 4.1 + d)),
    })),
  );
}

describe('classifier', () => {
  it('learns three separable classes', () => {
    const model = train(examples());
    for (const [label, base] of Object.entries(BASES)) {
      const p = predict(model, base);
      expect(p.label).toBe(label);
      expect(p.probability).toBeGreaterThan(0.6);
      expect(
        Object.values(p.probabilities).reduce((a, b) => a + b),
      ).toBeCloseTo(1);
    }
  });

  it('is unsure on an ambiguous point', () => {
    const model = train(examples());
    const p = predict(model, [1, 1, 1]);
    expect(isUnsure(p)).toBe(true);
    expect(isUnsure(predict(model, [1, 0, 0]))).toBe(false);
  });

  it('is deterministic given the seed and serialises to JSON', () => {
    const a = train(examples(), { seed: 5 });
    const b = train(examples(), { seed: 5 });
    expect(a).toEqual(b);
    expect(JSON.parse(JSON.stringify(a))).toEqual(a);
    expect(train(examples(), { seed: 6 })).not.toEqual(a);
  });

  it('unsureRate is the share of unsure predictions', () => {
    const model = train(examples());
    const preds = [
      predict(model, [1, 0, 0]),
      predict(model, [0, 1, 0]),
      predict(model, [1, 1, 1]),
      predict(model, [1, 1, 1]),
    ];
    expect(unsureRate(preds, 0.6)).toBe(0.5);
    expect(unsureRate([])).toBe(0);
  });
});
