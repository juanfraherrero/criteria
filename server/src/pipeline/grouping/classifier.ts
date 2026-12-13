import { mulberry32 } from './kmeans.js';

export interface Example {
  vector: number[];
  label: string;
}

/** Plain arrays so it stores as JSON. weights[label index][dimension]. */
export interface Model {
  labels: string[];
  weights: number[][];
  bias: number[];
}

export interface TrainOptions {
  epochs?: number;
  learningRate?: number;
  l2?: number;
  seed?: number;
}

export interface Prediction {
  label: string;
  probability: number;
  probabilities: Record<string, number>;
}

function softmax(z: number[]): number[] {
  const max = Math.max(...z);
  const e = z.map((x) => Math.exp(x - max));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
}

function scores(model: Model, vector: readonly number[]): number[] {
  return model.weights.map((w, c) => {
    let s = model.bias[c];
    for (let i = 0; i < w.length; i++) s += w[i] * vector[i];
    return s;
  });
}

/** Softmax regression trained by SGD; example order is shuffled by the seed. */
export function train(
  examples: readonly Example[],
  opts: TrainOptions = {},
): Model {
  const { epochs = 200, learningRate = 0.5, l2 = 1e-4, seed = 1 } = opts;
  const labels = [...new Set(examples.map((e) => e.label))].sort();
  const dim = examples[0]?.vector.length ?? 0;
  const model: Model = {
    labels,
    weights: labels.map(() => Array.from<number>({ length: dim }).fill(0)),
    bias: Array.from<number>({ length: labels.length }).fill(0),
  };
  const y = examples.map((e) => labels.indexOf(e.label));
  const order = examples.map((_, i) => i);
  const rand = mulberry32(seed);

  for (let epoch = 0; epoch < epochs; epoch++) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (const idx of order) {
      const x = examples[idx].vector;
      const p = softmax(scores(model, x));
      for (let c = 0; c < labels.length; c++) {
        const err = p[c] - (c === y[idx] ? 1 : 0);
        const w = model.weights[c];
        for (let d = 0; d < dim; d++) {
          w[d] -= learningRate * (err * x[d] + l2 * w[d]);
        }
        model.bias[c] -= learningRate * err;
      }
    }
  }
  return model;
}

export function predict(model: Model, vector: readonly number[]): Prediction {
  const p = softmax(scores(model, vector));
  let best = 0;
  for (let c = 1; c < p.length; c++) if (p[c] > p[best]) best = c;
  return {
    label: model.labels[best],
    probability: p[best],
    probabilities: Object.fromEntries(model.labels.map((l, i) => [l, p[i]])),
  };
}

export function isUnsure(prediction: Prediction, threshold = 0.6): boolean {
  return prediction.probability < threshold;
}

/** Share of unsure predictions: the input for the "new category" alarm. */
export function unsureRate(
  predictions: readonly Prediction[],
  threshold = 0.6,
): number {
  if (predictions.length === 0) return 0;
  return (
    predictions.filter((p) => isUnsure(p, threshold)).length /
    predictions.length
  );
}
