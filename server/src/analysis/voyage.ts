import { z } from 'zod';
import { ENV, type Env } from '../env/env.js';

// Voyage's embeddings API (https://api.voyageai.com/v1/embeddings), plain
// REST. voyage-4-lite gives 1024 dimensions, the size of embeddings.embedding.
export const EMBEDDING_MODEL = 'voyage-4-lite';

const responseSchema = z.looseObject({
  data: z.array(
    z.looseObject({ index: z.int(), embedding: z.array(z.number()) }),
  ),
});

export class EmbeddingError extends Error {}

// What the analysis and advise need from an embedder. Tests fake it.
export interface Embedder {
  embed(texts: string[], kind: 'document' | 'query'): Promise<number[][]>;
}

export class VoyageEmbedder implements Embedder {
  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly baseUrl = 'https://api.voyageai.com',
  ) {}

  async embed(
    texts: string[],
    kind: 'document' | 'query',
  ): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += 128) {
      const res = await this.fetchFn(`${this.baseUrl}/v1/embeddings`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          input: texts.slice(i, i + 128),
          model: EMBEDDING_MODEL,
          input_type: kind,
        }),
        signal: AbortSignal.timeout(kind === 'query' ? 1500 : 30_000),
      });
      if (!res.ok) throw new EmbeddingError(`Voyage embeddings: ${res.status}`);
      const { data } = responseSchema.parse(await res.json());
      out.push(
        ...data.sort((a, b) => a.index - b.index).map((d) => d.embedding),
      );
    }
    return out;
  }
}

export const EMBEDDER = Symbol('EMBEDDER');

// The embedder when VOYAGE_API_KEY is set, else null (callers say so).
export const embedderProvider = {
  provide: EMBEDDER,
  inject: [ENV],
  useFactory: (env: Env): Embedder | null =>
    env.VOYAGE_API_KEY ? new VoyageEmbedder(env.VOYAGE_API_KEY) : null,
};
